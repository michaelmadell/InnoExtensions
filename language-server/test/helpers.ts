import type { Position } from 'vscode-languageserver';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { loadAssets } from '../src/assets.ts';
import { Completer } from '../src/completion.ts';
import { Reference } from '../src/data.ts';
import { TypeResolver } from '../src/pascal-types.ts';
import { Resolver } from '../src/resolve.ts';
import { createParser } from '../src/syntax.ts';
import { type OpenScript, Workspace } from '../src/workspace.ts';

const assets = loadAssets();
export const reference = new Reference(assets.data);
export const parse = await createParser(assets.runtime, assets.grammar);
export const workspace = new Workspace(parse);
export const types = new TypeResolver(reference, workspace);
export const resolver = new Resolver(reference, workspace, types);
export const completer = new Completer(reference, workspace, types);

let count = 0;

/** Opens a script. A | in the text marks the position. */
export function open(marked: string, uri = `untitled:${++count}.iss`): { script: OpenScript; position: Position } {
  const offset = marked.indexOf('|');
  const text = offset < 0 ? marked : marked.slice(0, offset) + marked.slice(offset + 1);
  const document = TextDocument.create(uri, 'innosetup', 1, text);
  return { script: workspace.script(document), position: document.positionAt(Math.max(offset, 0)) };
}
