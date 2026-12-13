import { describe, expect, it } from 'vitest';
import type { Api } from '../../data/api';
import type { Job } from '../../data/contract';
import { exampleEditV1, exampleProject, exampleRevise, exampleStyle, exampleUpload } from '../../data/examples';
import { createMockApi } from '../../data/mockApi';
import {
  createEditingSession,
  previewReady,
  replyText,
  sourceClip,
  versionStatus,
  type EditingSession,
} from './session';

const REQUEST = exampleRevise.request;

function open(api: Api = createMockApi({ delay: 0 })) {
  // The project poll is long on purpose. Tests call refresh() themselves.
  return createEditingSession(api, { jobPollMs: 1, projectPollMs: 60_000 });
}

async function until(check: () => boolean, what: string) {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > 2000) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

async function withFirstEdit(session: EditingSession) {
  await session.pickSource(null);
  await session.createFirstEdit();
  await until(() => previewReady(session.getState(), 1), 'preview v1');
}

describe('Editing Room session on the examples', () => {
  it('follows the demo path and ends on the fixture project', async () => {
    const session = open();
    await withFirstEdit(session);
    expect(session.getState().shown).toBe(1);
    expect(versionStatus(session.getState(), 1)).toBe('draft');

    await session.approveHead();
    expect(session.getState().project?.approved_version).toBe(1);

    await session.send(REQUEST);
    const during = session.getState();
    expect(during.project).toEqual(exampleProject);
    expect(during.versions[2].origin).toBe('chat');
    expect(during.versions[2].summary.title).toBe('Zoom eliminat');
    // v2 is still rendering: the last good preview stays on screen.
    expect(previewReady(during, 2)).toBe(false);
    expect(during.shown).toBe(1);
    expect(versionStatus(during, 2)).toBe('rendering');
    expect(replyText(during, 2)).toBe('Lucrez la v2. Până e gata, pe ecran rămâne preview-ul v1.');

    await until(() => previewReady(session.getState(), 2), 'preview v2');
    const ready = session.getState();
    expect(ready.shown).toBe(2);
    expect(versionStatus(ready, 2)).toBe('draft');
    expect(versionStatus(ready, 1)).toBe('approved');
    expect(replyText(ready, 2)).toBe('Am scos zoomul de la 1,20 s. Tăieturile, sunetul și subtitrările au rămas la fel.');
    expect(ready.draft).toBe('');

    session.compareVersions(1, 2);
    expect(session.getState().compare).toEqual({ left: 1, right: 2 });

    await session.approveHead();
    expect(session.getState().project?.approved_version).toBe(2);
    expect(versionStatus(session.getState(), 1)).toBe('previous');
  });

  it('exports exactly the approved version, also when a newer one exists', async () => {
    const session = open();
    await withFirstEdit(session);
    await session.exportApproved();
    expect(session.getState().exportJob).toBeNull();

    await session.approveHead();
    await session.send(REQUEST);
    await until(() => previewReady(session.getState(), 2), 'preview v2');

    await session.exportApproved();
    expect(session.getState().exportJob?.version).toBe(1);
    expect(session.getState().exportJob?.quality).toBe('final');

    await session.approveHead();
    expect(session.getState().exportJob).toBeNull();
    await session.exportApproved();
    expect(session.getState().exportJob?.version).toBe(2);
    expect(session.getState().exportJob?.status).toBe('succeeded');
  });

  it('keeps the unsent text when a version arrives from outside', async () => {
    const api = createMockApi({ delay: 0 });
    const session = open(api);
    await withFirstEdit(session);
    session.setDraft('Fă cartonul final mai scurt');

    await api.simulate.externalRevision();
    await session.refresh();

    const state = session.getState();
    expect(state.project?.head_version).toBe(2);
    expect(state.versions[2].origin).toBe('external');
    expect(state.draft).toBe('Fă cartonul final mai scurt');
    await until(() => session.getState().shown === 2, 'v2 on screen');
    expect(replyText(session.getState(), 2)).toMatch(/^v2 a fost salvată din afara site-ului\./);
  });

  it('on a stale base keeps the text, reloads the project and resends nothing', async () => {
    const api = createMockApi({ delay: 0 });
    const session = open(api);
    await withFirstEdit(session);

    // MCP saves v2 before the site re-reads the project. The site still believes v1 is the head.
    await api.simulate.externalRevision();
    await session.send(REQUEST);

    const state = session.getState();
    expect(state.draft).toBe(REQUEST);
    expect(state.conflict?.intent).toEqual({ kind: 'request', text: REQUEST });
    expect(state.conflict?.message).toContain('Verifică v2');
    expect(state.conflict?.currentVersion).toBe(2);
    // The project was read again: v2 is here, and it is the outside version, not the creator's request.
    expect(state.project?.versions).toEqual([1, 2]);
    expect(state.versions[2].origin).toBe('external');

    session.dismissConflict();
    expect(session.getState().conflict).toBeNull();
    expect(session.getState().draft).toBe(REQUEST);
  });

  it('reapplies a request only when asked, without showing it twice', async () => {
    const mock = createMockApi({ delay: 0 });
    let outsideFirst = true;
    const api: Api = {
      ...mock,
      async revise(input) {
        if (outsideFirst) {
          // Someone else saves v2 first: a new end card text. The zoom is still there.
          outsideFirst = false;
          await mock.revise({ project_id: input.project_id, base_version: 1, changes: { captions: [] } });
        }
        return mock.revise(input);
      },
    };
    const session = open(api);
    await withFirstEdit(session);

    session.setDraft(REQUEST);
    await session.send(REQUEST);
    expect(session.getState().conflict?.currentVersion).toBe(2);
    expect(session.getState().project?.versions).toEqual([1, 2]);
    expect(session.getState().draft).toBe(REQUEST);

    session.setDraft('altă idee');
    await session.reapply();
    const state = session.getState();
    expect(state.conflict).toBeNull();
    expect(state.project?.head_version).toBe(3);
    expect(state.versions[3].origin).toBe('chat');
    // The reapplied request removed the zoom and kept what v2 brought.
    expect(state.versions[3].edit.zooms).toEqual([]);
    expect(state.versions[3].edit.captions).toEqual([]);
    expect(state.draft).toBe('altă idee');
    expect(state.thread.filter((item) => item.kind === 'user')).toHaveLength(1);
  });

  it('starts a new clip from the first style, not from the one picked for the earlier clip', async () => {
    const second = { ...exampleStyle, id: 'al-doilea', name: 'Al doilea' };
    const api: Api = { ...createMockApi({ delay: 0 }), listStyles: async () => [exampleStyle, second] };
    const session = open(api);

    await session.pickSource(null);
    expect(session.getState().styleId).toBe(exampleStyle.id);
    session.selectStyle('al-doilea');
    expect(session.getState().styleId).toBe('al-doilea');

    // "Schimbă": another clip, another project. The earlier style may not fit it.
    await session.pickSource(null);
    expect(session.getState().styleId).toBe(exampleStyle.id);
  });

  it('does not send a caption typed on an older version, and applies it only on request', async () => {
    const api = createMockApi({ delay: 0 });
    const session = open(api);
    await withFirstEdit(session);

    // The editor opened on v1. A version saved from outside arrives while the creator types.
    await api.simulate.externalRevision();
    await session.refresh();
    expect(session.getState().project?.head_version).toBe(2);

    await session.editCaption(2.7, 'al meu.', 1);

    const blocked = session.getState();
    expect(blocked.project?.versions).toEqual([1, 2]);
    expect(blocked.conflict?.intent).toEqual({ kind: 'editCaption', start: 2.7, text: 'al meu.' });
    expect(blocked.conflict?.currentVersion).toBe(2);
    expect(blocked.conflict?.message).toContain('începută pe v1');

    await session.reapply();
    const state = session.getState();
    expect(state.conflict).toBeNull();
    expect(state.project?.versions).toEqual([1, 2, 3]);
    expect(state.versions[3].edit.captions[2].text).toBe('al meu.');
    // What the outside version brought stays.
    expect(state.versions[3].edit.zooms).toEqual([]);
  });

  it('reapplies a manual change on the new head, keeping what that version brought', async () => {
    const session = open();
    await withFirstEdit(session);

    session.simulateConflict();
    expect(session.getState().simulation.conflictNext).toBe(true);
    await session.editCaption(2.7, 'nou.');

    const blocked = session.getState();
    expect(blocked.simulation.conflictNext).toBe(false);
    expect(blocked.conflict?.intent).toEqual({ kind: 'editCaption', start: 2.7, text: 'nou.' });
    expect(blocked.project?.versions).toEqual([1, 2]);
    expect(blocked.versions[2].edit.zooms).toEqual([]);
    expect(blocked.versions[2].edit.captions[2].text).toBe('meu.');

    await session.reapply();
    const applied = session.getState();
    expect(applied.conflict).toBeNull();
    expect(applied.project?.versions).toEqual([1, 2, 3]);
    expect(applied.versions[3].origin).toBe('manual');
    expect(applied.versions[3].edit.captions[2].text).toBe('nou.');
    // v2 removed the zoom from outside. The reapplied change did not bring it back.
    expect(applied.versions[3].edit.zooms).toEqual([]);
  });

  it('does not reapply a change that the new head already made', async () => {
    const session = open();
    await withFirstEdit(session);
    session.simulateConflict();
    await session.removeZoom(1.2);
    expect(session.getState().conflict?.intent).toEqual({ kind: 'removeZoom', at: 1.2 });

    await session.reapply();
    const state = session.getState();
    expect(state.conflict).toBeNull();
    expect(state.project?.versions).toEqual([1, 2]);
    expect(state.thread.at(-1)).toMatchObject({ kind: 'assistant' });
  });

  it('never moves an approval to a version that arrived meanwhile', async () => {
    const session = open();
    await withFirstEdit(session);
    session.simulateConflict();
    await session.approveHead();

    expect(session.getState().conflict?.intent).toEqual({ kind: 'approve', version: 1 });
    expect(session.getState().project?.approved_version).toBeNull();

    await session.reapply();
    expect(session.getState().conflict).toBeNull();
    expect(session.getState().project?.approved_version).toBeNull();
    expect(session.getState().project?.head_version).toBe(2);
  });

  it('restores v1 as v3 without moving the approval', async () => {
    const session = open();
    await withFirstEdit(session);
    await session.approveHead();
    await session.send(REQUEST);
    await until(() => previewReady(session.getState(), 2), 'preview v2');

    await session.restore(1);
    const state = session.getState();
    expect(state.project).toEqual({ project_id: 'prj_001', head_version: 3, approved_version: 1, versions: [1, 2, 3] });
    expect(state.versions[3].origin).toBe('restore');
    expect(state.versions[3].summary.title).toBe('Revenire la v1');
    expect(state.versions[3].edit.zooms).toEqual(state.versions[1].edit.zooms);
    expect(versionStatus(state, 2)).toBe('previous');

    // v3 is not approved: the export still takes v1 until v3 is approved.
    await until(() => previewReady(session.getState(), 3), 'preview v3');
    await session.exportApproved();
    expect(session.getState().exportJob?.version).toBe(1);
    await session.approveHead();
    await session.exportApproved();
    expect(session.getState().exportJob?.version).toBe(3);
  });

  it('edits one caption as a new version and ignores an unchanged text', async () => {
    const session = open();
    await withFirstEdit(session);
    await session.editCaption(2.7, 'meu.');
    expect(session.getState().project?.versions).toEqual([1]);

    await session.editCaption(2.7, '  al meu.  ');
    const state = session.getState();
    expect(state.versions[2].origin).toBe('manual');
    expect(state.versions[2].edit.captions.map((c) => c.text)).toEqual(['Ăsta', 'e ceasul', 'al meu.']);
    expect(state.versions[2].edit.zooms).toEqual(state.versions[1].edit.zooms);
    expect(state.versions[2].summary.title).toBe('Subtitrări modificate');
  });

  it('offers the same job again after a wait without a result, and starts no other job', async () => {
    const mock = createMockApi({ delay: 0 });
    let renders = 0;
    let stuck = true;
    const api: Api = {
      ...mock,
      async render(input) {
        renders += 1;
        return mock.render(input);
      },
      async getJob(jobId): Promise<Job> {
        if (stuck) {
          return { id: jobId, project_id: 'prj_001', version: 1, quality: 'preview', status: 'running', progress: 45, result_url: null, error: null };
        }
        return mock.getJob(jobId);
      },
    };
    const session = createEditingSession(api, { jobPollMs: 1, projectPollMs: 60_000, jobTimeoutMs: 20 });
    await session.pickSource(null);
    await session.createFirstEdit();
    await until(() => session.getState().versions[1]?.stalled === true, 'stalled preview v1');
    expect(versionStatus(session.getState(), 1)).toBe('rendering');
    expect(renders).toBe(1);

    stuck = false;
    session.resumePreview(1);
    await until(() => previewReady(session.getState(), 1), 'preview v1 after resume');
    expect(session.getState().versions[1].stalled).toBe(false);
    expect(renders).toBe(1);
  });

  it('gives the text back when the request cannot be handled', async () => {
    const session = open();
    await withFirstEdit(session);
    await session.send('Fă hook-ul mai agresiv.');
    const state = session.getState();
    expect(state.draft).toBe('Fă hook-ul mai agresiv.');
    expect(state.project?.versions).toEqual([1]);
    expect(state.thread.at(-1)?.kind).toBe('error');
  });

  it('keeps the last good preview when a render fails, then retries on request', async () => {
    const api = createMockApi({ delay: 0 });
    const session = open(api);
    await withFirstEdit(session);

    api.simulate.failNextRender();
    await session.send(REQUEST);
    await until(() => session.getState().versions[2]?.preview?.status === 'failed', 'failed preview v2');

    const failed = session.getState();
    expect(failed.shown).toBe(1);
    expect(versionStatus(failed, 2)).toBe('failed');
    session.show(2);
    expect(session.getState().shown).toBe(1);

    session.retryPreview(2);
    await until(() => previewReady(session.getState(), 2), 'preview v2 after retry');
    expect(session.getState().shown).toBe(2);
  });

  it('never lets a late job of an older version replace the newer one', async () => {
    const mock = createMockApi({ delay: 0 });
    let holdFirst = true;
    let firstJob: string | null = null;
    const api: Api = {
      ...mock,
      async render(input) {
        const job = await mock.render(input);
        if (firstJob === null) firstJob = job.id;
        return job;
      },
      async getJob(jobId): Promise<Job> {
        // The job of v1 stays queued until the test lets it go.
        if (jobId === firstJob && holdFirst) {
          return { id: jobId, project_id: 'prj_001', version: 1, quality: 'preview', status: 'queued', progress: 0, result_url: null, error: null };
        }
        return mock.getJob(jobId);
      },
    };
    const session = open(api);
    await session.pickSource(null);
    await session.createFirstEdit();
    await session.send(REQUEST);
    await until(() => previewReady(session.getState(), 2), 'preview v2');
    expect(session.getState().shown).toBe(2);
    expect(previewReady(session.getState(), 1)).toBe(false);

    holdFirst = false;
    await until(() => previewReady(session.getState(), 1), 'late preview v1');
    expect(session.getState().shown).toBe(2);
    expect(session.getState().versions[1].preview?.result_url).toBe('/api/media/preview_001');
    expect(session.getState().versions[2].preview?.result_url).toBe('/api/media/preview_002');
  });

  it('removes a zoom by hand as a new version, without a request', async () => {
    const session = open();
    await withFirstEdit(session);
    await session.removeZoom(1.2);
    const state = session.getState();
    expect(state.versions[2].origin).toBe('manual');
    expect(state.versions[2].edit.zooms).toEqual([]);
    expect(state.thread.some((item) => item.kind === 'user')).toBe(false);
  });
});

