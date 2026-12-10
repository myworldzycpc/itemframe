#!/usr/bin/env node
/**
 * Test runner.
 *
 * Node's built-in test runner can execute `.ts` directly (type stripping), but
 * glob expansion for the `--test` matcher differs between releases and shells.
 * This script expands the patterns itself and spawns a single `node --test`
 * process with an explicit file list, so `npm test` behaves the same on
 * Windows, macOS and Linux.
 *
 * Usage:
 *   node scripts/test.mjs                 # every package
 *   node scripts/test.mjs core recipes    # only matching packages
 *   node scripts/test.mjs --watch         # re-run on change
 */
import { spawn } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const watch = args.includes('--watch');
const filters = args.filter((arg) => !arg.startsWith('--'));

/** Recursively collect `*.test.ts` files under `dir`. */
function collect(dir, out) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
      collect(full, out);
    } else if (entry.name.endsWith('.test.ts')) {
      out.push(full);
    }
  }
  return out;
}

const packagesDir = join(root, 'packages');
const packages = readdirSync(packagesDir).filter((name) => {
  try {
    return statSync(join(packagesDir, name)).isDirectory();
  } catch {
    return false;
  }
});

const selected = filters.length
  ? packages.filter((name) => filters.some((filter) => name.includes(filter)))
  : packages;

const files = selected.flatMap((name) => collect(join(packagesDir, name, 'test'), [])).sort();

if (files.length === 0) {
  console.error(`No test files found for: ${selected.join(', ') || '(all)'}`);
  process.exit(1);
}

const testArgs = ['--conditions=source', '--test'];
if (watch) testArgs.push('--watch');
testArgs.push(...files.map((file) => relative(root, file)));

const child = spawn(process.execPath, testArgs, { cwd: root, stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 1));
