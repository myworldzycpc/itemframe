/**
 * Copy each package's stylesheet into its `dist/`.
 *
 * `tsc` only emits JavaScript and declarations, and the CSS is a first-class
 * distributable now (`@itemframe/ui/style.css`), so the build has to place it next to
 * the compiled output. Run after `tsc -b`.
 */

import { copyFile, mkdir, readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const packagesDir = join(root, 'packages');

const packages = await readdir(packagesDir, { withFileTypes: true });
let copied = 0;
for (const entry of packages) {
  if (!entry.isDirectory()) continue;
  const source = join(packagesDir, entry.name, 'src');
  let files;
  try {
    files = await readdir(source);
  } catch {
    continue;
  }
  for (const file of files) {
    if (!file.endsWith('.css')) continue;
    const from = join(source, file);
    const info = await stat(from);
    if (!info.isFile()) continue;
    const to = join(packagesDir, entry.name, 'dist', file);
    await mkdir(join(packagesDir, entry.name, 'dist'), { recursive: true });
    await copyFile(from, to);
    copied += 1;
    console.log(`css ${entry.name}/dist/${file}`);
  }
}
console.log(`Copied ${copied} stylesheet(s).`);
