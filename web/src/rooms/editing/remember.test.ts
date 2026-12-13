import { describe, expect, it, vi } from 'vitest';
import { ApiError, type Api } from '../../data/api';
import { exampleRevise, exampleUpload } from '../../data/examples';
import { createMockApi } from '../../data/mockApi';
import type { Workspace } from '../../data/workspace';
import { browserMemory, type Remembered } from './remember';
import { createEditingSession, exportedVersion, previewReady, type EditingSession } from './session';

const KEY = 'test';
/** What the room keeps about the fixture upload: no transcript, only whether it had words. */
const CLIP = { assetId: exampleUpload.asset_id, durationS: exampleUpload.duration_s, hasWords: exampleUpload.transcript.length > 0 };

function fakeStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

/** The examples stand-in, presented as the engine and counting the renders it is asked for. */
function fakeEngine() {
  const mock = createMockApi({ delay: 0 });
  const calls = { render: 0, versions: [] as number[] };
  const api: Api = {
    ...mock,
    mode: 'engine',
    async render(input) {
      calls.render += 1;
      calls.versions.push(input.version);
      return mock.render(input);
    },
  };
  return { api, calls };
}

function open(api: Api, storage: ReturnType<typeof fakeStorage>) {
  return createEditingSession(api, { jobPollMs: 1, projectPollMs: 60_000, memory: browserMemory(storage, KEY) });
}

async function until(check: () => boolean, what: string) {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > 2000) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

/** Runs the page load: start() reopens what the browser remembers. */
async function reload(api: Api, storage: ReturnType<typeof fakeStorage>): Promise<EditingSession> {
  const session = open(api, storage);
  session.start();
  session.stop();
  // The reopen starts on a later tick, so wait for it to begin as well as to end.
  await new Promise((resolve) => setTimeout(resolve, 5));
  await until(() => session.getState().busy === null, 'reopen to finish');
  return session;
}

async function withFirstEdit(session: EditingSession) {
  await session.pickSource(null);
  await session.createFirstEdit();
  await until(() => previewReady(session.getState(), 1), 'preview v1');
}

const record = (storage: ReturnType<typeof fakeStorage>) => JSON.parse(storage.data.get(KEY)!) as Remembered;

