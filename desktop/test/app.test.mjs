import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import electron from 'electron';
import { _electron } from 'playwright-core';
import { serve } from '../protocol.mjs';
import { launchWorker } from '../worker.mjs';
import { BriefCodex } from '../codex.mjs';

const desktop = resolve(import.meta.dirname, '..');
const packaged = process.env.GSD_TEST_BUNDLE === '1';

function captureFrames(file, name, frames) {
  if (!process.env.GSD_TEST_CAPTURE) return;
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', file, '-vf',
    `select='eq(n,0)+eq(n,${Math.floor(frames / 2)})+eq(n,${frames - 1})',scale=360:-2,tile=3x1`, '-frames:v', '1',
    join(process.env.GSD_TEST_CAPTURE, name + '.png')]);
}

async function temporary(t) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'gsd-test-')));
  const peer = await readFile(join(import.meta.dirname, 'fake-codex.cjs'), 'utf8');
  await writeFile(join(dir, 'codex'), '#!' + process.execPath + '\n' + peer, { mode: 0o700 });
  const provider = await readFile(join(import.meta.dirname, 'fake-higgsfield.cjs'), 'utf8');
  await writeFile(join(dir, 'higgsfield'), '#!' + process.execPath + '\n' + provider, { mode: 0o700 });
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function open(profile, action) {
  const executablePath = packaged
    ? join(desktop, 'dist', process.env.GSD_TEST_BUNDLE_DIR || 'GSD Media-darwin-' + process.arch, 'GSD Media.app/Contents/MacOS/GSD Media')
    : electron;
  const args = ['--user-data-dir=' + profile];
  if (!packaged) args.push(join(desktop, 'build'));
  const instance = await _electron.launch({
    executablePath, args, timeout: 15_000, env: { ...process.env, PATH: profile + ':/usr/bin:/bin', HOME: profile, GSD_HIGGSFIELD_BIN: join(profile, 'higgsfield') },
  });
  try {
    assert.equal(await instance.evaluate(({ app }) => app.getPath('userData')), profile);
    assert.equal(await instance.evaluate(({ app }) => app.isPackaged), packaged);
    const page = await instance.firstWindow({ timeout: 12_000 });
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.waitForURL('gsd://app/#/acasa');
    assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
    await action(page, instance);
    assert.deepEqual(errors, []);
  } finally {
    await instance.close();
  }
}

test('only the app origin can reach the private worker, which exits with its parent pipe', async (t) => {
  const profile = await temporary(t);
  const worker = await launchWorker(resolve(desktop, '..'), join(profile, 'projects'), assert.fail);
  try {
    for (const url of ['gsd://elsewhere/api/styles', 'gsd://app.invalid/api/styles', 'https://app/api/styles']) {
      assert.equal((await serve(worker.socketPath, new Request(url))).status, 403);
    }
    assert.equal((await serve(worker.socketPath, new Request('gsd://app/package.json'))).status, 404);
    assert.equal((await serve(worker.socketPath, new Request('gsd://app/internal/projects/x/codex-reply', { method: 'POST' }))).status, 404);
    assert.equal((await serve(worker.socketPath, new Request('gsd://app/internal/codex-tools'))).status, 404);
    assert.equal((await serve(worker.socketPath, new Request('gsd://app/internal/projects/x/codex-tool', { method: 'POST' }))).status, 404);
    const styles = await serve(worker.socketPath, new Request('gsd://app/api/styles'));
    assert.equal((await styles.json())[0].id, 'original');
  } finally {
    await worker.stop();
  }
  await assert.rejects(realpath(worker.socketPath), { code: 'ENOENT' });
});

