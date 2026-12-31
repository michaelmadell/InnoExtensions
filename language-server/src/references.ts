import type { Location, Position } from 'vscode-languageserver';
import type { Resolution, Resolver } from './resolve.ts';
import { walk } from './syntax.ts';
import type { OpenScript } from './workspace.ts';

const NAME_NODES = new Set(['identifier', 'word', 'string_content', 'constant_argument', 'setting_key']);

/** Every place in the script that uses the same name as the one at the position. */
export function findReferences(resolver: Resolver, script: OpenScript, position: Position): Location[] {
  const target = resolver.at(script, position);
  if (!target?.lookup) return [];
  const name = target.lookup.name.toLowerCase();
  const declaration = declarationKey(target);
  const locations: Location[] = [];
  walk(script.tree.rootNode, (node) => {
    if (!NAME_NODES.has(node.type)) return;
    const text = node.text.toLowerCase();
    // A string can hold several names, so each place where the name occurs is looked at.
    for (let index = text.indexOf(name); index >= 0; index = text.indexOf(name, index + name.length)) {
      const start = { line: node.startPosition.row, character: node.startPosition.column + index };
      const found = resolver.node(script, node, start);
      if (found?.lookup?.namespace === target.lookup?.namespace && found?.lookup?.name.toLowerCase() === name &&
        declarationKey(found) === declaration) {
        locations.push({ uri: script.uri, range: found.range });
      }
    }
  });
  return locations;
}

function declarationKey({ symbols: [first] }: Resolution): string {
  return first ? `${first.uri}:${first.nameRange.start.line}:${first.nameRange.start.character}` : '';
}
