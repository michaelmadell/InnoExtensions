import { readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Position } from 'vscode-languageserver';
import type { TextDocument } from 'vscode-languageserver-textdocument';
import type { Tree } from 'web-tree-sitter';
import { collectIncludes, collectSymbols, type Namespace, type ScriptSymbol } from './symbols.ts';
import { contains } from './syntax.ts';

export interface Script {
  uri: string;
  tree: Tree;
  symbols: ScriptSymbol[];
  includes: { path: string }[];
}

/** An open script, with its text. */
export interface OpenScript extends Script {
  document: TextDocument;
  version: number;
}

const MAX_INCLUDE_DEPTH = 10;
const MAX_INCLUDE_SIZE = 5_000_000;

function resolveInclude(uri: string, path: string): string | undefined {
  if (!uri.startsWith('file:') || /^compiler:/i.test(path) || path.includes('{')) return undefined;
  try {
    return pathToFileURL(resolve(dirname(fileURLToPath(uri)), path.replaceAll('\\', process.platform === 'win32' ? '\\' : '/'))).href;
  } catch (error) {
    // The URI does not name a local file.
    if (error instanceof TypeError) return undefined;
    throw error;
  }
}

/** Keeps the parsed form of open scripts and of the files that they include. */
export class Workspace {
  readonly #parse: (text: string) => Tree;
  readonly #open = new Map<string, OpenScript>();
  readonly #included = new Map<string, { modified: number; script: Script }>();

  constructor(parse: (text: string) => Tree) {
    this.#parse = parse;
  }

  script(document: TextDocument): OpenScript {
    const known = this.#open.get(document.uri);
    if (known?.document === document && known.version === document.version) return known;
    const script = { ...this.#analyse(document.uri, document.getText()), document, version: document.version };
    known?.tree.delete();
    this.#open.set(document.uri, script);
    return script;
  }

  close(uri: string): void {
    this.#open.get(uri)?.tree.delete();
    this.#open.delete(uri);
  }

  #analyse(uri: string, text: string): Script {
    const tree = this.#parse(text);
    return { uri, tree, symbols: collectSymbols(tree.rootNode, uri), includes: collectIncludes(tree.rootNode) };
  }

  #includedScript(uri: string): Script | undefined {
    const open = this.#open.get(uri);
    if (open) return open;
    try {
      const path = fileURLToPath(uri);
      const { mtimeMs, size } = statSync(path);
      const known = this.#included.get(uri);
      if (known?.modified === mtimeMs) return known.script;
      if (size > MAX_INCLUDE_SIZE) return undefined;
      const script = this.#analyse(uri, readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
      known?.script.tree.delete();
      this.#included.set(uri, { modified: mtimeMs, script });
      return script;
    } catch (error) {
      // An include that cannot be read is not an error here. The compiler reports it.
      if (error instanceof Error && 'code' in error) return undefined;
      throw error;
    }
  }

  /** The script itself and the files that it includes. */
  withIncludes(script: Script): Script[] {
    const result: Script[] = [];
    const seen = new Set<string>();
    const visit = (current: Script, depth: number): void => {
      if (seen.has(current.uri) || depth > MAX_INCLUDE_DEPTH) return;
      seen.add(current.uri);
      result.push(current);
      for (const { path } of current.includes) {
        const uri = resolveInclude(current.uri, path);
        const included = uri && this.#includedScript(uri);
        if (included) visit(included, depth + 1);
      }
    };
    visit(script, 0);
    return result;
  }

  /** The file that an #include at this path refers to, if it exists. */
  includeTarget(script: Script, path: string): string | undefined {
    const uri = resolveInclude(script.uri, path);
    return uri && this.#includedScript(uri) ? uri : undefined;
  }

  /** Names that can be used at a position. Local names come before global ones. */
  visibleSymbols(script: Script, position: Position, namespace: Namespace): ScriptSymbol[] {
    const all = this.withIncludes(script)
      .flatMap((s) => (s === script ? s.symbols : s.symbols.filter((symbol) => !symbol.scope)))
      .filter((s) => s.namespace === namespace && (!s.scope || contains(s.scope, position)));
    return [...all.filter((s) => s.scope), ...all.filter((s) => !s.scope)];
  }

  find(script: Script, position: Position, namespace: Namespace, name: string): ScriptSymbol[] {
    const key = name.toLowerCase();
    const found = this.visibleSymbols(script, position, namespace).filter((s) => s.name.toLowerCase() === key);
    const local = found.filter((s) => s.scope);
    return local.length > 0 ? local : found;
  }
}
