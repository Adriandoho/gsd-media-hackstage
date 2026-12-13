import { readFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { join } from 'node:path';
import { Readable } from 'node:stream';

const origin = 'gsd://app';
const csp = [
  "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
  "font-src 'self'", "connect-src 'self'", "img-src 'self' blob: data:",
  "media-src 'self' blob:", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'none'",
].join('; ');
const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', woff2: 'font/woff2', webp: 'image/webp' };

// Keep the regular /api contract and forward only the headers the engine needs.
// The web layer never receives a socket path or access to the filesystem.
async function engineResponse(socketPath, path, request) {
  const headers = { host: 'localhost' };
  for (const key of ['content-type', 'content-length', 'range']) {
    if (request.headers.has(key)) headers[key] = request.headers.get(key);
  }
  const body = request.body && Readable.fromWeb(request.body);
  return new Promise((resolve, reject) => {
    const stream = httpRequest({ socketPath, path, method: request.method, headers, signal: request.signal }, (response) => {
      const received = new Headers();
      for (const key of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'content-disposition']) {
        if (response.headers[key]) received.set(key, response.headers[key]);
      }
      received.set('cache-control', 'no-store');
      received.set('x-content-type-options', 'nosniff');
      resolve(new Response(Readable.toWeb(response), { status: response.statusCode, headers: received }));
    });
    stream.on('error', reject);
    if (body) body.on('error', (error) => stream.destroy(error)).pipe(stream);
    else stream.end();
  });
}

// Only the desktop controller can post an assistant reply. Do not proxy
// /internal from the renderer, even for requests from the app origin.
export async function workerJson(socketPath, path, body, timeout = 10_000) {
  const request = new Request(origin + path, {
    signal: AbortSignal.timeout(timeout),
    ...(body && {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }),
  });
  const response = await engineResponse(socketPath, path, request);
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    throw Object.assign(new Error('Rejected by worker'), { status: response.status, problem: problem?.error });
  }
  return response.json();
}

export async function serve(socketPath, request, codex) {
  const { pathname, search } = new URL(request.url);
  if (!request.url.startsWith(origin + '/') || search || !['GET', 'POST'].includes(request.method)) {
    return new Response(null, { status: 403 });
  }
  if (codex && pathname.startsWith('/codex/')) {
    const action = pathname.slice('/codex/'.length);
    if (request.method === 'GET' && action === 'status') {
      return Response.json(codex.status(), { headers: { 'cache-control': 'no-store' } });
    }
    if (request.method !== 'POST' || request.headers.get('content-type') !== 'application/json') {
      return new Response(null, { status: 403 });
    }
    try {
      const text = await request.text();
      if (text.length > 1024) throw new Error('Too large');
      await codex.action(action, JSON.parse(text));
      return Response.json(codex.status(), { headers: { 'cache-control': 'no-store' } });
    } catch {
      return Response.json({ error: {
        code: 'CODEX_CONFLICT', message: 'Verifică starea Codex și proiectul înainte să continui.', retryable: false,
      } }, { status: 409 });
    }
  }
  if (request.method === 'POST' && codex?.attempt &&
      pathname === '/api/desktop/projects/' + codex.attempt.project) {
    return Response.json({ error: {
      code: 'PROJECT_BUSY', message: 'Așteaptă răspunsul Codex sau oprește-l în Brief.', retryable: false,
    } }, { status: 409 });
  }
  if (pathname.startsWith('/api/')) return engineResponse(socketPath, pathname, request);
  const file = pathname === '/' ? '/index.html' : pathname;
  if (request.method !== 'GET' || (file !== '/index.html' && !/^\/assets\/[\w.-]+\.(js|css|woff2|webp)$/.test(file))) {
    return new Response(null, { status: 404 });
  }
  try {
    const bytes = await readFile(join(import.meta.dirname, 'ui', file));
    return new Response(bytes, { headers: {
      'content-type': types[file.split('.').at(-1)],
      'content-security-policy': csp,
      'x-content-type-options': 'nosniff',
    } });
  } catch {
    return new Response(null, { status: 404 });
  }
}
