import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { InnoSetupData } from './data-types.ts';

const here = import.meta.dirname;

export interface Assets {
  data: InnoSetupData;
  runtime: Uint8Array;
  grammar: Uint8Array;
}

/** Reads the files that the build puts next to server.js, or their originals when run from source. */
export function loadAssets(): Assets {
  const isBuilt = existsSync(join(here, 'innosetup.json'));
  const data = isBuilt ? here : join(here, '../data');
  const runtime = isBuilt
    ? join(here, 'web-tree-sitter.wasm')
    : createRequire(import.meta.url).resolve('web-tree-sitter/web-tree-sitter.wasm');
  return {
    data: JSON.parse(readFileSync(join(data, 'innosetup.json'), 'utf8')) as InnoSetupData,
    runtime: readFileSync(runtime),
    grammar: readFileSync(join(data, 'tree-sitter-innosetup.wasm')),
  };
}
