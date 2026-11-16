#!/usr/bin/env node
/**
 * Stage the release artifact where the publish helper uploads it.
 *
 * `publish_repo.sh` creates the GitHub release and uploads every file under `dist/`
 * from the working tree. This script makes sure that directory holds exactly what
 * belongs there for the current version:
 *
 *   dist/libgate-<version>.tgz  npm pack output (the installable artifact)
 *   dist/checksums.txt          sha256 of that tarball, `shasum -a 256 -c` format
 *
 * Old `*.tgz` files are removed first so a previous version is never uploaded next
 * to the current one (and never packed into the new tarball).
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const { name, version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const tarball = `${name}-${version}.tgz`;

for (const entry of readdirSync(dist)) {
  if (entry.endsWith('.tgz') || entry === 'checksums.txt') {
    rmSync(join(dist, entry), { force: true });
  }
}

execFileSync('npm', ['pack', '--pack-destination', 'dist'], { cwd: root, stdio: 'inherit' });

const tarballPath = join(dist, tarball);
if (!existsSync(tarballPath)) {
  throw new Error(`npm pack did not produce dist/${tarball}`);
}

const checksum = createHash('sha256').update(readFileSync(tarballPath)).digest('hex');
writeFileSync(join(dist, 'checksums.txt'), `${checksum}  ${tarball}\n`);

console.log(`staged dist/${tarball}`);
console.log(`staged dist/checksums.txt`);
