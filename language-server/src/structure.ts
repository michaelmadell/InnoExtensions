import { type DocumentSymbol, type FoldingRange, FoldingRangeKind, SymbolKind } from 'vscode-languageserver';
import type { Node } from 'web-tree-sitter';
import { unquote } from './symbols.ts';
import { childrenOf, fieldNodes, rangeOf, walk } from './syntax.ts';

export function documentSymbols(root: Node): DocumentSymbol[] {
  const result: DocumentSymbol[] = [];
  walk(root, (node) => {
    switch (node.type) {
      case 'section':
      case 'code_section': {
        const header = childrenOf(node).find((c) => c.type === 'section_header');
        if (!header) return true;
        const name = childrenOf(header)[0]?.text.trim() || 'section';
        result.push({
          name: `[${name}]`, kind: SymbolKind.Module, range: rangeOf(node), selectionRange: rangeOf(header),
          children: childrenOf(node).flatMap((child) => itemSymbols(child)),
        });
        return false;
      }
      case 'preproc_directive':
        result.push(...itemSymbols(node));
        return false;
      default:
        return true;
    }
  });
  return result;
}

function itemSymbols(node: Node): DocumentSymbol[] {
  const symbol = (nameNode: Node, kind: SymbolKind, name = nameNode.text, owner = node, detail?: string): DocumentSymbol =>
    ({ name: name.trim() || '(empty)', kind, range: rangeOf(owner), selectionRange: rangeOf(nameNode), ...(detail && { detail }) });

  switch (node.type) {
    case 'preproc_directive': {
      const inner = childrenOf(node)[0];
      const name = inner?.childForFieldName('name');
      if (inner?.type === 'preproc_define' && name) return [symbol(name, SymbolKind.Constant, `#define ${name.text}`)];
      if (inner?.type === 'preproc_sub' && name) return [symbol(name, SymbolKind.Function, `#sub ${name.text}`)];
      return [];
    }
    case 'setting': {
      const key = node.childForFieldName('key');
      return key ? [symbol(key, SymbolKind.Property, key.text, node, node.childForFieldName('value')?.text)] : [];
    }
    case 'entry': {
      // The first parameter says best what an entry is: a name, a source or a file name.
      const parameters = childrenOf(node).filter((c) => c.type === 'parameter');
      const name = (parameter: Node): string => parameter.childForFieldName('name')?.text.toLowerCase() ?? '';
      const main = ['name', 'source', 'filename', 'subkey'].map((key) => parameters.find((p) => name(p) === key)).find(Boolean);
      const value = main?.childForFieldName('value');
      return value ? [symbol(value, SymbolKind.Object, unquote(value.text))] : [];
    }
    case 'routine': {
      const name = node.childForFieldName('name');
      return name ? [symbol(name, SymbolKind.Function, name.text, node, node.childForFieldName('return_type')?.text)] : [];
    }
    case 'const_section':
    case 'type_section':
    case 'var_section': {
      const kind = { const_section: SymbolKind.Constant, type_section: SymbolKind.Class, var_section: SymbolKind.Variable }[node.type];
      return childrenOf(node).filter((c) => c.type.endsWith('_declaration')).flatMap((declaration) =>
        fieldNodes(declaration, 'name').map((name) =>
          symbol(name, kind, name.text, declaration, kind === SymbolKind.Variable ? declaration.childForFieldName('type')?.text : undefined)));
    }
    default:
      return [];
  }
}

const FOLDABLE = new Set(['section', 'code_section', 'entry', 'routine', 'block', 'record_type', 'interface_type', 'case_statement',
  'try_statement', 'repeat_statement', 'const_section', 'type_section', 'var_section', 'preproc_define']);

export function foldingRanges(root: Node): FoldingRange[] {
  const ranges = new Map<number, FoldingRange>();
  const openDirectives: number[] = [];
  let commentStart: number | undefined;
  let commentEnd = -1;

  const add = (startLine: number, endLine: number, kind?: FoldingRangeKind): void => {
    // Editors show one range for each line, so the largest wins.
    const known = ranges.get(startLine);
    if (endLine > startLine && (!known || known.endLine < endLine)) ranges.set(startLine, { startLine, endLine, ...(kind && { kind }) });
  };
  const endComments = (): void => {
    if (commentStart !== undefined) add(commentStart, commentEnd, FoldingRangeKind.Comment);
    commentStart = undefined;
  };

  walk(root, (node) => {
    const start = node.startPosition.row;
    // Sections and entries end at the start of the next line.
    const end = node.endPosition.column === 0 ? node.endPosition.row - 1 : node.endPosition.row;
    if (node.type === 'comment') {
      if (commentStart === undefined || start > commentEnd + 1) {
        endComments();
        commentStart = start;
      }
      commentEnd = end;
      return false;
    }
    if (node.type === 'preproc_directive') {
      const word = /^\s*#\s*([a-z]+)/i.exec(node.text)?.[1]?.toLowerCase();
      if (word?.startsWith('if') || word === 'sub') openDirectives.push(start);
      else if (word === 'elif' || word === 'else') {
        const from = openDirectives.pop();
        if (from !== undefined) add(from, start - 1);
        openDirectives.push(start);
      } else if (word === 'endif' || word === 'endsub') {
        const from = openDirectives.pop();
        if (from !== undefined) add(from, start);
      }
      return true;
    }
    if (FOLDABLE.has(node.type)) add(start, node.type.endsWith('section') ? lastContentLine(node, end) : end);
    return true;
  });
  endComments();
  return [...ranges.values()].sort((a, b) => a.startLine - b.startLine);
}

/** Leaves blank lines at the end of a section out of its range. */
function lastContentLine(section: Node, end: number): number {
  const last = childrenOf(section).at(-1);
  if (!last) return end;
  return last.endPosition.column === 0 ? last.endPosition.row - 1 : last.endPosition.row;
}
