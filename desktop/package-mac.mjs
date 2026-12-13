import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { packager } from '@electron/packager';
import manifest from './package.json' with { type: 'json' };

if (process.platform !== 'darwin') throw new Error('Build the local Mac app on macOS.');
const [output] = await packager({
  dir: join(import.meta.dirname, 'build'),
  out: join(import.meta.dirname, 'dist'),
  platform: 'darwin',
  arch: process.arch,
  electronVersion: manifest.devDependencies.electron,
  appBundleId: 'media.gsd.desktop',
  prune: false,
  overwrite: true,
});
// This local development bundle stays next to the repository's Python environment.
const bundle = join(output, manifest.productName + '.app');
execFileSync('codesign', ['--force', '--deep', '--sign', '-', bundle]);
console.log(bundle);