describe('Editing Room session, export wording', () => {
  it('names the export by the shape of the edit, not always as upright', async () => {
    const mock = createMockApi({ delay: 0 });
    const api: Api = {
      ...mock,
      async createEdit(input) {
        return { ...(await mock.createEdit(input)), aspect: '2.39:1' };
      },
    };
    const session = open(api);
    await withFirstEdit(session);
    await session.approveHead();
    await session.exportApproved();
    const lines = session.getState().thread.flatMap((item) => ('text' in item ? [item.text] : []));
    expect(lines.some((text) => text.includes('1080p · 2.39:1'))).toBe(true);
    expect(lines.some((text) => text.includes('1080×1920'))).toBe(false);
  });
});

describe('Editing Room session, what is said about the source clip', () => {
  const picked = () => new File(['clip'], 'valusis.mp4', { type: 'video/mp4' });
  const engine = (): Api => ({ ...createMockApi({ delay: 0 }), mode: 'engine' });

  it('keeps the figures of the upload with the engine, and of the example opened without a clip', () => {
    const figures = { assetId: exampleUpload.asset_id, durationS: exampleUpload.duration_s, hasWords: true };
    expect(sourceClip('engine', exampleUpload, true)).toEqual(figures);
    expect(sourceClip('examples', exampleUpload, false)).toEqual(figures);
    expect(sourceClip('engine', { ...exampleUpload, transcript: [] }, true).hasWords).toBe(false);
  });

  it('says nothing the example upload claims about a file picked in examples mode', () => {
    expect(sourceClip('examples', exampleUpload, true)).toEqual({
      assetId: exampleUpload.asset_id,
      durationS: null,
      hasWords: null,
    });
  });

  it('takes the length of a picked file from the file, and says nothing about speech', async () => {
    const session = open();
    await session.pickSource(picked());
    expect(session.getState().clip).toEqual({ assetId: exampleUpload.asset_id, durationS: null, hasWords: null });

    session.noteSourceLength(13.04);
    expect(session.getState().clip).toEqual({ assetId: exampleUpload.asset_id, durationS: 13.04, hasWords: null });

    // A length the browser could not read changes nothing.
    for (const unread of [Number.NaN, Number.POSITIVE_INFINITY, 0, -1]) session.noteSourceLength(unread);
    expect(session.getState().clip?.durationS).toBe(13.04);
  });

  it('does not tell its listeners again about the same length', async () => {
    const session = open();
    await session.pickSource(picked());
    let calls = 0;
    const stop = session.subscribe(() => {
      calls += 1;
    });
    session.noteSourceLength(6);
    session.noteSourceLength(6);
    stop();
    expect(calls).toBe(1);
  });

  it('leaves the example project without a clip as it is', async () => {
    const session = open();
    await session.pickSource(null);
    session.noteSourceLength(6);
    expect(session.getState().clip).toEqual({
      assetId: exampleUpload.asset_id,
      durationS: exampleUpload.duration_s,
      hasWords: true,
    });
  });

  it('forgets the figures of the earlier clip when the clip is swapped', async () => {
    const session = open();
    await withFirstEdit(session);
    expect(session.getState().clip?.hasWords).toBe(true);

    session.replaceClip(picked());
    expect(session.getState().clip).toEqual({ assetId: exampleUpload.asset_id, durationS: null, hasWords: null });
    session.noteSourceLength(6);
    expect(session.getState().clip?.durationS).toBe(6);

    session.replaceClip(new File(['other'], 'wick.mp4', { type: 'video/mp4' }));
    expect(session.getState().clip?.durationS).toBeNull();
    // The project and its version are still there.
    expect(session.getState().project?.head_version).toBe(1);
  });

  it('keeps the length the engine measured, whatever the browser reads', async () => {
    const session = open(engine());
    await session.pickSource(picked());
    session.noteSourceLength(6);
    expect(session.getState().clip).toEqual({
      assetId: exampleUpload.asset_id,
      durationS: exampleUpload.duration_s,
      hasWords: true,
    });
  });

  it('D32: names a move that came from outside, and keeps the place when the text is corrected', async () => {
    const session = open();
    await withFirstEdit(session);

    await session.simulateMove();
    await until(() => previewReady(session.getState(), 2), 'preview v2');
    const moved = session.getState();
    expect(moved.versions[2].origin).toBe('external');
    expect(moved.versions[2].summary.title).toBe('Text mutat sus');
    expect(moved.versions[2].summary.changes).toEqual([
      '~ Text „Ăsta” mutat sus',
      '= Tăieturi, sunet, text și zoomuri neschimbate',
    ]);

    await session.editCaption(0, 'Acesta');
    const corrected = session.getState().versions[3];
    expect(corrected.edit.captions[0]).toEqual({ ...exampleEditV1.captions[0], text: 'Acesta', position: 'top' });
    expect(corrected.summary.title).toBe('Subtitrări modificate');

    // The simulation moves a text once. A second try changes nothing and says why.
    await session.simulateMove();
    expect(session.getState().project?.versions).toEqual([1, 2, 3]);
    expect(session.getState().thread.at(-1)).toMatchObject({ kind: 'error', text: 'Textul „Acesta” este deja sus.' });
  });
});