describe('Editing Room, reopening the project after a reload', () => {
  it('keeps desktop previews, exports and drafts scoped to their original project', async () => {
    const { api, calls } = fakeEngine();
    const storage = fakeStorage();
    const memory = browserMemory(storage, KEY, true);
    const session = createEditingSession(api, { jobPollMs: 1, memory });
    await withFirstEdit(session);
    await session.approveHead();
    await session.exportApproved();
    const first = session.getState().project!.project_id;
    const renders = calls.render;
    session.setDraft('Ciornă');
    session.adoptWorkspace({ project_id: 'prj_002', revision: 0, assets: [], messages: [],
      steps: [], primary_asset_id: null }, null);
    expect(session.getState().draft).toBe('');
    expect(session.getState().exportJob).toBeNull();
    expect(JSON.stringify([...storage.data])).not.toContain('Ciornă');
    await session.openProject(first);
    expect(session.getState().draft).toBe('Ciornă');
    expect(previewReady(session.getState(), 1)).toBe(true);
    expect(exportedVersion(session.getState())).toBe(1);
    expect(calls.render).toBe(renders);
    session.closeProject(first, true);
    expect(memory.load()).toBeNull();
    expect(memory.forProject?.(first)).toBeNull();
    expect(memory.forProject?.('prj_002')?.projectId).toBe('prj_002');
  });

  it('reads the project again and starts no new render', async () => {
    const { api, calls } = fakeEngine();
    const storage = fakeStorage();
    const before = open(api, storage);
    await withFirstEdit(before);
    await before.approveHead();
    await before.send(exampleRevise.request);
    await until(() => previewReady(before.getState(), 2), 'preview v2');
    await before.exportApproved();
    expect(exportedVersion(before.getState())).toBe(1);
    const renders = calls.render;

    const after = await reload(api, storage);
    const state = after.getState();
    expect(calls.render).toBe(renders);
    expect(state.project).toEqual({ project_id: 'prj_001', head_version: 2, approved_version: 1, versions: [1, 2] });
    expect(state.clip).toEqual(CLIP);
    expect(state.source?.url).toBe(`/api/media/${exampleUpload.asset_id}`);
    expect(state.shown).toBe(2);
    expect(previewReady(state, 1) && previewReady(state, 2)).toBe(true);
    expect(state.versions[1].origin).toBe('style');
    expect(state.versions[2].origin).toBe('chat');
    expect(state.versions[2].summary).toEqual(before.getState().versions[2].summary);
    expect(exportedVersion(state)).toBe(1);
    expect(state.exportJob?.result_url).toBe(before.getState().exportJob?.result_url);
    expect(state.thread.filter((item) => item.kind === 'card').map((item) => 'version' in item && item.version)).toEqual([1, 2]);
    expect(state.thread.some((item) => 'text' in item && item.text.includes('redeschis'))).toBe(true);
    expect(state.draft).toBe('');
  });

  it('describes a restored version the same way after a reload', async () => {
    const { api } = fakeEngine();
    const storage = fakeStorage();
    const before = open(api, storage);
    await withFirstEdit(before);
    await before.send(exampleRevise.request);
    await until(() => previewReady(before.getState(), 2), 'preview v2');
    await before.restore(1);
    await until(() => previewReady(before.getState(), 3), 'preview v3');

    const after = await reload(api, storage);
    expect(after.getState().versions[3].origin).toBe('restore');
    expect(after.getState().versions[3].summary).toEqual(before.getState().versions[3].summary);
  });

  it('reopens a project that has no edit yet, with its source', async () => {
    const { api, calls } = fakeEngine();
    const storage = fakeStorage();
    await open(api, storage).pickSource(null);

    const after = await reload(api, storage);
    const state = after.getState();
    expect(state.project?.head_version).toBeNull();
    expect(state.clip).toEqual(CLIP);
    expect(state.thread).toEqual([]);
    expect(calls.render).toBe(0);
    // The first edit can still be created from what was remembered.
    await after.createFirstEdit();
    await until(() => previewReady(after.getState(), 1), 'preview v1 after reopen');
  });

  it('renders again only the version whose job is not on record', async () => {
    const { api, calls } = fakeEngine();
    const storage = fakeStorage();
    const before = open(api, storage);
    await withFirstEdit(before);
    await before.send(exampleRevise.request);
    await until(() => previewReady(before.getState(), 2), 'preview v2');
    const renders = calls.render;
    const saved = record(storage);
    storage.data.set(KEY, JSON.stringify({ ...saved, previews: { 1: saved.previews[1] } }));

    const after = await reload(api, storage);
    await until(() => previewReady(after.getState(), 2), 'new preview v2');
    expect(calls.render).toBe(renders + 1);
    expect(after.getState().shown).toBe(2);
  });

  it('keeps a failed preview failed until the creator retries it', async () => {
    const { api, calls } = fakeEngine();
    const storage = fakeStorage();
    const before = open(api, storage);
    await withFirstEdit(before);
    api.simulate!.failNextRender();
    await before.send(exampleRevise.request);
    await until(() => before.getState().versions[2]?.preview?.status === 'failed', 'failed preview v2');
    const renders = calls.render;

    const after = await reload(api, storage);
    expect(after.getState().versions[2].preview?.status).toBe('failed');
    expect(after.getState().shown).toBe(1);
    expect(calls.render).toBe(renders);
  });

  it('forgets a project the engine no longer has', async () => {
    const storage = fakeStorage();
    await withFirstEdit(open(fakeEngine().api, storage));
    expect(storage.data.has(KEY)).toBe(true);

    // Another engine, as after its project folder was emptied.
    const after = await reload(fakeEngine().api, storage);
    expect(storage.data.has(KEY)).toBe(false);
    expect(after.getState().project).toBeNull();
    expect(after.getState().thread).toEqual([]);
  });

  it('keeps the record and says so when the engine does not answer', async () => {
    const { api } = fakeEngine();
    const storage = fakeStorage();
    await withFirstEdit(open(api, storage));
    const down: Api = {
      ...api,
      async getProject() {
        throw new ApiError(0, { code: 'NETWORK', message: 'Motorul nu răspunde.', retryable: true });
      },
    };

    const after = await reload(down, storage);
    expect(storage.data.has(KEY)).toBe(true);
    expect(after.getState().project).toBeNull();
    expect(after.getState().thread.some((item) => item.kind === 'error')).toBe(true);
    // The engine is back: the next page load reopens the project.
    expect((await reload(api, storage)).getState().project?.head_version).toBe(1);
  });

  it('replaces the record when another clip is picked', async () => {
    const { api } = fakeEngine();
    const storage = fakeStorage();
    const session = open(api, storage);
    await withFirstEdit(session);
    await session.approveHead();
    await session.exportApproved();
    expect(record(storage).exportJob).not.toBeNull();

    await session.pickSource(null);
    expect(record(storage).previews).toEqual({});
    expect(record(storage).exportJob).toBeNull();
    expect(record(storage).origins).toEqual({});
  });

  it('stores nothing and reopens nothing in examples mode', async () => {
    const storage = fakeStorage();
    const mock = createMockApi({ delay: 0 });
    const session = open(mock, storage);
    await withFirstEdit(session);
    expect(storage.data.size).toBe(0);

    // A record left by engine mode is not opened by the examples.
    await withFirstEdit(open(fakeEngine().api, storage));
    const after = await reload(mock, storage);
    expect(after.getState().project).toBeNull();
    expect(storage.data.has(KEY)).toBe(true);
  });
});