test('a Studio idea, references and source survive handoff and a full app restart', async (t) => {
  const profile = await temporary(t);
  const clip = join(profile, 'Clip test.mp4');
  const image = join(profile, 'Decor.png');
  const input = ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=480x270:rate=30:duration=2'];
  execFileSync('ffmpeg', [...input, '-c:v', 'libx264', '-an', clip]);
  execFileSync('ffmpeg', [...input, '-frames:v', '1', image]);
  const text = 'Test local de continuitate';
  const projects = join(profile, 'projects');
  let project;
  const play = async (page) => {
    const video = page.locator('video[aria-label^="Sursă originală"]');
    await video.waitFor();
    await video.evaluate(async (el) => {
      el.muted = true;
      await el.play();
      el.currentTime = 1;
    });
    await page.waitForFunction(() => {
      const el = document.querySelector('video[aria-label^="Sursă originală"]');
      return el.currentTime >= 1 && el.videoWidth === 480 && !el.seeking && el.readyState >= 2;
    });
    await video.evaluate((el) => el.pause());
    await page.getByRole('log').getByText(text).waitFor();
    await click(page, 'Versiuni și materiale');
    await page.getByText('@Image1', { exact: true }).waitFor();
  };
  await open(profile, async (page) => {
    const mascot = page.getByRole('button', { name: 'Salută-l pe Clac' });
    await mascot.click();
    await mascot.locator('img').evaluate((img) => img.decode());
    assert.ok(await mascot.locator('img').evaluate((img) => img.naturalWidth > 0));
    await page.getByLabel('Mesaj în Brief').fill(text);
    await page.getByRole('button', { name: 'Trimite în Brief' }).click();
    await page.getByRole('log').getByText(text).waitFor();
    await click(page, 'Materiale');
    await page.getByLabel('Adaugă referințe').setInputFiles([image, clip]);
    await page.getByText('@Video1', { exact: true }).waitFor();
    await page.getByLabel('Adaugă variante MP4').setInputFiles(clip);
    await click(page, 'Etape și clipuri');
    await page.getByText('@Video2', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Alege clipul și deschide în Editing Room' }).click();
    await play(page);
    project = await page.locator('.select-all').innerText();
    const state = JSON.parse(await readFile(join(projects, project, 'project.json')));
    assert.equal(state.workspace.assets.length, 3);
    const source = state.workspace.assets.find((asset) => asset.alias === '@Video2');
    assert.equal(state.workspace.primary_asset_id, source.id);
    const result = await page.evaluate(async (url) => {
      const res = await fetch(url, { headers: { Range: 'bytes=8-23' } });
      return [res.status, ...new Uint8Array(await res.arrayBuffer())];
    }, '/api/projects/' + project + '/assets/' + source.id);
    assert.deepEqual(result, [206, ...(await readFile(clip)).subarray(8, 24)]);
    await page.getByRole('link', { name: 'Conexiuni' }).click();
    await page.getByText('Motorul local răspunde pe acest calculator', { exact: true }).waitFor();
  });
  await open(profile, async (page) => {
    await page.getByRole('link', { name: 'Continuă în Editing Room' }).click();
    await play(page);
    assert.equal(await page.locator('.select-all').innerText(), project);
  });
  assert.deepEqual(await readdir(projects), [project]);
  const state = JSON.parse(await readFile(join(projects, project, 'project.json')));
  assert.equal(state.workspace.messages.length, 1);
  assert.deepEqual(state.edits, []);
});

const log = (page) => page.getByRole('log');
const link = (page, name) => page.getByRole('link', { name, exact: true }).click();
const click = (page, name) => page.getByRole('button', { name, exact: true }).click();
async function send(page, text) {
  await page.getByLabel('Mesaj în Brief').fill(text);
  await click(page, 'Trimite în Brief');
  await log(page).getByText(text, { exact: true }).waitFor();
}
async function connect(page) {
  await link(page, 'Conectează Codex');
  await click(page, 'Conectează Codex');
  await page.getByText('Codex conectat', { exact: true }).waitFor();
}
async function calls(profile) {
  return (await readFile(join(profile, 'calls'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
}
async function workspace(profile, pid) {
  const root = join(profile, 'projects');
  const project = pid ?? (await readdir(root)).find((name) => name.startsWith('prj_'));
  return JSON.parse(await readFile(join(root, project, 'project.json')));
}

test('project list isolates drafts and Brief, restores archived projects and survives restart', async (t) => {
  const profile = await temporary(t);
  const title = 'Poveste de vară';
  const other = 'Clip de iarnă';
  await open(profile, async (page) => {
    await click(page, 'Proiect nou');
    await page.waitForURL('gsd://app/#/studio');
    await send(page, 'Idee de film');
    await click(page, 'Opțiuni pentru Idee de film');
    await click(page, 'Redenumește');
    await page.getByLabel('Numele proiectului').fill(title);
    await click(page, 'Salvează');
    await click(page, 'Opțiuni pentru ' + title);
    await click(page, 'Fixează');
    await page.getByText('Fixate', { exact: true }).waitFor();
    const draft = page.getByLabel('Mesaj în Brief');
    await draft.fill('Ciornă de vară');
    await click(page, 'Ascunde proiectele');
    await click(page, 'Proiect nou');
    await page.waitForFunction(() => document.getElementById('brief-text').value === '');
    assert.equal(await log(page).getByText('Idee de film').count(), 0);
    await send(page, other);
    await click(page, 'Arată proiectele');
    await draft.fill('Ciornă de iarnă');
    const search = page.getByLabel('Caută proiecte');
    await search.fill('vara');
    assert.equal(await page.getByRole('button', { name: 'Deschide ' + other }).count(), 0);
    await click(page, 'Deschide ' + title);
    await log(page).getByText('Idee de film').waitFor();
    assert.equal(await draft.inputValue(), 'Ciornă de vară');
    await search.fill('');
    await click(page, 'Opțiuni pentru ' + other);
    await click(page, 'Șterge');
    await page.getByRole('dialog').getByText(/Coșul de pe Mac/).waitFor();
    await click(page, 'Anulează');
    if (process.env.GSD_TEST_CAPTURE) await page.screenshot({ path: join(process.env.GSD_TEST_CAPTURE, 'projects.png') });
    await click(page, 'Opțiuni pentru ' + title);
    await click(page, 'Arhivează');
    await log(page).getByText('Idee de film').waitFor({ state: 'detached' });
    await click(page, 'Deschide ' + other);
    await log(page).getByText(other).waitFor();
    assert.equal(await draft.inputValue(), 'Ciornă de iarnă');
    assert.doesNotMatch(await page.evaluate(() => JSON.stringify(localStorage)), /Ciornă/);
  });
  await open(profile, async (page) => {
    await page.getByRole('heading', { name: other, level: 1 }).waitFor();
    await click(page, 'Proiecte arhivate');
    await click(page, 'Opțiuni pentru ' + title);
    await click(page, 'Restaurează');
    await page.getByText('Arhiva este goală.').waitFor();
    await click(page, 'Înapoi la proiecte');
    await page.getByText('Fixate', { exact: true }).waitFor();
    if (process.env.GSD_TEST_CAPTURE) await page.screenshot({ path: join(process.env.GSD_TEST_CAPTURE, 'home.png') });
    await click(page, 'Deschide ' + title);
    await log(page).getByText('Idee de film').waitFor();
    assert.equal(await page.getByLabel('Mesaj în Brief').inputValue(), '');
    await link(page, 'Editing Room');
    await log(page).getByText('Idee de film').waitFor();
    await page.getByRole('heading', { name: title, level: 1 }).waitFor();
  });
  assert.equal((await readdir(join(profile, 'projects'))).filter((p) => p.startsWith('prj_')).length, 2);
});

test('switching during a Codex turn keeps the reply and controls in their originating project', async (t) => {
  const profile = await temporary(t);
  await open(profile, async (page) => {
    await connect(page);
    await link(page, 'AI Studio');
    await send(page, 'Suspendat');
    await log(page).getByText('Text provizoriu').waitFor();
    const status = await page.evaluate(async () => {
      const [row] = await (await fetch('/api/desktop/projects')).json();
      return (await fetch('/api/desktop/projects/' + row.project_id, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'archive', stamp: row.stamp, revision: row.revision }),
      })).status;
    });
    assert.equal(status, 409);
    await click(page, 'Proiect nou');
    await page.getByText('Codex lucrează în alt proiect.').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Oprește' }).count(), 0);
    assert.equal(await log(page).getByText('Text provizoriu').count(), 0);
    await click(page, 'Deschide Suspendat');
    await click(page, 'Oprește');
    await log(page).getByText('Ai oprit răspunsul.').waitFor();
    await send(page, 'Conflict');
    await log(page).getByText('Text provizoriu').waitFor();
    await click(page, 'Deschide Proiect nou');
    await page.locator('[aria-current="page"][aria-label="Deschide Proiect nou"]').waitFor();
    await page.getByText('Codex lucrează în alt proiect.').waitFor({ state: 'detached' });
    await send(page, 'Proiectul doi');
    await log(page).getByText('Răspuns pentru Proiectul doi').waitFor();
    assert.equal(await log(page).getByText('Răspuns pentru Conflict').count(), 0);
    await click(page, 'Deschide Suspendat');
    await log(page).getByText('Răspuns pentru Conflict').waitFor();
    await send(page, 'Rapid');
    await log(page).getByText('Răspuns pentru Rapid').waitFor();
    const turns = (await calls(profile)).filter((e) => e.method === 'turn/start').map((e) => e.params.threadId);
    assert.equal(turns.length, 4);
    assert.deepEqual(turns, [turns[0], turns[0], turns[2], turns[0]]);
    assert.notEqual(turns[0], turns[2]);
  });
});

test('direct Brief shares one thread across rooms and restart, preserves the draft and isolates projects', async (t) => {
  const profile = await temporary(t);
  await open(profile, async (page) => {
    await send(page, 'Doar local');
    await send(page, 'Alt mesaj local');
    await connect(page);
    await page.getByLabel('Model Codex').selectOption('test-b');
    await link(page, 'AI Studio');
    await page.getByText('Codex · test-b').waitFor();
    assert.equal(await page.getByLabel('Reasoning').inputValue(), 'high');
    await page.getByLabel('Reasoning').selectOption('xhigh');
    assert.equal(await page.evaluate(async () => (await fetch('/codex/model', { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'test-b', effort: 'unsupported' }) })).status), 409);
    assert.equal((await calls(profile)).filter((entry) => entry.method === 'turn/start').length, 0);
    await log(page).getByRole('button', { name: 'Continuă de la acest mesaj' }).first().click();
    await log(page).getByText('Text provizoriu', { exact: true }).waitFor();
    await page.getByLabel('Mesaj în Brief').fill('Ciornă locală');
    await link(page, 'Editing Room');
    await log(page).getByText('Răspuns pentru Doar local', { exact: true }).waitFor();
    await log(page).getByText('Codex', { exact: true }).waitFor();
    assert.equal(await page.getByLabel('Mesaj în Brief').inputValue(), 'Ciornă locală');
    await send(page, 'Oprire');
    await log(page).getByText('Text provizoriu', { exact: true }).waitFor();
    await click(page, 'Oprește');
    await log(page).getByText('Ai oprit răspunsul.').waitFor();
    const image = join(profile, 'Decor-exclus.png');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=64x64', '-frames:v', '1', image]);
    await click(page, 'Materiale');
    await page.getByLabel('Adaugă referințe').setInputFiles(image);
    await page.getByLabel('Doar stil pentru @Image1').check();
    await send(page, 'Scenariu @Image1');
    await log(page).getByText('Răspuns pentru Scenariu').waitFor();
    await page.reload();
    await log(page).getByText('Răspuns pentru Scenariu').waitFor();
    const snapshot = await workspace(profile);
    assert.deepEqual(snapshot.edits, []);
    const messages = snapshot.workspace.messages;
    assert.equal(messages.length, 6);
    assert.equal(messages[2].reply_to, messages[0].id);
    assert.equal(messages[5].reply_to, messages[4].id);
    assert.equal(messages[5].room, 'editing');
    assert.equal(messages.some((m) => m.text === 'Text provizoriu'), false);
  });
  await open(profile, async (page) => {
    await link(page, 'Continuă în Editing Room');
    await page.getByText('Codex · test-b').waitFor();
    assert.equal(await page.getByLabel('Reasoning').inputValue(), 'xhigh');
    await log(page).getByText('Răspuns pentru Scenariu').waitFor();
    await send(page, 'Rapid');
    await log(page).getByText('Răspuns pentru Rapid').waitFor();
    await click(page, 'Proiect nou');
    await log(page).getByText('Răspuns pentru Rapid').waitFor({ state: 'detached' });
    await send(page, 'Proiect separat');
    await log(page).getByText('Răspuns pentru Proiect separat').waitFor();
    await link(page, 'Conexiuni');
    await click(page, 'Deconectează din GSD');
    await page.getByText('Codex oprit', { exact: true }).waitFor();
  });
  const events = await calls(profile);
  const started = events.filter((entry) => entry.method === 'turn/start').map((entry) => entry.params);
  assert.equal(started.length, 5);
  assert.equal(new Set(started.slice(0, 4).map((p) => p.threadId)).size, 1);
  assert.notEqual(started[4].threadId, started[0].threadId);
  assert.ok(started.every((p) => p.model === 'test-b' && p.effort === 'xhigh' && p.sandboxPolicy.type === 'readOnly' && p.environments.length === 0));
  assert.doesNotMatch(JSON.stringify(started), /Alt mesaj local|Ciornă locală/);
  assert.doesNotMatch(JSON.stringify(started), /Decor-exclus|\.png|asset_[a-f0-9]{32}/);
  assert.match(started[2].input[0].text, /"alias":"@Image1"/);
  assert.match(started[2].input[0].text, /"styleOnly":\["@Image1"\]/);
  assert.match(started[0].input[0].text, /"room":"studio"/);
  assert.match(started[2].input[0].text, /"room":"editing"/);
  assert.equal(events.filter((e) => e.method === 'thread/resume').length, 1);
  assert.equal(events.filter((e) => e.method === 'turn/interrupt').length, 1);
  assert.ok(events.some((e) => e.refused === 501));
  assert.ok(!events.some((e) => e.method?.startsWith('account/login') || e.method === 'account/logout'));
});

