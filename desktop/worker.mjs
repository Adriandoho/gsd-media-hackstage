import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

export async function launchWorker(root, projects, onUnexpectedExit) {
  // Keep the socket path short on macOS. mkdtemp creates a private directory.
  const dir = await mkdtemp('/tmp/gsd-media-');
  const socketPath = join(dir, 'engine.sock');
  const python = join(root, 'engine', '.venv', 'bin', 'python');
  const child = spawn(python, ['-B', '-u', '-m', 'engine.desktop', socketPath, projects], {
    cwd: root,
    env: {
      PATH: [process.env.PATH, join(process.env.HOME, '.local/bin'), join(process.env.HOME, '.npm-global/bin'),
        '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'].filter(Boolean).join(':'),
      HOME: process.env.HOME,
      TMPDIR: process.env.TMPDIR,
      HF_HUB_OFFLINE: '1',
      PYTHONNOUSERSITE: '1',
      GSD_BLENDER_BIN: process.env.GSD_BLENDER_BIN ?? '/Applications/Blender.app/Contents/MacOS/Blender',
      GSD_HIGGSFIELD_BIN: process.env.GSD_HIGGSFIELD_BIN,
    },
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  let stopping = false;
  let ready = false;
  const closed = new Promise((resolve) => {
    child.once('close', async () => {
      await rm(dir, { recursive: true, force: true });
      resolve();
      if (ready && !stopping) onUnexpectedExit();
    });
  });
  const stop = () => {
    stopping = true;
    child.stdin.end();
    return closed;
  };
  const lines = createInterface({ input: child.stdout });
  const timer = setTimeout(() => child.kill('SIGKILL'), 30_000);
  try {
    await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', () => reject(new Error('Engine failed to start')));
      lines.once('line', (line) => {
        if (line === 'ready') resolve();
        else reject(new Error('Unexpected engine startup response'));
      });
    });
    ready = true;
    return { socketPath, stop };
  } catch (error) {
    await stop();
    throw error;
  } finally {
    clearTimeout(timer);
    lines.close();
  }
}