describe('Editing Room, what stays in the browser', () => {
  it('keeps no transcript, only whether words were found', async () => {
    const storage = fakeStorage();
    await withFirstEdit(open(fakeEngine().api, storage));
    const text = storage.data.get(KEY)!;
    expect(exampleUpload.transcript.length).toBeGreaterThan(0);
    expect(text).not.toContain('transcript');
    for (const word of exampleUpload.transcript) expect(text).not.toContain(JSON.stringify(word.text));
    expect(record(storage).clip).toEqual(CLIP);
  });

  it('rewrites a record in the first shape at once, without its transcript', async () => {
    const { api } = fakeEngine();
    const storage = fakeStorage();
    await withFirstEdit(open(api, storage));
    const { clip: _clip, ...rest } = record(storage);
    storage.data.set(KEY, JSON.stringify({ ...rest, upload: exampleUpload }));
    expect(storage.data.get(KEY)).toContain('transcript');

    expect(browserMemory(storage, KEY).load()?.clip).toEqual(CLIP);
    expect(storage.data.get(KEY)).not.toContain('transcript');
    // The project still reopens from the rewritten record.
    const after = await reload(api, storage);
    expect(after.getState().project?.head_version).toBe(1);
    expect(after.getState().clip).toEqual(CLIP);
  });
});