test('refuses API-key sessions and unsafe login URLs, and delegates browser login only on request', async (t) => {
  const original = process.env.PATH;
  t.after(() => { process.env.PATH = original; });
  for (const mode of ['api-key', 'bad-url', 'signed-out']) {
    const profile = await temporary(t);
    process.env.PATH = profile;
    await writeFile(join(profile, mode), '');
    if (mode === 'bad-url') await writeFile(join(profile, 'signed-out'), '');
    const opened = [];
    const client = new BriefCodex(profile, null, (url) => opened.push(url));
    const wait = async (state) => {
      for (let count = 0; count < 150 && client.state !== state; count++) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.equal(client.state, state);
    };
    try {
      client.action('connect', {});
      await wait(mode === 'api-key' ? 'unsupported' : 'signedOut');
      assert.deepEqual(opened, []);
      if (mode === 'api-key') continue;
      client.action('login', {});
      await wait(mode === 'bad-url' ? 'offline' : 'ready');
      assert.equal(opened.length, mode === 'bad-url' ? 0 : 1);
      assert.doesNotMatch(JSON.stringify(client.status()), /@|auth.openai|authUrl/);
    } finally {
      client.close();
    }
  }
});

test('a concurrent write, a failed turn and a lost process never save partial text or resubmit', async (t) => {
  const profile = await temporary(t);
  const numberOfTurns = async () => (await calls(profile)).filter((e) => e.method === 'turn/start').length;
  await open(profile, async (page) => {
    await connect(page);
    await link(page, 'AI Studio');
    await send(page, 'Conflict');
    await log(page).getByText('Text provizoriu').waitFor();
    const { workspace: ws } = await workspace(profile);
    const results = await page.evaluate(async (data) => {
      const post = async (path, body) => (await fetch(path, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      })).status;
      const duplicate = await post('/codex/turn', {
        project: data.project_id, message: data.messages[0].id, revision: data.revision,
      });
      const staleStop = await post('/codex/stop', { id: 'previous-attempt' });
      const other = await post('/api/projects/' + data.project_id + '/brief', {
        room: 'studio', text: 'Între timp', revision: data.revision,
      });
      return [duplicate, staleStop, other];
    }, ws);
    assert.deepEqual(results, [409, 409, 201]);
    await log(page).getByText(/Răspuns nesalvat/).waitFor();
    await log(page).getByText('Între timp').waitFor();
    await send(page, 'Eșec');
    await log(page).getByText(/Codex nu a finalizat/).waitFor();
    await send(page, 'Întrerupere');
    await log(page).getByText(/Conexiune întreruptă/).waitFor();
    await link(page, 'Codex indisponibil');
    await click(page, 'Reconectează Codex');
    await page.getByText('Codex conectat', { exact: true }).waitFor();
    await link(page, 'Editing Room');
    await log(page).getByText('Întrerupere', { exact: true }).waitFor();
    assert.equal(await numberOfTurns(), 3);
    await send(page, 'Suspendat');
    await log(page).getByText('Text provizoriu').waitFor();
  });
  await open(profile, async (page) => {
    await link(page, 'Continuă în Editing Room');
    await link(page, 'AI Studio');
    await page.getByText('Codex · test-a').waitFor();
    await log(page).getByText('Suspendat', { exact: true }).waitFor();
    assert.equal(await numberOfTurns(), 4);
    const before = await workspace(profile);
    assert.equal(before.workspace.messages.length, 5);
    assert.ok(before.workspace.messages.every((m) => m.role === 'user'));
    await send(page, 'Mai departe');
    await log(page).getByText('Răspuns pentru Mai departe').waitFor();
    assert.equal(await numberOfTurns(), 5);
    assert.equal((await workspace(profile)).workspace.messages.length, 7);
  });
});

