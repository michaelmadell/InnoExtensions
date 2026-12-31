import type { Position, Range } from 'vscode-languageserver';
import { Language, type Node, Parser, type Tree } from 'web-tree-sitter';

/** Positions of web-tree-sitter count UTF-16 units, as the language server protocol does. */
export const rangeOf = (node: Node): Range => ({
  start: { line: node.startPosition.row, character: node.startPosition.column },
  end: { line: node.endPosition.row, character: node.endPosition.column },
});

export const contains = (range: Range, { line, character }: Position): boolean =>
  (line > range.start.line || (line === range.start.line && character >= range.start.character)) &&
  (line < range.end.line || (line === range.end.line && character <= range.end.character));

export async function createParser(runtime: Uint8Array, grammar: Uint8Array): Promise<(text: string) => Tree> {
  await Parser.init({ wasmBinary: runtime });
  const parser = new Parser();
  parser.setLanguage(await Language.load(grammar));
  return (text) => {
    const tree = parser.parse(text);
    if (!tree) throw new Error('The parser returned no tree');
    return tree;
  };
}

/** Named children, without the null entries that the type allows for. */
export const childrenOf = (node: Node): Node[] => node.namedChildren.filter((child): child is Node => child !== null);

export const fieldNodes = (node: Node, name: string): Node[] =>
  node.childrenForFieldName(name).filter((child): child is Node => child?.isNamed === true);

export function ancestor(node: Node | null, ...types: string[]): Node | undefined {
  for (let current = node; current; current = current.parent) {
    if (types.includes(current.type)) return current;
  }
  return undefined;
}

/** Calls visit for the node and everything in it, unless visit returns false. */
export function walk(node: Node, visit: (node: Node) => boolean | void): void {
  if (visit(node) === false) return;
  for (const child of childrenOf(node)) walk(child, visit);
}

/** The smallest node at a position. Prefers a name that ends there over the punctuation after it. */
export function nodeAt(root: Node, position: Position): Node | null {
  const point = { row: position.line, column: position.character };
  const node = root.descendantForPosition(point);
  if (position.character > 0 && (!node || !node.isNamed || node.childCount > 0)) {
    const before = root.descendantForPosition({ row: point.row, column: point.column - 1 });
    if (before?.isNamed && before.childCount === 0) return before;
  }
  return node;
}

/** The name of the section that a node is in, in lower case. */
export function sectionNameOf(node: Node): string {
  const section = ancestor(node, 'section', 'code_section');
  const header = section && childrenOf(section).find((child) => child.type === 'section_header');
  return header ? (childrenOf(header)[0]?.text.trim().toLowerCase() ?? '') : '';
}
