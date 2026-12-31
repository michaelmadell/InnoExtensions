import type { Range } from 'vscode-languageserver';
import type { Node } from 'web-tree-sitter';
import { ancestor, childrenOf, fieldNodes, rangeOf, sectionNameOf, walk } from './syntax.ts';

/** Which list of names a symbol belongs to. Sections and languages keep these apart. */
export type Namespace =
  | 'code' | 'preprocessor' | 'components' | 'tasks' | 'types' | 'languages' | 'issigkeys' | 'messages';

export type SymbolType =
  | 'define' | 'macro' | 'sub' | 'routine' | 'constant' | 'type' | 'variable' | 'parameter' | 'enumValue' | 'entry' | 'message';

export interface ScriptSymbol {
  name: string;
  namespace: Namespace;
  type: SymbolType;
  /** The declaration, on one line. */
  declaration: string;
  /** Text of the comment above the declaration. */
  comment?: string;
  uri: string;
  range: Range;
  nameRange: Range;
  /** Set on names that are only known inside this range. */
  scope?: Range;
  /** The type of a variable, the result of a function or the definition of a type. */
  valueType?: string;
  /** Fields of a record. */
  fields?: { name: string; declaration: string; valueType: string }[];
}

/** Sections whose entries declare a name that other entries can use. */
export const ENTRY_NAMESPACES: Readonly<Record<string, Namespace>> = {
  components: 'components',
  tasks: 'tasks',
  types: 'types',
  languages: 'languages',
  issigkeys: 'issigkeys',
};

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

export function unquote(text: string): string {
  return /^".*"$/s.test(text) ? text.slice(1, -1).replaceAll('""', '"') : text;
}

/** The value of a parameter of an entry. */
export function parameterValue(entry: Node, name: string): Node | undefined {
  const parameter = childrenOf(entry).find((child) =>
    child.type === 'parameter' && child.childForFieldName('name')?.text.toLowerCase() === name);
  return parameter?.childForFieldName('value') ?? undefined;
}

function commentAbove(node: Node): string | undefined {
  const lines: string[] = [];
  let row = node.startPosition.row;
  for (let previous = node.previousNamedSibling; previous?.type === 'comment'; previous = previous.previousNamedSibling) {
    if (previous.endPosition.row < row - 1) break;
    // A comment at the end of another line belongs to that line.
    const before = previous.previousNamedSibling;
    if (before && before.type !== 'comment' && before.endPosition.row === previous.startPosition.row) break;
    lines.unshift(previous.text.replace(/^(\/\/+|\{|\(\*|;+)/, '').replace(/(\}|\*\))$/, '').trim());
    row = previous.startPosition.row;
  }
  return lines.join('\n').trim() || undefined;
}