test('native GSD tools take a Studio plan through creator approval and a single Editing Room draft', async (t) => {
  const profile = await temporary(t);
  const clip = join(profile, 'secret-name.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=480x270:rate=30:duration=2',
    '-f', 'lavfi', '-i', 'sine=frequency=360:duration=2', '-c:v', 'libx264', '-c:a', 'aac', clip]);
  await open(profile, async (page) => {
    await connect(page);
    await link(page, 'AI Studio');
    await send(page, 'Plan');
    await click(page, 'Etape și clipuri');
    await page.getByLabel('Etapa proiectului').waitFor();
    assert.deepEqual((await workspace(profile)).workspace.steps, ['Clip final']);
    await click(page, 'Materiale');
    await page.getByLabel('Adaugă variante MP4').setInputFiles(clip);
    await click(page, 'Etape și clipuri');
    await page.getByLabel('Material din proiect').waitFor();
    await click(page, 'Cere o variantă');
    await send(page, 'Propune @Video1');
    await page.getByRole('button', { name: 'Aprobă @Video1' }).waitFor();
    const before = (await workspace(profile)).workspace;
    assert.equal(before.stages[0].approved_asset_id, null);
    assert.equal(before.primary_asset_id, null);
    await click(page, 'Aprobă @Video1');
    await click(page, 'Vezi clipurile');
    await click(page, 'Alege clipul și deschide în Editing Room');
    await page.locator('video[aria-label^="Sursă originală"]').waitFor();
    await send(page, 'Verifică');
    await page.getByText(/Permiți trimiterea la OpenAI.*@Video1/).waitFor();
    await page.reload();
    await page.getByText(/Permiți trimiterea la OpenAI/).waitFor();
    assert.equal(await page.evaluate(async () => (await fetch('/codex/permission', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'expired', allow: true }),
    })).status), 409);
    await click(page, 'Refuz');
    await log(page).getByText('Răspuns pentru Verifică').waitFor();
    assert.deepEqual((await workspace(profile)).edits, []);
  });
  await open(profile, async (page) => {
    await link(page, 'Continuă în Editing Room');
    await page.getByText('Codex · test-a').waitFor();
    await send(page, 'Montează');
    await click(page, 'Permit pentru acest mesaj');
    await log(page).getByText('Răspuns pentru Montează').waitFor();
    const state = await workspace(profile);
    assert.equal(state.workspace.messages.length, 8);
    assert.equal(state.workspace.messages.at(-1).version, 1);
    assert.equal(state.workspace.messages.at(-1).provider, 'codex');
    assert.equal(state.edits.length, 1);
    assert.equal(state.edits[0].segments[0].in, 0.25);
    assert.equal(state.edits[0].segments[0].out, 1.75);
    assert.equal(state.edits[0].effects[0].kind, 'monochrome');
    assert.deepEqual(state.decisions, []);
    await page.getByText(/Se redă v1/).first().waitFor({ timeout: 15_000 });
    await page.waitForFunction(() => Array.from(document.querySelectorAll('video'))
      .some((video) => video.readyState >= 2 && Math.abs(video.duration - 1.5) < 0.05));
    const jobs = join(profile, 'projects', 'jobs');
    const [job] = await readdir(jobs);
    captureFrames(join(jobs, job, 'preview.mp4'), 'preview', 90);
    await link(page, 'AI Studio');
    await click(page, 'Proiect nou');
    await log(page).getByText('Răspuns pentru Montează').waitFor({ state: 'detached' });
    await link(page, 'Acasă');
    await click(page, 'Deschide Plan');
    await page.waitForURL('gsd://app/#/studio');
    await link(page, 'Editing Room');
    await page.waitForURL('gsd://app/#/editing');
    await page.getByText(/Se redă v1/).first().waitFor();
    assert.deepEqual(await readdir(jobs), [job]);
  });
  const events = await calls(profile);
  const starts = events.filter((e) => e.method === 'thread/start');
  assert.equal(starts.length, 1);
  assert.equal(events.filter((e) => e.method === 'thread/resume').length, 1);
  const tools = starts[0].params.dynamicTools;
  assert.equal(tools.length, 13);
  assert.ok(tools.every((tool) => tool.type === 'function' && !tool.inputSchema.properties.project_id));
  assert.equal(events.filter((e) => e.tool === 'get_workflow' && e.success).length, 4);
  assert.equal(events.filter((e) => e.tool === 'reply_brief' && e.success).length, 2);
  assert.equal(events.filter((e) => e.tool === 'reply_brief' && !e.success).length, 3);
  assert.ok(!events.some((e) => ['list_projects', 'start_generation'].includes(e.tool) && e.success));
  assert.deepEqual(events.filter((e) => e.tool === 'inspect_media').map((e) => e.types),
    [['inputText'], ['inputText', 'inputImage', 'inputAudio']]);
});

test('staged changes are discarded on stop, failure or rejection, and cost checks need consent', async (t) => {
  const profile = await temporary(t);
  await open(profile, async (page) => {
    await connect(page);
    await link(page, 'AI Studio');
    await send(page, 'Oprește planul');
    await log(page).getByText('Plan validat', { exact: true }).waitFor();
    assert.deepEqual((await workspace(profile)).workspace.steps, []);
    await click(page, 'Oprește');
    await log(page).getByText('Ai oprit răspunsul.').waitFor();
    await send(page, 'Plan eșuat');
    await log(page).getByText(/Codex nu a finalizat/).waitFor();
    await send(page, 'Plan invalid');
    await log(page).getByText(/Propunerea nu a trecut/).waitFor();
    await send(page, 'Cost');
    await page.getByText(/Permiți o estimare/).waitFor();
    await click(page, 'Refuz');
    await log(page).getByText('Răspuns pentru Cost').waitFor();
    const state = await workspace(profile);
    assert.deepEqual(state.workspace.steps, []);
    assert.equal(state.workspace.messages.filter((m) => m.role === 'assistant').length, 1);
    assert.equal(state.workspace.generations, undefined);
  });
  assert.equal((await calls(profile)).find((e) => e.tool === 'quote_higgsfield').success, false);
});

test('Blender study waits for the creator and attaches a single labelled reference', {
  skip: process.env.GSD_TEST_BLENDER !== '1',
}, async (t) => {
  const profile = await temporary(t);
  await open(profile, async (page) => {
    await connect(page);
    await link(page, 'AI Studio');
    await send(page, 'Plan');
    await click(page, 'Etape și clipuri');
    await page.getByLabel('Etapa proiectului').waitFor();
    await click(page, 'Cere o variantă');
    await send(page, 'Previz');
    await page.getByRole('button', { name: 'Autorizează randarea locală' }).waitFor();
    const before = (await workspace(profile)).workspace;
    assert.equal(before.generations[0].status, 'quoted');
    assert.deepEqual(before.assets, []);
    const route = '/api/projects/' + before.project_id + '/generations/' + before.generations[0].id + '/render';
    const render = (revision) => page.evaluate(async ({ route, revision }) => (await fetch(route, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ revision }),
    })).status, { route, revision });
    assert.equal(await render(before.revision), 409);
    await click(page, 'Autorizează randarea locală');
    await click(page, 'Randează cu Blender');
    await page.getByRole('button', { name: 'Aprobă @Video1' }).waitFor({ timeout: 185_000 });
    const after = (await workspace(profile)).workspace;
    assert.equal(after.generations.length, 1);
    assert.equal(after.generations[0].status, 'completed');
    assert.equal(after.assets.length, 1);
    assert.equal(after.assets[0].role, 'reference');
    assert.equal(after.assets[0].ai_label, true);
    assert.equal(after.assets[0].duration_s, 1);
    captureFrames(join(profile, 'projects', after.project_id, 'assets', after.assets[0].id + '.mp4'), 'blender', 24);
    assert.equal(after.stages[0].approved_asset_id, null);
    assert.equal(after.primary_asset_id, null);
    assert.equal(await render(after.revision), 409);
    assert.deepEqual((await workspace(profile)).workspace, after);
  });
});