describe('Editing Room, opening a project by its ID', () => {
  /** A project made elsewhere, as an MCP import would: this browser has no record of it. */
  async function madeElsewhere() {
    const engine = fakeEngine();
    const other = open(engine.api, fakeStorage());
    await withFirstEdit(other);
    await other.approveHead();
    await other.send(exampleRevise.request);
    await until(() => previewReady(other.getState(), 2), 'preview v2 elsewhere');
    engine.calls.render = 0;
    engine.calls.versions = [];
    return engine;
  }

  it('reads the project, finds the source in the edit and renders the previews in turn, newest first', async () => {
    const { api, calls } = await madeElsewhere();
    const storage = fakeStorage();
    const session = open(api, storage);
    await session.openProject('prj_001');
    await until(() => previewReady(session.getState(), 1) && previewReady(session.getState(), 2), 'both previews');

    const state = session.getState();
    expect(state.project).toEqual({ project_id: 'prj_001', head_version: 2, approved_version: 1, versions: [1, 2] });
    // Neither the length of the source nor whether it has speech is known.
    expect(state.clip).toEqual({ assetId: state.versions[1].edit.segments[0].src, durationS: null, hasWords: null });
    expect(state.source).toEqual({ name: 'prj_001', url: `/api/media/${exampleUpload.asset_id}` });
    expect(state.versions[1].origin).toBe('external');
    expect(state.shown).toBe(2);
    expect(calls.versions).toEqual([2, 1]);
    expect(state.thread.some((item) => 'text' in item && item.text.includes('după ID'))).toBe(true);
    // From here on a reload reopens it from the record, with no new render.
    expect(record(storage).projectId).toBe('prj_001');
    expect(Object.keys(record(storage).previews)).toEqual(['1', '2']);
    const after = await reload(api, storage);
    expect(after.getState().shown).toBe(2);
    expect(calls.render).toBe(2);
  });

  it('takes the source from the first edit, not from a later one', async () => {
    const { api } = await madeElsewhere();
    const later: Api = {
      ...api,
      async getEdit(projectId, version) {
        const edit = await api.getEdit(projectId, version);
        return version === 1 ? edit : { ...edit, segments: edit.segments.map((segment) => ({ ...segment, src: 'asset_other' })) };
      },
    };
    const session = open(later, fakeStorage());
    await session.openProject('prj_001');
    expect(session.getState().clip?.assetId).toBe(exampleUpload.asset_id);
    expect(session.getState().source?.url).toBe(`/api/media/${exampleUpload.asset_id}`);
  });

  it('uses the record when the browser already knows the project', async () => {
    const { api, calls } = fakeEngine();
    const storage = fakeStorage();
    await withFirstEdit(open(api, storage));
    const renders = calls.render;

    const session = open(api, storage);
    await session.openProject('prj_001');
    expect(previewReady(session.getState(), 1)).toBe(true);
    expect(session.getState().clip).toEqual(CLIP);
    expect(calls.render).toBe(renders);
  });

  it('leaves the room as it was when the project does not exist', async () => {
    const { api } = fakeEngine();
    const storage = fakeStorage();
    const session = open(api, storage);
    await withFirstEdit(session);
    session.setDraft('text netrimis');

    await session.openProject('prj_missing');
    const state = session.getState();
    expect(state.project?.project_id).toBe('prj_001');
    expect(previewReady(state, 1)).toBe(true);
    expect(state.draft).toBe('text netrimis');
    expect(state.thread.at(-1)).toMatchObject({ kind: 'error' });
    expect(record(storage).projectId).toBe('prj_001');
  });

  it('refuses an ID that is not one, without asking the engine', async () => {
    const { api } = fakeEngine();
    let asked = 0;
    const session = open({ ...api, getProject: async (id) => ((asked += 1), api.getProject(id)) }, fakeStorage());
    await session.openProject('../jobs/x?y=1');
    expect(asked).toBe(0);
    expect(session.getState().thread.at(-1)).toMatchObject({ kind: 'error' });
  });

  it('says so when the project has no edit yet, and opens nothing', async () => {
    const { api } = fakeEngine();
    await open(api, fakeStorage()).pickSource(null);
    const session = open(api, fakeStorage());
    await session.openProject('prj_001');
    expect(session.getState().project).toBeNull();
    expect(session.getState().thread.at(-1)).toMatchObject({ kind: 'error' });
  });

  it('does nothing in examples mode', async () => {
    const mock = createMockApi({ delay: 0 });
    await withFirstEdit(open(mock, fakeStorage()));
    const session = open(mock, fakeStorage());
    await session.openProject('prj_001');
    expect(session.getState().project).toBeNull();
    expect(session.getState().thread).toEqual([]);
  });
});

describe('browserMemory', () => {
  it('treats a damaged or foreign record as nothing remembered', () => {
    const storage = fakeStorage();
    const memory = browserMemory(storage, KEY);
    storage.data.set(KEY, '{not json');
    expect(memory.load()).toBeNull();
    storage.data.set(KEY, JSON.stringify({ projectId: 'prj_001', name: 'a.mp4', upload: { ...exampleUpload, project_id: 'prj_other' }, previews: {} }));
    expect(memory.load()).toBeNull();
  });

  it('works without any storage', () => {
    const memory = browserMemory(null);
    memory.save({ projectId: 'p', name: 'n', clip: CLIP, styleId: null, previews: {}, exportJob: null, origins: {}, restored: {} });
    expect(memory.load()).toBeNull();
    memory.clear();
  });

  it('survives a storage that refuses to write', () => {
    const memory = browserMemory({
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => undefined,
    });
    expect(() =>
      memory.save({ projectId: 'p', name: 'n', clip: CLIP, styleId: null, previews: {}, exportJob: null, origins: {}, restored: {} }),
    ).not.toThrow();
  });
});