export function collectSymbols(root: Node, uri: string): ScriptSymbol[] {
  const symbols: ScriptSymbol[] = [];

  const add = (
    nameNode: Node, node: Node, namespace: Namespace, type: SymbolType, declaration: string,
    extra: Partial<ScriptSymbol> = {},
  ): void => {
    const comment = commentAbove(node);
    symbols.push({
      name: nameNode.text, namespace, type, declaration: oneLine(declaration), uri,
      range: rangeOf(node), nameRange: rangeOf(nameNode), ...(comment && { comment }), ...extra,
    });
  };

  walk(root, (node) => {
    // Names declared in a routine are local to it.
    const local = (): Partial<ScriptSymbol> => {
      const routine = ancestor(node.parent, 'routine');
      return routine ? { scope: rangeOf(routine) } : {};
    };
    switch (node.type) {
      case 'preproc_define': {
        const name = node.childForFieldName('name');
        const isMacro = node.childForFieldName('parameters') !== null;
        if (name) add(name, node, 'preprocessor', isMacro ? 'macro' : 'define', `#${node.text}`);
        return false;
      }
      case 'preproc_sub': {
        const name = node.childForFieldName('name');
        if (name) add(name, node, 'preprocessor', 'sub', `#${node.text}`);
        return false;
      }
      case 'preproc_call': {
        // Arrays: #dim Name[10]
        const directive = /^\s*(?:re)?dim\b/i.test(node.text);
        const name = directive && childrenOf(node).filter((c) => c.type === 'identifier')
          .find((c) => !/^(public|private|protected)$/i.test(c.text));
        if (name) add(name, node, 'preprocessor', 'define', `#${node.text}`);
        return false;
      }
      case 'entry': {
        const namespace = ENTRY_NAMESPACES[sectionNameOf(node)];
        const value = namespace && parameterValue(node, 'name');
        if (value && !value.text.includes('{#')) {
          add(value, node, namespace, 'entry', node.text, { name: unquote(value.text) });
        }
        return true;
      }
      case 'setting': {
        const key = node.childForFieldName('key');
        if (key && /^(custom)?messages$/.test(sectionNameOf(node))) {
          add(key, node, 'messages', 'message', node.text, { name: key.text.replace(/^\w+\./, '') });
        }
        return true;
      }
      case 'routine':
      case 'method_declaration': {
        const name = node.childForFieldName('name');
        if (!name || node.type === 'method_declaration') return false;
        const end = node.childForFieldName('return_type') ?? node.childForFieldName('parameters') ?? name;
        const start = node.text.toLowerCase().search(/\b(function|procedure)\b/);
        const declaration = `${node.text.slice(Math.max(start, 0), end.endIndex - node.startIndex)};`;
        const valueType = node.childForFieldName('return_type')?.text;
        add(name, node, 'code', 'routine', declaration, valueType ? { valueType } : {});
        return true;
      }
      case 'parameter_declaration':
      case 'var_declaration': {
        if (ancestor(node, 'routine_type', 'interface_type')) return false;
        const type = node.childForFieldName('type');
        const isParameter = node.type === 'parameter_declaration';
        for (const name of fieldNodes(node, 'name')) {
          const modifier = isParameter ? (/^\s*(var|const|out)\b/i.exec(node.text)?.[0] ?? '') : 'var';
          add(name, node, 'code', isParameter ? 'parameter' : 'variable',
            `${modifier} ${name.text}${type ? `: ${type.text}` : ''}`,
            { ...local(), ...(type && { valueType: oneLine(type.text) }) });
        }
        return true;
      }
      case 'const_declaration': {
        const name = node.childForFieldName('name');
        if (name) add(name, node, 'code', 'constant', `const ${node.text}`, local());
        return false;
      }
      case 'type_declaration': {
        const name = node.childForFieldName('name');
        const type = node.childForFieldName('type');
        if (!name) return false;
        const fields = type?.type === 'record_type'
          ? childrenOf(type).filter((c) => c.type === 'field_declaration').flatMap((field) => {
            const fieldType = oneLine(field.childForFieldName('type')?.text ?? '');
            return fieldNodes(field, 'name').map((n) =>
              ({ name: n.text, declaration: `${n.text}: ${fieldType}`, valueType: fieldType }));
          })
          : undefined;
        add(name, node, 'code', 'type', `type ${node.text}`,
          { ...local(), ...(type && { valueType: oneLine(type.text) }), ...(fields && { fields }) });
        return true;
      }
      case 'enum_type':
        for (const name of fieldNodes(node, 'name')) {
          const owner = ancestor(node, 'type_declaration')?.childForFieldName('name')?.text;
          add(name, name, 'code', 'enumValue', owner ? `${name.text}: ${owner}` : node.text, { ...local(), ...(owner && { valueType: owner }) });
        }
        return false;
      default:
        return true;
    }
  });
  return symbols;
}

/** Paths in #include directives, as written. */
export function collectIncludes(root: Node): { path: string; range: Range }[] {
  const includes: { path: string; range: Range }[] = [];
  walk(root, (node) => {
    if (node.type !== 'preproc_include') return true;
    const [path, ...rest] = childrenOf(node);
    // An expression such as SourcePath + "x.iss" cannot be resolved here.
    if (path?.type === 'preproc_string' && rest.length === 0) {
      includes.push({ path: path.text.slice(1, -1), range: rangeOf(path) });
    }
    return false;
  });
  return includes;
}
