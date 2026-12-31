/**
 * Compiles ../tree-sitter-innosetup to data/tree-sitter-innosetup.wasm. Run it after changing the
 * grammar. The Tree-sitter CLI downloads the C compiler that it needs the first time.
 */
import { execSync } from 'node:child_process';
import { join } from 'node:path';

const root = join(import.meta.dirname, '../..');
const output = join(root, 'language-server/data/tree-sitter-innosetup.wasm');
execSync(`pnpm exec tree-sitter build --wasm -o "${output}" .`, {
  cwd: join(root, 'tree-sitter-innosetup'),
  stdio: 'inherit',
});
console.log(`Wrote ${output}`);