describe('Editing Room, Brief before the first edit', () => {
  function workspace(withSource: boolean): Workspace {
    const ws: Workspace = {
      project_id: exampleUpload.project_id,
      revision: 1,
      primary_asset_id: null,
      assets: [
        { id: 'ref1', alias: '@Video1', name: 'style.mp4', kind: 'video', role: 'reference', duration_s: 4 },
        { id: 'ref2', alias: '@Video2', name: 'style.mp4', kind: 'video', role: 'reference', duration_s: 8 },
      ],
      messages: [],
      steps: [],
    };
    if (withSource) {
      ws.primary_asset_id = exampleUpload.asset_id;
      ws.assets.push({
        id: exampleUpload.asset_id,
        name: 'original.mp4',
        alias: '@Video3',
        kind: 'video',
        role: 'source',
        duration_s: exampleUpload.duration_s,
      });
    }
    return ws;
  }

  it('remembers a project before the source exists and never promotes a reference to source', async () => {
    const { api, calls } = fakeEngine();
    await api.upload(null);
    const ws = workspace(false);
    api.getWorkspace = async () => ws;
    const storage = fakeStorage();
    const before = open(api, storage);
    before.adoptWorkspace(ws, null);
    expect(record(storage).projectId).toBe(ws.project_id);
    expect(record(storage).clip.assetId).toBe('');
    expect(storage.data.get(KEY)).not.toContain('style.mp4');
    const after = await reload(api, storage);
    expect(after.getState().project?.project_id).toBe(ws.project_id);
    expect(after.getState().clip).toBeNull();
    expect(after.getState().source).toBeNull();
    const other = open(api, fakeStorage());
    await other.openProject(ws.project_id);
    expect(other.getState().project?.project_id).toBe(ws.project_id);
    expect(other.getState().clip).toBeNull();
    expect(calls.render).toBe(0);
  });

  it('opens the actual source by ID and after reload without editing or rendering it', async () => {
    const { api, calls } = fakeEngine();
    await api.upload(null);
    const ws = workspace(true);
    api.getWorkspace = async () => ws;
    const createEdit = vi.spyOn(api, 'createEdit');
    const storage = fakeStorage();
    const session = open(api, storage);
    await session.openProject(ws.project_id);
    expect(session.getState().source).toEqual({ name: 'original.mp4', url: `/api/media/${ws.primary_asset_id}` });
    expect(session.getState().clip?.durationS).toBe(exampleUpload.duration_s);
    const after = await reload(api, storage);
    expect(after.getState().source).toEqual(session.getState().source);
    expect(after.getState().project?.head_version).toBeNull();
    expect(after.getState().shown).toBeNull();
    expect(createEdit).not.toHaveBeenCalled();
    expect(calls.render).toBe(0);
  });

  it('finds a source added outside the browser after the project was remembered without one', async () => {
    const { api, calls } = fakeEngine();
    await api.upload(null);
    const storage = fakeStorage();
    open(api, storage).adoptWorkspace(workspace(false), null);
    api.getWorkspace = async () => workspace(true);
    const after = await reload(api, storage);
    expect(after.getState().clip?.assetId).toBe(exampleUpload.asset_id);
    expect(record(storage).clip.assetId).toBe(exampleUpload.asset_id);
    expect(calls.render).toBe(0);
  });

  it('keeps edits, comparison and approval across workspace updates and releases no borrowed URL', async () => {
    const { api, calls } = fakeEngine();
    const storage = fakeStorage();
    const session = open(api, storage);
    await withFirstEdit(session);
    await session.approveHead();
    await session.send(exampleRevise.request);
    await until(() => previewReady(session.getState(), 2), 'preview v2');
    session.compareVersions(1, 2);
    const before = session.getState();
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    try {
      session.adoptWorkspace(workspace(true), 'blob:workspace');
      expect(session.getState().source?.url).toBe('blob:workspace');
      expect(session.getState().project).toEqual(before.project);
      expect(session.getState().versions).toBe(before.versions);
      expect(session.getState().compare).toEqual({ left: 1, right: 2 });
      expect(storage.data.get(KEY)).not.toContain('blob:workspace');
      session.adoptWorkspace({ ...workspace(false), project_id: 'prj_next' }, null);
      expect(revoke).not.toHaveBeenCalledWith('blob:workspace');
      expect(session.getState().project?.project_id).toBe('prj_next');
      expect(session.getState().versions).toEqual({});
      expect(session.getState().compare).toBeNull();
      expect(calls.render).toBe(2);
    } finally {
      revoke.mockRestore();
    }
  });
});
