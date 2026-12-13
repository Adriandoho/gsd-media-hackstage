import { copyFile, stat } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { build } from 'vite';

// No automatic discovery of recordings or credentials in the working copy.
const promo = process.argv[2];
if (promo && (extname(promo).toLowerCase() !== '.mp4' || !(await stat(promo)).isFile())) {
  throw new Error('Expected the path to one approved MP4.');
}
process.env.VITE_DATA_MODE = 'examples';
process.env.VITE_JURY_PROMO = promo ? 'yes' : 'no';
await build({
  mode: 'jury',
  envDir: false,
  publicDir: false,
  build: { outDir: 'dist/jury', emptyOutDir: true, sourcemap: false },
});
await copyFile('vercel.jury.json', 'dist/jury/vercel.json');
if (promo) await copyFile(resolve(promo), 'dist/jury/promo.mp4');
