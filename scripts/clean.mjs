#!/usr/bin/env node
/** Remove build output from every workspace. */
import { readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const targets = [];

for (const name of readdirSync(join(root, 'packages'))) {
  const dir = join(root, 'packages', name);
  if (!statSync(dir).isDirectory()) continue;
  targets.push(join(dir, 'dist'));
}

for (const target of targets) {
  rmSync(target, { recursive: true, force: true });
}

rmSync(join(root, 'dist'), { recursive: true, force: true });
console.log(`Removed ${targets.length} dist directories`);
