/** Packs dist/ into the archive that the Zed extension downloads from a GitHub release. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string };
const archive = `release/innosetup-language-server-${version}.tar.gz`;

rmSync(join(root, 'release'), { recursive: true, force: true });
mkdirSync(join(root, 'release'));
// Windows 10 and later come with tar. Relative paths, because tar takes C: for a host name.
execFileSync('tar', ['-czf', archive, '-C', 'dist', '.'], { cwd: root, stdio: 'inherit' });
console.log(`${archive}  ${(statSync(join(root, archive)).size / 1024).toFixed(1)} KB`);