test('upgrading a text-only conversation preserves Brief and does not replay old text', async (t) => {
  const profile = await temporary(t);
  await open(profile, async (page) => {
    await connect(page);
    await link(page, 'AI Studio');
    await send(page, 'Mesaj anterior');
    await log(page).getByText('Răspuns pentru Mesaj anterior').waitFor();
  });
  const dir = join(profile, 'brief-codex');
  const file = join(dir, (await readdir(dir)).find((name) => name.includes('-prj_')));
  const { threadId } = JSON.parse(await readFile(file));
  await writeFile(file, JSON.stringify({ threadId }));
  await open(profile, async (page) => {
    await link(page, 'Continuă în AI Studio');
    await page.getByText('Codex · test-a').waitFor();
    await log(page).getByText('Răspuns pentru Mesaj anterior').waitFor();
    await send(page, 'Plan');
    await click(page, 'Etape și clipuri');
    await page.getByLabel('Etapa proiectului').waitFor();
    await click(page, 'Cere modificări');
    await page.getByLabel('Ce vrei să schimbi la această etapă?').fill('Schimbă direcția');
    await page.getByRole('region', { name: 'Revizuirea etapelor' }).getByText('Trimite în Brief').click();
    await log(page).getByText('Răspuns pentru Schimbă direcția').waitFor();
  });
  const record = JSON.parse(await readFile(file));
  assert.equal(record.previousThreadId, threadId);
  assert.notEqual(record.threadId, threadId);
  const recent = (await calls(profile)).filter((e) => e.method === 'turn/start' && e.params.threadId === record.threadId);
  assert.equal(recent.length, 2);
  assert.doesNotMatch(JSON.stringify(recent), /Mesaj anterior/);
  assert.equal((await workspace(profile)).workspace.messages.length, 6);
});

