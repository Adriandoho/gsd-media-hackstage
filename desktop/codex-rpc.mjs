import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';

// Launch overrides are local to the child. Never edit the user's Codex settings.
// The CLI owns its login. Don't forward provider keys or the host's session IDs.
const disabled = [
  'goals', 'shell_tool', 'shell_snapshot', 'apps', 'hooks', 'plugins', 'remote_plugin', 'browser_use',
  'computer_use', 'multi_agent', 'multi_agent_v2', 'image_generation', 'view_image', 'memories',
  'skill_mcp_dependency_install', 'code_mode', 'unbounded_connection_retries',
];
export const overrides = [
  'model_provider="openai"', 'approval_policy="never"', 'sandbox_mode="read-only"',
  'web_search="disabled"', 'notify=[]', 'project_doc_max_bytes=0', 'skills.bundled.enabled=false',
  'features.skip_host_skill_discovery=true', ...disabled.map((key) => 'features.' + key + '=false'),
];

function spawnServer(cwd, extra, notify, onExit, toolCall) {
  const home = homedir();
  const path = [...(process.env.PATH ?? '').split(delimiter), join(home, '.local/bin'),
    '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'].filter(isAbsolute).join(delimiter);
  const child = spawn('codex', ['app-server', '--stdio',
    ...[...overrides, ...extra].flatMap((value) => ['-c', value])], {
    cwd, stdio: ['pipe', 'pipe', 'ignore'],
    env: { HOME: home, PATH: path, TMPDIR: process.env.TMPDIR, LANG: 'en_US.UTF-8' },
  });
  const pending = new Map();
  let next = 0;
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    for (const { reject } of pending.values()) reject(new Error('Codex offline'));
    pending.clear();
    child.stdin.end();
    if (child.pid && child.exitCode === null) {
      const timer = setTimeout(() => child.kill('SIGKILL'), 1500);
      timer.unref();
      child.once('close', () => clearTimeout(timer));
    }
  }
  function lost() {
    if (closed) return;
    close();
    onExit();
  }
  function send(packet) {
    if (closed) throw new Error('Codex offline');
    child.stdin.write(JSON.stringify(packet) + '\n');
  }
  function call(method, params, timeout = 20_000) {
    const id = ++next;
    const timer = setTimeout(lost, timeout);
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      send({ id, method, params });
    }).finally(() => {
      clearTimeout(timer);
      pending.delete(id);
    });
  }
  child.once('error', lost);
  child.once('close', lost);
  child.stdin.on('error', lost);
  child.stdout.on('error', lost);
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  lines.on('line', (line) => {
    if (closed) return;
    try {
      const packet = JSON.parse(line);
      if (packet.method && packet.id != null) {
        // Only project tools registered by GSD. Never grant command, file or MCP approvals.
        if (packet.method === 'item/tool/call' && toolCall) {
          void toolCall(packet.params).then((result) => {
            if (!closed) send({ id: packet.id, result });
          }).catch(lost);
        } else {
          send({ id: packet.id, error: { code: -32601, message: 'Unavailable in Brief' } });
        }
      } else if (packet.method) {
        notify(packet.method, packet.params);
      } else {
        const waiter = pending.get(packet.id);
        if (packet.error) waiter?.reject(new Error('Codex request failed'));
        else waiter?.resolve(packet.result);
      }
    } catch {
      lost();
    }
  });
  return { call, send, close };
}

export async function openCodex(cwd, notify, onExit, toolCall) {
  // A table override (mcp_servers={}) merges with the CLI profile. Disable each
  // inherited server explicitly before creating any thread, then verify the result.
  let extra = [];
  for (let pass = 0; pass < 2; pass++) {
    const rpc = spawnServer(cwd, extra, notify, onExit, toolCall);
    try {
      await rpc.call('initialize', {
        clientInfo: { name: 'gsd_media', title: 'GSD Media', version: '0.1.0' },
        capabilities: { experimentalApi: true },
      });
      rpc.send({ method: 'initialized' });
      const { config } = await rpc.call('config/read', { cwd, includeLayers: false });
      if (config.model_provider !== 'openai' || config.web_search !== 'disabled' ||
          config.features?.shell_tool !== false || config.features?.hooks !== false ||
          config.features?.apps !== false || config.features?.plugins !== false ||
          config.openai_base_url || config.chatgpt_base_url && !['https://chatgpt.com/backend-api', 'https://chatgpt.com/backend-api/'].includes(config.chatgpt_base_url)) {
        throw new Error('Incompatible Codex profile');
      }
      const servers = Object.keys(config.mcp_servers ?? {}).filter((key) => config.mcp_servers[key]?.enabled !== false);
      if (!servers.length) return rpc;
      if (!servers.every((key) => /^[\w-]+$/.test(key))) throw new Error('Unsupported server name');
      extra = servers.map((key) => 'mcp_servers.' + key + '.enabled=false');
    } catch (error) {
      rpc.close();
      throw error;
    }
    rpc.close();
  }
  throw new Error('External tools enabled');
}
