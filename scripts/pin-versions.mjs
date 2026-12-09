import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** The package.json files of the workspace, relative to the repository root. */
const PACKAGE_FILES = ['package.json', 'backend/package.json', 'frontend/package.json'];

/** The sections of package.json that hold dependency ranges. */
const SECTIONS = ['dependencies', 'devDependencies'];

const write = process.argv.includes('--write');
const root = process.cwd();

/**
 * Reads the installed version of every direct dependency of the workspace packages.
 * @returns a map from the (lower case) folder of a package to its { name: version } object
 */
function installedVersions() {
  const output = execSync('pnpm ls -r --depth 0 --json', {
    encoding: 'utf8',
    maxBuffer: 50 * 1024 * 1024,
  });
  const byPath = new Map();
  for (const entry of JSON.parse(output)) {
    const versions = {};
    for (const section of SECTIONS) {
      for (const [name, info] of Object.entries(entry[section] ?? {})) {
        versions[name] = info.version;
      }
    }
    byPath.set(resolve(entry.path).toLowerCase(), versions);
  }
  return byPath;
}

/** Replaces the ranges (^ and ~) with the exact installed versions. Without --write it only shows the changes. */
function main() {
  const installed = installedVersions();
  const changes = [];

  for (const file of PACKAGE_FILES) {
    const path = resolve(root, file);
    const json = JSON.parse(readFileSync(path, 'utf8'));
    const versions = installed.get(resolve(path, '..').toLowerCase());
    if (!versions) {
      console.warn(`No installed versions found for ${file}`);
      continue;
    }

    for (const section of SECTIONS) {
      for (const [name, range] of Object.entries(json[section] ?? {})) {
        if (!/^[\^~]/.test(range)) continue;
        const exact = versions[name];
        if (!exact || !/^\d+\.\d+\.\d+/.test(exact)) {
          console.warn(`Skipped ${name} in ${file}: no exact installed version`);
          continue;
        }
        changes.push({ file, name, from: range, to: exact });
        json[section][name] = exact;
      }
    }
    if (write) writeFileSync(path, `${JSON.stringify(json, null, 2)}\n`);
  }

  console.table(changes);
  console.log(
    write
      ? 'package.json files updated. Run `pnpm install` to refresh the lockfile.'
      : `${changes.length} ranges would be pinned. Run with --write to apply them.`,
  );
}

main();