async function providerCalls(profile, method) {
  const events = (await readFile(join(profile, 'provider-calls'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
  return events.filter((event) => event.method === method);
}

test('direct Higgsfield consent, exact quote, changed price and single receipt across restart', async (t) => {
  const profile = await temporary(t);
  const image = join(profile, 'secret-name.png');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=64x64', '-frames:v', '1', image]);
  await writeFile(join(profile, 'provider-out'), '');
  await open(profile, async (page) => {
    await connect(page);
    await click(page, 'Conectează Higgsfield');
    await page.getByText('Autentifică-te cu Higgsfield', { exact: true }).waitFor();
    assert.equal((await providerCalls(profile, 'auth login')).length, 0);
    await click(page, 'Autentifică-te cu Higgsfield');
    await page.getByText('Higgsfield conectat', { exact: true }).waitFor();
    assert.doesNotMatch(await page.getByRole('region', { name: 'Higgsfield' }).innerText(), /creator@/);
    await link(page, 'AI Studio');
    await send(page, 'Plan');
    await click(page, 'Etape și clipuri');
    await page.getByLabel('Etapa proiectului').waitFor();
    await click(page, 'Materiale');
    await page.getByLabel('Adaugă referințe').setInputFiles(image);
    await click(page, 'Etape și clipuri');
    await page.getByLabel('Material din proiect').waitFor();
    await click(page, 'Cere o variantă');
    await send(page, 'Imagine @Image1');
    const card = page.getByRole('region', { name: 'Producția etapei' });
    await card.getByText('@Image1 · stil').waitFor();
    assert.equal((await providerCalls(profile, 'upload create')).length, 0);
    await card.getByText(/Total estimat · 2 credite/).waitFor();
    assert.doesNotMatch(JSON.stringify(await providerCalls(profile, 'generate cost')), /Peisaj imaginar|secret-name|image-references/);
    assert.equal((await providerCalls(profile, 'upload create')).length, 0);
    assert.equal((await providerCalls(profile, 'generate create')).length, 0);
    await writeFile(join(profile, 'price-changed'), '');
    await click(page, 'Generează o imagine');
    await card.getByText(/Prețul s-a schimbat/).waitFor();
    await card.getByText(/Total reverificat · 4 credite/).waitFor();
    assert.equal((await providerCalls(profile, 'generate create')).length, 0);
    await click(page, 'Generează o imagine');
    await log(page).getByText('Se generează…').waitFor();
    const created = await providerCalls(profile, 'generate create');
    assert.equal(created.length, 1);
    assert.deepEqual(created[0].args, (await providerCalls(profile, 'generate cost')).at(-1).args);
    assert.doesNotMatch(JSON.stringify(created), /secret-name|\/Users\/|\/var\//);
    const state = (await workspace(profile)).workspace;
    assert.equal(state.generations[0].confirmed_credits, 4);
    assert.equal(state.generations[0].status, 'running');
    assert.equal(state.stages[0].approved_asset_id, null);
    assert.doesNotMatch(await log(page).innerText(), /Copiază|Verifică rezultatul/);
  });
  await open(profile, async (page) => {
    await link(page, 'Continuă în AI Studio');
    await writeFile(join(profile, 'failed'), '');
    await log(page).getByText('Eșuată').waitFor({ timeout: 18_000 });
    assert.equal((await providerCalls(profile, 'generate create')).length, 1);
    assert.equal((await providerCalls(profile, 'upload create')).length, 1);
    await link(page, 'Conexiuni');
    await click(page, 'Deconectează Higgsfield din GSD');
    await page.getByText('Deconectat', { exact: true }).waitFor();
    assert.equal((await providerCalls(profile, 'auth logout')).length, 0);
  });
});

test('native voice requires a preset, and an uncertain create is never repeated', async (t) => {
  const profile = await temporary(t);
  await writeFile(join(profile, 'lost'), '');
  await open(profile, async (page) => {
    await connect(page);
    await click(page, 'Conectează Higgsfield');
    await page.getByText('Higgsfield conectat', { exact: true }).waitFor();
    await link(page, 'AI Studio');
    await send(page, 'Plan');
    await click(page, 'Etape și clipuri');
    await page.getByLabel('Etapa proiectului').waitFor();
    await send(page, 'Voce');
    await click(page, 'Încarcă vocile disponibile');
    await page.getByLabel('Voce Higgsfield').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Generează vocea' }).isDisabled(), true);
    await page.getByLabel('Voce Higgsfield').selectOption('voice-one');
    await click(page, 'Generează vocea');
    await log(page).getByText(/Trimitere neconfirmată/).waitFor();
    await page.reload();
    await log(page).getByText(/Trimitere neconfirmată/).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Generează vocea' }).count(), 0);
    const created = await providerCalls(profile, 'generate create');
    assert.equal(created.length, 1);
    assert.deepEqual(JSON.parse(created[0].args[2]), [{ text: 'Bună dimineața', voice_id: 'voice-one', voice_type: 'preset' }]);
    assert.equal((await providerCalls(profile, 'upload create')).length, 0);
  });
});

// Simulate four completed downloads through the worker's normal verification and attachment path.
// This process runs only against the temporary test store, with the network boundary replaced.
function completeImages(profile, pid) {
  const script = `
import sys, subprocess
from pathlib import Path
from unittest.mock import patch
from engine import higgsfield as hf, workspace
from engine.projects import ProjectStore
profile, pid = Path(sys.argv[1]), sys.argv[2]
provider = hf.Higgsfield(ProjectStore(profile/'projects'))
jobs = [job for job in workspace.get_brief(provider.store, pid)['generations'] if job['status']=='running']
assert 1 <= len(jobs) <= 4
for i, job in enumerate(reversed(jobs)):
    def download(url, target):
        source = ['testsrc2=s=320x180','smptebars=s=320x180','testsrc=s=180x320','rgbtestsrc=s=320x180'][i]
        subprocess.run(['ffmpeg','-v','error','-f','lavfi','-i',source,'-frames:v','1','-c:v','png','-f','image2',str(target)],check=True)
    with patch.object(hf,'_account',return_value=(provider.owner,{})), patch.object(hf,'_download',side_effect=download), patch.object(hf,'_cli',return_value={'status':'completed','id':job['provider_job_id'],'job_type':job['model']}):
        provider.check(pid,job['id'])
`;
  execFileSync(resolve(desktop, '../engine/.venv/bin/python'), ['-B', '-c', script, profile, pid], {
    cwd: resolve(desktop, '..'), env: { PATH: process.env.PATH, HOME: profile, HF_HUB_OFFLINE: '1' },
  });
}

test('four images use one approval, arrive together in Brief and resolve the selected @name', async (t) => {
  const profile = await temporary(t);
  const image = join(profile, 'seed.png');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=64x64', '-frames:v', '1', image]);
  let selected, pid, alternate;
  await open(profile, async (page, instance) => {
    await connect(page);
    await click(page, 'Conectează Higgsfield');
    await page.getByText('Higgsfield conectat', { exact: true }).waitFor();
    await link(page, 'AI Studio');
    await page.getByLabel('Model Codex').selectOption('test-b');
    await page.getByText('Codex · test-b').waitFor();
    await page.getByLabel('Reasoning').selectOption('xhigh');
    await send(page, 'Plan');
    await click(page, 'Etape și clipuri');
    await page.getByLabel('Etapa proiectului').waitFor();
    await click(page, 'Materiale');
    await page.getByLabel('Adaugă referințe').setInputFiles(image);
    await click(page, 'Etape și clipuri');
    await page.getByLabel('Material din proiect').waitFor();
    await send(page, 'Imagine @Image1');
    await log(page).getByRole('button', { name: '4', exact: true }).click();
    await log(page).getByText(/8 credite pentru 4 imagini/).waitFor();
    assert.equal((await providerCalls(profile, 'upload create')).length, 0);
    await click(page, 'Generează 4 imagini');
    await log(page).getByText(/În lucru · 0 \/ 4/).waitFor({ timeout: 20_000 });
    const project = (await workspace(profile)).workspace;
    assert.equal(project.generations.length, 4);
    assert.equal((await providerCalls(profile, 'upload create')).length, 1);
    assert.equal((await providerCalls(profile, 'generate create')).length, 4);
    pid = project.project_id;
    await click(page, 'Proiect nou');
    await log(page).getByText('Plan', { exact: true }).waitFor({ state: 'detached' });
    completeImages(profile, pid);
    await page.getByLabel('Mesaj în Brief').fill('Alt proiect');
    assert.equal(await log(page).getByRole('region', { name: 'Rezultatele generării' }).count(), 0);
    await click(page, 'Deschide Plan');
    const gallery = log(page).getByRole('region', { name: 'Rezultatele generării' });
    await gallery.getByText('4 / 4').waitFor();
    const images = gallery.getByRole('button', { name: /Alege în Brief @Image/ });
    assert.equal(await images.count(), 4);
    const state = (await workspace(profile, pid)).workspace;
    selected = state.assets.find((a) => a.id === state.generations[1].asset_id);
    alternate = state.assets.find((a) => a.id === state.generations[0].asset_id);
    assert.equal(await images.nth(1).getAttribute('aria-label'), 'Alege în Brief ' + selected.alias);
    for (const [width, height] of [[1440, 900], [1280, 720]]) {
      await instance.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, height]);
      await page.waitForFunction((w) => innerWidth === w, width);
      await gallery.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await page.waitForFunction(() => Array.from(document.querySelectorAll('[aria-label="Rezultatele generării"] img'))
        .every((img) => img.complete && img.naturalWidth));
      const boxes = await images.evaluateAll((items) => items.map((el) => el.getBoundingClientRect().toJSON()));
      const bounds = await log(page).boundingBox();
      assert.equal(boxes[0].y, boxes[1].y);
      const columns = await gallery.locator('.frames').evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
      assert.equal(columns, 2);
      assert.ok(boxes[2].y > boxes[0].y && boxes[3].y === boxes[2].y);
      assert.ok(boxes[1].x > boxes[0].x && boxes[3].x > boxes[2].x);
      assert.ok(boxes.every((box) => box.y >= bounds.y - 1 && box.bottom <= bounds.y + bounds.height + 1));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (process.env.GSD_TEST_CAPTURE) await page.screenshot({ path: join(process.env.GSD_TEST_CAPTURE, 'studio-' + width + '.png') });
    }
    await page.keyboard.press('Meta+b');
    await page.getByRole('button', { name: 'Arată proiectele' }).waitFor();
    await page.keyboard.press('Meta+k');
    await page.waitForFunction(() => document.activeElement?.type === 'search');
    await click(page, 'Deschide ' + selected.alias);
    await page.getByLabel('Nume în proiect', { exact: true }).fill('suzi');
    await click(page, 'Salvează numele');
    await gallery.getByRole('button', { name: 'Deschide @suzi' }).waitFor();
    assert.equal(await page.getByRole('button', { name: /^Aprobă/ }).count(), 0);
    assert.equal((await workspace(profile, pid)).workspace.stages[0].approved_asset_id, null);
    await click(page, 'Alege în Brief @suzi');
    await click(page, 'Etape și clipuri');
    await page.getByRole('button', { name: 'Alege @suzi', pressed: true }).waitFor();
    await click(page, 'Alege ' + alternate.alias);
    await gallery.getByRole('button', { name: 'Alege în Brief ' + alternate.alias, pressed: true }).waitFor();
    const changed = (await workspace(profile, pid)).workspace;
    assert.equal(changed.stages[0].approved_asset_id, alternate.id);
    assert.equal(changed.revision, state.revision + 3);
    assert.deepEqual(changed.messages, state.messages);
    assert.deepEqual(changed.generations, state.generations);
    assert.equal(changed.stages[0].asset_ids.length, 4);
    if (process.env.GSD_TEST_CAPTURE) await page.screenshot({ path: join(process.env.GSD_TEST_CAPTURE, 'choice.png') });
  });
  await open(profile, async (page) => {
    await link(page, 'Continuă în AI Studio');
    await page.getByText('Codex · test-b').waitFor();
    await log(page).getByRole('button', { name: 'Deschide @suzi' }).waitFor();
    await click(page, 'Etape și clipuri');
    await page.getByRole('button', { name: 'Alege ' + alternate.alias, pressed: true }).waitFor();
    await click(page, 'Alege @suzi');
    await log(page).getByRole('button', { name: 'Alege în Brief @suzi', pressed: true }).waitFor();
    await log(page).getByRole('button', { name: 'Deselectează' }).click();
    await page.getByRole('button', { name: 'Alege @suzi', pressed: false }).waitFor();
    assert.equal((await workspace(profile, pid)).workspace.stages[0].approved_asset_id, null);
    const input = page.getByLabel('Mesaj în Brief');
    await input.fill('Character sheet @su');
    await page.getByRole('option', { name: /@suzi/ }).click();
    assert.equal(await input.inputValue(), 'Character sheet @suzi ');
    await input.press('Enter');
    await log(page).getByText('@suzi · identitate').waitFor();
    const ws = (await workspace(profile, pid)).workspace;
    assert.deepEqual(ws.messages.at(-2).asset_ids, [selected.id]);
    assert.deepEqual(ws.generations.at(-1).references, [{ asset_id: selected.id, role: 'identity' }]);
    assert.equal((await providerCalls(profile, 'generate create')).length, 4);
    assert.equal((await providerCalls(profile, 'upload create')).length, 1);
    await click(page, 'Refuză');
    await link(page, 'Editing Room');
    await page.getByLabel('Mesaj în Brief').fill('Folosește @suzi');
    await page.getByLabel('Mesaj în Brief').press('Enter');
    await log(page).getByText('Răspuns pentru Folosește @suzi').waitFor();
    assert.deepEqual((await workspace(profile, pid)).workspace.messages.at(-2).asset_ids, [selected.id]);
  });
});

test('all suggestions can be skipped before choosing a standalone MP4 for Editing Room', async (t) => {
  const profile = await temporary(t);
  const clip = join(profile, 'independent.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=480x270:rate=30:duration=2',
    '-c:v', 'libx264', '-an', clip]);
  await open(profile, async (page) => {
    await connect(page);
    await link(page, 'AI Studio');
    await send(page, 'Plan flexibil');
    await click(page, 'Etape și clipuri');
    const stage = page.getByLabel('Etapa proiectului');
    await stage.waitFor();
    const { stages, messages } = (await workspace(profile)).workspace;
    for (const step of stages) {
      await page.waitForFunction((id) => document.querySelector('[aria-label="Etapa proiectului"]').value === id, step.id);
      await click(page, 'Sari peste etapă');
    }
    await page.getByRole('button', { name: 'Reia etapa' }).waitFor();
    await click(page, 'Materiale');
    await page.getByLabel('Adaugă variante MP4').setInputFiles(clip);
    await click(page, 'Etape și clipuri');
    await click(page, 'Clipuri · 1');
    await click(page, 'Alege clipul și deschide în Editing Room');
    await page.locator('video[aria-label^="Sursă originală"]').waitFor();
    const ws = (await workspace(profile)).workspace;
    assert.ok(ws.stages.every((s) => s.skipped && !s.approved_asset_id));
    assert.equal(ws.primary_asset_id, ws.assets[0].id);
    assert.deepEqual(ws.messages, messages);
    assert.equal(ws.generations, undefined);
  });
  assert.equal((await calls(profile)).filter((e) => e.method === 'turn/start').length, 1);
});

test('optional stages let Brief move directly to video with the selected references and no spend', async (t) => {
  const profile = await temporary(t);
  const files = ['red', 'blue'].map((color) => {
    const file = join(profile, color + '.png');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=64x64', '-frames:v', '1', file]);
    return file;
  });
  let steps;
  await open(profile, async (page, instance) => {
    await instance.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 720));
    await connect(page);
    await click(page, 'Conectează Higgsfield');
    await page.getByText('Higgsfield conectat', { exact: true }).waitFor();
    await link(page, 'AI Studio');
    await send(page, 'Plan flexibil');
    await click(page, 'Etape și clipuri');
    const stage = page.getByLabel('Etapa proiectului');
    await stage.waitFor();
    steps = (await workspace(profile)).workspace.stages.map((s) => s.id);
    await click(page, 'Sari peste etapă');
    await page.waitForFunction((id) => document.querySelector('[aria-label="Etapa proiectului"]').value === id, steps[1]);
    await stage.selectOption(steps[0]);
    await click(page, 'Reia etapa');
    await page.getByRole('button', { name: 'Sari peste etapă' }).waitFor();
    await click(page, 'Materiale');
    await page.getByLabel('Adaugă referințe').setInputFiles(files);
    await page.getByText('@Image2', { exact: true }).waitFor();
    await click(page, 'Etape și clipuri');
    const assets = (await workspace(profile)).workspace.assets;
    for (const [i, asset] of assets.entries()) {
      await stage.selectOption(steps[i + 2]);
      await page.getByLabel('Material din proiect').selectOption(asset.id);
      await click(page, 'Adaugă la etapă');
      await click(page, 'Alege ' + asset.alias);
      await page.getByRole('button', { name: 'Alege ' + asset.alias, pressed: true }).waitFor();
    }
    await stage.selectOption(steps[4]);
    await click(page, 'Cere o variantă');
    await send(page, 'Propune cadrul inițial');
    await log(page).getByText(/Total estimat · 2 credite/).waitFor();
    await send(page, 'Continuăm direct cu video de 2 secunde');
    await log(page).getByText(/durată între 4 și 10 secunde/).waitFor();
    assert.equal((await workspace(profile)).workspace.generations.length, 1);
    await send(page, 'Continuăm direct cu video pe baza referințelor');
    await log(page).getByText('Cerere înlocuită').waitFor();
    await log(page).getByText(/Total estimat · 2 credite/).waitFor();
    await page.getByRole('button', { name: 'Generează clipul' }).waitFor();
    assert.equal(await stage.inputValue(), steps[5]);
    assert.equal(await page.getByRole('button', { name: 'Generează o imagine' }).count(), 0);
    const state = (await workspace(profile)).workspace;
    assert.equal(state.generations.length, 2);
    assert.equal(state.generations[0].status, 'superseded');
    assert.equal(state.generations[1].status, 'permission');
    assert.deepEqual(state.generations[1].references.map((r) => r.asset_id), assets.map((a) => a.id));
    assert.equal(state.stages[4].skipped, true);
    assert.equal(state.stages[5].approved_asset_id, null);
    if (process.env.GSD_TEST_CAPTURE) await page.screenshot({ path: join(process.env.GSD_TEST_CAPTURE, 'optional.png') });
  });
  await open(profile, async (page) => {
    await link(page, 'Continuă în AI Studio');
    await click(page, 'Etape și clipuri');
    const stage = page.getByLabel('Etapa proiectului');
    await stage.waitFor();
    assert.equal(await stage.inputValue(), steps[5]);
    await stage.selectOption(steps[4]);
    await click(page, 'Reia etapa');
    await page.getByRole('button', { name: 'Sari peste etapă' }).waitFor();
    assert.equal((await workspace(profile)).workspace.generations[0].status, 'superseded');
  });
  assert.equal((await providerCalls(profile, 'upload create')).length, 0);
  assert.equal((await providerCalls(profile, 'generate create')).length, 0);
});

