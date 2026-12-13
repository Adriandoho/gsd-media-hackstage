import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import manifest from './package.json' with { type: 'json' };

// Keep the app payload independent of web/dist and the separate demo build.
const dir = import.meta.dirname;
const output = join(dir, 'build');
await mkdir(output, { recursive: true });
execFileSync('npm', ['run', 'build', '--', '--outDir', join(output, 'ui'), '--emptyOutDir'], {
  cwd: join(dir, '..', 'web'),
  env: { ...process.env, VITE_DATA_MODE: 'engine' },
  stdio: 'inherit',
});
const { name, productName, version, type, main } = manifest;
await writeFile(join(output, 'package.json'), JSON.stringify({ name, productName, version, type, main }));
for (const file of [main, 'worker.mjs', 'protocol.mjs', 'codex.mjs', 'codex-rpc.mjs', 'brief-tools.mjs']) {
  await copyFile(join(dir, file), join(output, file));
}
