/** Bundles the server to dist/. The files in dist/ are all that is needed to run it with Node. */
import { build } from 'esbuild';
import { execSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const root = join(import.meta.dirname, '..');
const dist = join(root, 'dist');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string };

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist);

const { metafile } = await build({
  metafile: true,
  entryPoints: [join(root, 'src/server.ts')],
  outfile: join(dist, 'server.js'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  // import.meta does not exist in a CommonJS bundle.
  banner: { js: "const bundleUrl = require('node:url').pathToFileURL(__filename).href;" },
  define: {
    'import.meta.dirname': '__dirname',
    'import.meta.url': 'bundleUrl',
    'process.env.SERVER_VERSION': JSON.stringify(version),
  },
  legalComments: 'inline',
  logLevel: 'warning',
});

// Keeps Node from reading server.js as an ES module because of a package.json further up.
writeFileSync(join(dist, 'package.json'), `${JSON.stringify({ name: 'innosetup-language-server', version, license: 'MIT', type: 'commonjs' }, null, 2)}\n`);

const wasm = createRequire(import.meta.url).resolve('web-tree-sitter/web-tree-sitter.wasm');
copyFileSync(wasm, join(dist, 'web-tree-sitter.wasm'));
for (const name of ['tree-sitter-innosetup.wasm', 'innosetup.json', 'LICENSE-InnoSetup.txt']) {
  copyFileSync(join(root, 'data', name), join(dist, name));
}

copyFileSync(join(root, 'LICENSE'), join(dist, 'LICENSE'));

// The licences of the bundled packages have to go with the bundle.
const packages = new Map<string, string>();
for (const input of Object.keys(metafile.inputs)) {
  const match = /^(.*\/node_modules\/((?:@[^/]+\/)?[^/]+))\//.exec(resolve(input).replaceAll('\\', '/'));
  if (match) packages.set(match[2]!, match[1]!);
}
const notices = [...packages].sort().map(([name, directory]) => {
  const file = readdirSync(directory).find((entry) => /^licen[cs]e/i.test(entry));
  if (!file) throw new Error(`No licence file in ${directory}`);
  return `${name}\n${'='.repeat(name.length)}\n\n${readFileSync(join(directory, file), 'utf8').trim()}\n`;
});
writeFileSync(join(dist, 'THIRD-PARTY-NOTICES.txt'), notices.join('\n\n'));

// The bundle can fail where the source works, so the protocol test runs again on the result.
execSync('pnpm exec vitest run test/server.test.ts', {
  cwd: root, stdio: 'inherit', env: { ...process.env, SERVER: join(dist, 'server.js') },
});

for (const name of readdirSync(dist)) {
  console.log(`dist/${name}  ${(statSync(join(dist, name)).size / 1024).toFixed(1)} KB`);
}