test('one accepted concept opens quantity, then wardrobe, then the selected 4K identity sheet', async (t) => {
  const profile = await temporary(t);
  await open(profile, async (page) => {
    await connect(page);
    await click(page, 'Conectează Higgsfield');
    await page.getByText('Higgsfield conectat', { exact: true }).waitFor();
    await link(page, 'AI Studio');
    await send(page, 'Da, sună bine');
    await log(page).getByText('Câte portrete?').waitFor();
    await log(page).getByText(/Total estimat · 2 credite/).waitFor();
    const before = (await workspace(profile)).workspace;
    assert.equal(before.messages.length, 2);
    assert.deepEqual(before.stages.map((s) => s.kind), ['portrait', 'outfit', 'character', 'location', 'anchor', 'video']);
    assert.equal(before.generations[0].model, 'text2image_soul_v2');
    assert.doesNotMatch(before.generations[0].prompt, /film grain|sunset/);
    assert.equal((await providerCalls(profile, 'generate create')).length, 0);
    if (process.env.GSD_TEST_CAPTURE) await page.screenshot({ path: join(process.env.GSD_TEST_CAPTURE, 'quantity.png') });
    const choose = async (count, name) => {
      await click(page, count === 1 ? 'Generează o imagine' : 'Generează ' + count + ' imagini');
      const group = log(page).getByRole('region', { name: 'Rezultatele generării' }).last();
      await group.getByText('În lucru · 0 / ' + count).waitFor({ timeout: 15_000 });
      completeImages(profile, before.project_id);
      await group.getByText(count + ' / ' + count).waitFor();
      await group.getByRole('button', { name: /Deschide @Image/ }).first().click();
      await page.getByLabel('Nume în proiect', { exact: true }).fill(name);
      await click(page, 'Salvează numele');
      await click(page, 'Alege în Brief @' + name);
      await group.getByRole('button', { name: 'Alege în Brief @' + name, pressed: true }).waitFor();
    };
    await choose(1, 'suzi');
    await page.getByRole('group', { name: 'Pregătește variante în Brief' }).getByRole('button', { name: '2' }).click();
    await log(page).getByText(/Total estimat · 4 credite pentru 2 imagini/).waitFor();
    const outfit = (await workspace(profile)).workspace.generations.at(-1);
    assert.equal(outfit.resolution, '2k');
    assert.match(outfit.prompt, /flat lay/);
    await choose(2, 'outfit1');
    await page.getByRole('group', { name: 'Pregătește variante în Brief' }).waitFor();
    await send(page, 'Character sheet @suzi cu @outfit1');
    await log(page).getByText('@suzi · identitate / @outfit1 · ținută').waitFor();
    await log(page).getByText(/Total estimat · 2 credite/).waitFor();
    const ws = (await workspace(profile)).workspace;
    const job = ws.generations.at(-1);
    assert.equal(job.resolution, '4k');
    assert.match(job.prompt, /same uniform light grey studio background in all three panels/);
    assert.deepEqual(job.references.map((r) => r.asset_id), ws.stages.slice(0, 2).map((s) => s.approved_asset_id));
    assert.equal((await providerCalls(profile, 'upload create')).length, 0);
    assert.equal((await providerCalls(profile, 'generate create')).length, 3);
    const turns = (await calls(profile)).filter((e) => e.method === 'turn/start');
    assert.equal(turns.length, 3);
    for (const [index, recipe] of ['character-portrait', 'outfit', 'character-sheet'].entries()) {
      assert.ok(turns[index].params.input[0].text.includes('name: ' + recipe + '\n'));
    }
    assert.match(turns[2].params.input[0].text, /same uniform light grey studio background in all three panels/);
    assert.doesNotMatch(await log(page).innerText(), /character-portrait|character-sheet|Consultă pașii|Alege fluxul/);
    await click(page, 'Etape și clipuri');
    const stages = page.getByLabel('Etapa proiectului');
    await stages.selectOption(ws.stages[0].id);
    await page.getByRole('button', { name: 'Alege @suzi', pressed: true }).waitFor();
    await stages.selectOption(ws.stages[1].id);
    const other = ws.assets.find((a) => ws.stages[1].asset_ids.includes(a.id) && !a.handle);
    await click(page, 'Alege ' + other.alias);
    await log(page).getByText('Cerere înlocuită', { exact: true }).waitFor();
    const after = (await workspace(profile)).workspace;
    assert.equal(after.generations.at(-1).status, 'superseded');
    assert.deepEqual(after.stages.slice(0, 2).map((s) => s.approved_asset_id), [job.references[0].asset_id, other.id]);
    assert.deepEqual(after.messages, ws.messages);
    assert.equal((await providerCalls(profile, 'generate create')).length, 3);
    assert.equal((await calls(profile)).filter((e) => e.method === 'turn/start').length, 3);
  });
});

