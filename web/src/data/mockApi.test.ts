import { describe, expect, it } from 'vitest';
import { ApiError } from './api';
import {
  exampleConflict,
  exampleEditV1,
  exampleEditV2,
  exampleJobs,
  exampleProject,
  exampleRevise,
  exampleRevisePosition,
  exampleStyle,
  exampleUpload,
} from './examples';
import { createMockApi } from './mockApi';

async function failure(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (cause) {
    if (cause instanceof ApiError) return cause;
    throw cause;
  }
  throw new Error('expected the call to fail');
}

async function untilDone(api: ReturnType<typeof createMockApi>, jobId: string) {
  const seen = [];
  for (let i = 0; i < 5; i += 1) {
    const job = await api.getJob(jobId);
    seen.push(job);
    if (job.status === 'succeeded' || job.status === 'failed') break;
  }
  return seen;
}

describe('examples mode follows contract v1 and its fixtures', () => {
  it('walks the first path and ends on the fixture project', async () => {
    const api = createMockApi({ delay: 0 });
    expect(await api.listStyles()).toEqual([exampleStyle]);

    const upload = await api.upload(null);
    expect(upload).toEqual(exampleUpload);
    expect(await api.getProject(upload.project_id)).toEqual({
      project_id: 'prj_001',
      head_version: null,
      approved_version: null,
      versions: [],
    });

    const v1 = await api.createEdit({ project_id: upload.project_id, asset_id: upload.asset_id, style_id: exampleStyle.id });
    expect(v1).toEqual(exampleEditV1);

    const queued = await api.render({ project_id: 'prj_001', version: 1, quality: 'preview' });
    expect([queued, ...(await untilDone(api, queued.id))]).toEqual(exampleJobs.preview_v1);

    await api.approve({ project_id: 'prj_001', base_version: 1, approved: true, comment: '' });
    const v2 = await api.revise(exampleRevise);
    expect(v2).toEqual(exampleEditV2);
    expect(await api.getProject('prj_001')).toEqual(exampleProject);
    expect(await api.getEdit('prj_001', 1)).toEqual(exampleEditV1);

    const preview = await api.render({ project_id: 'prj_001', version: 2, quality: 'preview' });
    expect([preview, ...(await untilDone(api, preview.id))]).toEqual(exampleJobs.preview);

    await api.approve({ project_id: 'prj_001', base_version: 2, approved: true, comment: '' });
    const final = await api.render({ project_id: 'prj_001', version: 2, quality: 'final' });
    expect((await untilDone(api, final.id)).at(-1)).toEqual(exampleJobs.final);
  });

  it('answers a stale base with the fixture conflict and saves nothing', async () => {
    const api = createMockApi({ delay: 0 });
    const upload = await api.upload(null);
    await api.createEdit({ project_id: upload.project_id, asset_id: upload.asset_id, style_id: exampleStyle.id });
    await api.revise(exampleRevise);

    const error = await failure(api.revise(exampleRevise));
    expect(error.status).toBe(409);
    expect(error.body).toEqual(exampleConflict);
    expect((await api.getProject('prj_001')).versions).toEqual([1, 2]);

    const approval = await failure(api.approve({ project_id: 'prj_001', base_version: 1, approved: true, comment: '' }));
    expect(approval.body.code).toBe('VERSION_CONFLICT');
    expect((await api.getProject('prj_001')).approved_version).toBeNull();
  });

  it('exports the approved version only', async () => {
    const api = createMockApi({ delay: 0 });
    const upload = await api.upload(null);
    await api.createEdit({ project_id: upload.project_id, asset_id: upload.asset_id, style_id: exampleStyle.id });

    const unapproved = await failure(api.render({ project_id: 'prj_001', version: 1, quality: 'final' }));
    expect(unapproved.status).toBe(409);
    expect(unapproved.body.code).toBe('NOT_APPROVED');

    await api.approve({ project_id: 'prj_001', base_version: 1, approved: true, comment: '' });
    await api.revise(exampleRevise);
    const draft = await failure(api.render({ project_id: 'prj_001', version: 2, quality: 'final' }));
    expect(draft.body.code).toBe('NOT_APPROVED');
    expect((await api.render({ project_id: 'prj_001', version: 1, quality: 'final' })).version).toBe(1);
  });

  it('restores v1 as v3 and leaves the approval where it was', async () => {
    const api = createMockApi({ delay: 0 });
    const upload = await api.upload(null);
    await api.createEdit({ project_id: upload.project_id, asset_id: upload.asset_id, style_id: exampleStyle.id });
    await api.approve({ project_id: 'prj_001', base_version: 1, approved: true, comment: '' });
    await api.revise(exampleRevise);

    const v3 = await api.restore({ project_id: 'prj_001', base_version: 2, source_version: 1 });
    expect(v3).toEqual({ ...exampleEditV1, id: 'edit_003', version: 3 });
    expect(await api.getProject('prj_001')).toEqual({
      project_id: 'prj_001',
      head_version: 3,
      approved_version: 1,
      versions: [1, 2, 3],
    });
  });

  it('replaces a whole list on a manual change and refuses free-form requests', async () => {
    const api = createMockApi({ delay: 0 });
    const upload = await api.upload(null);
    await api.createEdit({ project_id: upload.project_id, asset_id: upload.asset_id, style_id: exampleStyle.id });

    const free = await failure(api.revise({ project_id: 'prj_001', base_version: 1, request: 'Fă hook-ul mai agresiv.' }));
    expect(free.status).toBe(503);
    expect(free.body.code).toBe('PROVIDER_UNAVAILABLE');
    expect((await api.getProject('prj_001')).versions).toEqual([1]);

    const manual = await api.revise({ project_id: 'prj_001', base_version: 1, changes: { zooms: [] } });
    expect(manual.zooms).toEqual([]);
    expect(manual.captions).toEqual(exampleEditV1.captions);
    expect(manual.version).toBe(2);
  });

  it('can fail one render with the fixture error', async () => {
    const api = createMockApi({ delay: 0 });
    const upload = await api.upload(null);
    await api.createEdit({ project_id: upload.project_id, asset_id: upload.asset_id, style_id: exampleStyle.id });
    api.simulate.failNextRender();
    const job = await api.render({ project_id: 'prj_001', version: 1, quality: 'preview' });
    const last = (await untilDone(api, job.id)).at(-1)!;
    expect(last.status).toBe('failed');
    expect(last.error).toEqual(exampleJobs.failed.error);
    expect(last.result_url).toBeNull();
  });

  it('can make the next change hit a conflict, once', async () => {
    const api = createMockApi({ delay: 0 });
    const upload = await api.upload(null);
    await api.createEdit({ project_id: upload.project_id, asset_id: upload.asset_id, style_id: exampleStyle.id });
    api.simulate.conflictNext();

    const error = await failure(api.revise({ project_id: 'prj_001', base_version: 1, changes: { zooms: [] } }));
    expect(error.status).toBe(409);
    expect(error.body).toEqual(exampleConflict);
    expect((await api.getProject('prj_001')).versions).toEqual([1, 2]);

    const next = await api.revise({ project_id: 'prj_001', base_version: 2, changes: { captions: [] } });
    expect(next.version).toBe(3);
  });

  it('D32: keeps the place of a caption through a manual revision and a restore, and adds none', async () => {
    const api = createMockApi({ delay: 0 });
    const upload = await api.upload(null);
    await api.createEdit({ project_id: upload.project_id, asset_id: upload.asset_id, style_id: exampleStyle.id });
    await api.revise({ project_id: 'prj_001', base_version: 1, changes: { zooms: [] } });

    const moved = await api.revise(exampleRevisePosition);
    expect(moved.version).toBe(3);
    expect(moved.captions).toEqual(exampleRevisePosition.changes.captions);
    expect(moved.captions.map((c) => 'position' in c)).toEqual([true, false, false]);
    expect({ ...moved, id: '', version: 0, captions: [] }).toEqual({ ...exampleEditV2, id: '', version: 0, captions: [] });

    const back = await api.restore({ project_id: 'prj_001', base_version: 3, source_version: 2 });
    expect(back.captions).toEqual(exampleEditV2.captions);
    const again = await api.restore({ project_id: 'prj_001', base_version: 4, source_version: 3 });
    expect(again.captions).toEqual(exampleRevisePosition.changes.captions);
  });

  it('D32: moves the first caption to the top from outside, once', async () => {
    const api = createMockApi({ delay: 0 });
    const upload = await api.upload(null);
    await api.createEdit({ project_id: upload.project_id, asset_id: upload.asset_id, style_id: exampleStyle.id });

    const moved = await api.simulate.externalMove();
    expect(moved.version).toBe(2);
    expect(moved.captions).toEqual(exampleRevisePosition.changes.captions);
    expect(moved.zooms).toEqual(exampleEditV1.zooms);

    const error = await failure(api.simulate.externalMove());
    expect(error.status).toBe(422);
    expect((await api.getProject('prj_001')).versions).toEqual([1, 2]);
  });
});