test('image analysis is opt-in on send, applies once, and never opens a second confirmation', async (t) => {
  const profile = await temporary(t);
  const image = join(profile, 'ref.png');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=64x64', '-frames:v', '1', image]);
  await open(profile, async (page) => {
    await connect(page);
    await link(page, 'AI Studio');
    await click(page, 'Materiale');
    await page.getByLabel('Adaugă referințe').setInputFiles(image);
    await page.getByText('@Image1', { exact: true }).first().waitFor();
    for (const [index, allow] of [false, true, false].entries()) {
      await page.getByLabel('Mesaj în Brief').fill('Analizează @Image1');
      await page.getByText(/OpenAI primește @Image1/).waitFor();
      if (allow) await click(page, 'Trimite și analizează');
      else if (index === 0) await click(page, 'Trimite în Brief');
      else await page.getByLabel('Mesaj în Brief').press('Enter');
      await log(page).getByText('Răspuns pentru Analizează @Image1').nth(index).waitFor();
      assert.equal(await page.getByText('Permit pentru acest mesaj').count(), 0);
    }
    const checks = (await calls(profile)).filter((e) => e.tool === 'inspect_asset');
    assert.deepEqual(checks.map((e) => e.types.includes('inputImage')), [false, true, false]);
  });
});

test('Obturator keeps the vertical player visible, compares drafts and exports the approved version', async (t) => {
  const profile = await temporary(t);
  const clip = join(profile, 'Vertical.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=270x480:rate=30:duration=2',
    '-f', 'lavfi', '-i', 'sine=frequency=360:duration=2', '-c:v', 'libx264', '-c:a', 'aac', clip]);
  await open(profile, async (page, instance) => {
    await connect(page);
    await link(page, 'Editing Room');
    await click(page, 'Alege sursa');
    await page.getByLabel('Alege un clip MP4').setInputFiles(clip);
    await page.locator('video[aria-label^="Sursă originală"]').waitFor();
    await click(page, 'Închide materialele');
    const screen = page.getByRole('region', { name: 'Previzualizare' });
    for (const version of [1, 2]) {
      await send(page, version === 1 ? 'Montează' : 'Scoate efectul alb-negru');
      if (version === 1) await click(page, 'Permit pentru acest mesaj');
      await screen.getByRole('button', { name: 'Aprobă v' + version }).waitFor({ timeout: 20000 });
    }
    const capture = async (label) => {
      if (process.env.GSD_TEST_CAPTURE) await page.screenshot({ scale: 'css', path: join(process.env.GSD_TEST_CAPTURE, label + '.png') });
    };
    for (const [width, height] of [[1440, 900], [1280, 720]]) {
      await instance.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, height]);
      await page.waitForFunction((w) => innerWidth === w, width);
      await page.waitForFunction(() => document.querySelector('.screen video')?.readyState >= 2);
      const box = await screen.locator('video').boundingBox();
      assert.ok(box.width >= 290 && box.height >= 515 && Math.abs(box.width / box.height - 9 / 16) < 0.01);
      assert.ok(await screen.evaluate((node) => node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight + 1));
      await capture('edit-' + width);
      await click(page, 'Compară');
      assert.equal(await screen.locator('video').count(), 2);
      await capture('compare-' + width);
      await click(page, 'Înapoi la v2');
    }
    await click(page, 'Închide Brief');
    await page.getByRole('region', { name: 'Brief' }).waitFor({ state: 'hidden' });
    assert.equal(await screen.getByRole('button', { name: /Exportă/ }).count(), 0);
    await click(page, 'Aprobă v2');
    await click(page, 'Exportă v2 · aprobată');
    await screen.getByRole('link', { name: 'Descarcă MP4 · v2' }).waitFor({ timeout: 30000 });
    await capture('export');
    assert.equal((await workspace(profile)).edits.length, 2);
    assert.equal((await calls(profile)).filter((e) => e.method === 'turn/start').length, 2);
  });
});
