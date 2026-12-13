import { describe, expect, it, vi } from 'vitest';
import { exampleProjects, suggestedStage, type StudioStage } from '../../data/workspace';
import { selectClip } from './handoff';

async function setup() {
  const api = exampleProjects();
  const file = new File(['mock'], 'test.mp4');
  const first = await api.upload(await api.create(), file, 'reference');
  const second = await api.upload(first, file, 'reference');
  const project = await api.upload(second, file, 'variant');
  return { api, file, project, variant: project.assets[2] };
}

describe('One Brief and one chosen source', () => {
  it('resolves custom and numbered image names to the same asset after a rename', async () => {
    const api = exampleProjects();
    const image = new File(['mock'], 'portrait.png');
    let project = await api.upload(await api.create(), image, 'reference');
    project = await api.upload(project, image, 'reference');
    const [a, b] = project.assets;
    project = await api.nameImage(project, b.id, '@suzi');
    await expect(api.nameImage(project, a.id, 'SuZi')).rejects.toThrow();
    await expect(api.nameImage(project, a.id, 'Image99')).rejects.toThrow();
    project = await api.nameImage(project, b.id, 'Ștefi');
    const sent = await api.send(project, 'editing', 'Stil @suzi, @Image2, @ștefi. test@example.org', null, [b.id]);
    expect(sent.messages[0].asset_ids).toEqual([b.id]);
    expect(sent.messages[0].style_only_ids).toEqual([b.id]);
    api.reset();
  });
  it('keeps stable aliases even for identical names and preserves the order of mentions', async () => {
    const { api, project } = await setup();
    const sent = await api.send(project, 'studio', 'Stil @Video2, apoi @Video1 și @video2.');
    expect(sent.assets.map((a) => a.alias)).toEqual(['@Video1', '@Video2', '@Video3']);
    expect(sent.messages[0].asset_ids).toEqual([project.assets[1].id, project.assets[0].id]);
    expect(sent.primary_asset_id).toBeNull();
    api.reset();
  });

  it('transfers exactly one chosen clip, its refs and its original URL, without reimport', async () => {
    const { api, project, variant } = await setup();
    const select = vi.fn(api.select);
    const url = api.url(project, variant);
    const sent = await api.send(project, 'studio', 'O plimbare pe Lună.');
    const chosen = await selectClip(sent, variant, select);
    expect(chosen.project_id).toBe(project.project_id);
    expect(chosen.primary_asset_id).toBe(variant.id);
    expect(chosen.assets).toHaveLength(3);
    expect(chosen.messages).toEqual(sent.messages);
    expect(api.url(chosen, variant)).toBe(url);
    expect(await selectClip(chosen, chosen.assets[2], select)).toBe(chosen);
    expect(select).toHaveBeenCalledTimes(1);
    api.reset();
  });

  it('rejects a foreign asset or a reference without any write', async () => {
    const { api, project, variant } = await setup();
    const select = vi.fn(api.select);
    await expect(selectClip(project, { ...variant, id: 'foreign' }, select)).rejects.toThrow();
    await expect(selectClip(project, project.assets[0], select)).rejects.toThrow();
    expect(select).not.toHaveBeenCalled();
    api.reset();
  });

  it('never retries a failed write', async () => {
    const { api, project, variant } = await setup();
    const select = vi.fn().mockRejectedValue(new Error('Conflict'));
    await expect(selectClip(project, variant, select)).rejects.toThrow('Conflict');
    expect(select).toHaveBeenCalledTimes(1);
    api.reset();
  });

  it('keeps a second variant from replacing the chosen source', async () => {
    const { api, project, variant, file } = await setup();
    const withTwo = await api.upload(project, file, 'variant');
    const chosen = await selectClip(withTwo, variant, api.select);
    await expect(selectClip(chosen, chosen.assets[3], api.select)).rejects.toThrow();
    api.reset();
  });

  it('distinguishes image and audio references and never fabricates a generated answer', async () => {
    const { api, project } = await setup();
    const images = await api.upload(project, new File(['a'], 'A.PNG'), 'reference');
    const audio = await api.upload(images, new File(['b'], 'B.mp3'), 'reference');
    const sent = await api.send(audio, 'editing', 'Adaugă @Image1 pe ritmul @Audio1.');
    expect(sent.messages).toHaveLength(1);
    expect(sent.messages[0].role).toBe('user');
    expect(sent.messages[0].asset_ids).toEqual(audio.assets.slice(-2).map((a) => a.id));
    api.reset();
  });

  it('rejects unknown aliases', async () => {
    const { api, project } = await setup();
    await expect(api.send(project, 'studio', '@Video13')).rejects.toThrow();
    api.reset();
  });

  it('starts fresh without leaking the previous conversation or files', async () => {
    const { api, project, variant } = await setup();
    const next = await api.create();
    expect(next.project_id).not.toBe(project.project_id);
    expect(next.assets).toEqual([]);
    expect(api.url(project, variant)).toBe('');
  });
});

function stage(id: string, asset_ids: string[], approved_asset_id: string | null): StudioStage {
  return { id, title: id, asset_ids, approved_asset_id, feedback: null };
}

describe('Creator approvals before a Studio handoff', () => {
  it('allows unfinished suggestions but requires the chosen clip itself to be attached', async () => {
    const { api, project, variant } = await setup();
    const select = vi.fn(api.select);
    const video = stage('Video', [variant.id], variant.id);
    const stages = [stage('Personaj', [project.assets[0].id], null), video];
    await expect(selectClip({ ...project, stages: [{ ...video, asset_ids: [] }] }, variant, select)).rejects.toThrow();
    expect((await selectClip({ ...project, stages }, variant, select)).primary_asset_id).toBe(variant.id);
    expect(select).toHaveBeenCalledTimes(1);
    api.reset();
  });

  it('only transfers the approved variant, even with multiple video options and identical names', async () => {
    const { api, project, file, variant } = await setup();
    const more = await api.upload(project, file, 'variant');
    const chosen = more.assets[3];
    const ref = project.assets[0];
    const stages = [stage('Stil', [ref.id], ref.id), stage('Video', [variant.id, chosen.id], chosen.id)];
    const ready = { ...more, stages };
    const select = vi.fn(api.select);
    await expect(selectClip(ready, variant, select)).rejects.toThrow();
    await expect(selectClip(ready, ref, select)).rejects.toThrow();
    expect(select).not.toHaveBeenCalled();
    const result = await selectClip(ready, chosen, select);
    expect(result.primary_asset_id).toBe(chosen.id);
    expect(result.project_id).toBe(ready.project_id);
    expect(select).toHaveBeenCalledTimes(1);
    api.reset();
  });

  it('always reopens the existing source without a write, including legacy projects', async () => {
    const { api, project, variant } = await setup();
    const opened = await api.select(project, variant);
    const current = { ...opened, stages: [stage('Video', [variant.id], null)] };
    const select = vi.fn(api.select);
    expect(await selectClip(current, variant, select)).toBe(current);
    expect(select).not.toHaveBeenCalled();
    api.reset();
  });

  it('retains the direct path for text-only plans', async () => {
    const { api, project, variant } = await setup();
    const legacy = { ...project, steps: ['Personaj', 'Video'], stages: undefined };
    expect((await selectClip(legacy, variant, api.select)).primary_asset_id).toBe(variant.id);
    api.reset();
  });
});

describe('Example stage review', () => {
  it('switches an existing v1 image choice locally and keeps independent stages and files', async () => {
    const api = exampleProjects();
    const image = new File(['mock'], 'portrait.png');
    let ws = await api.create();
    for (let i = 0; i < 4; i++) ws = await api.upload(ws, image, 'reference');
    const [a, b, outfit, sheet] = ws.assets.map((asset) => asset.id);
    ws.stages = [
      { ...stage('face', [a, b], a), kind: 'portrait' },
      { ...stage('outfit', [outfit], outfit), kind: 'outfit' },
      { ...stage('sheet', [sheet], sheet), kind: 'character' },
    ];
    await expect(api.stage(ws, 'face', 'select_image', outfit)).rejects.toThrow();
    const next = await api.stage(ws, 'face', 'select_image', b);
    expect(next.stages?.map((s) => s.approved_asset_id)).toEqual([b, outfit, null]);
    expect(next.stages?.[2].needs_review).toBe(true);
    expect(next.stages?.[2].asset_ids).toEqual([sheet]);
    expect(next.revision).toBe(ws.revision + 1);
    expect(next.messages).toEqual(ws.messages);
    expect(next.assets).toEqual(ws.assets);
    expect(ws.stages[0].approved_asset_id).toBe(a);
    const cleared = await api.stage(next, 'face', 'clear_image', null);
    expect(cleared.stages?.[0].approved_asset_id).toBeNull();
    expect(cleared.stages?.[0].asset_ids).toEqual([a, b]);
    api.reset();
  });

  it('preserves options when an earlier decision is reopened, and locks after transfer', async () => {
    const { api, project, variant } = await setup();
    let ws = await api.startExample(project);
    const stages = ws.stages!;
    for (const [index, stage] of stages.entries()) {
      const file = project.assets[index];
      ws = await api.stage(ws, stage.id, 'propose', file.id);
      ws = await api.stage(ws, stage.id, 'approve', file.id);
    }
    const selected = await selectClip(ws, variant, api.select);
    await expect(api.stage(selected, stages[1].id, 'revise', null, 'Lumină')).rejects.toThrow();
    await expect(api.stage(ws, stages[1].id, 'revise', null, 'Ca în @Video9.')).rejects.toThrow();
    const changed = await api.stage(ws, stages[1].id, 'revise', null, 'Lumina din @Video2.');
    expect(changed.stages!.map((s) => s.approved_asset_id)).toEqual([project.assets[0].id, null, null]);
    expect(changed.stages![2].asset_ids).toEqual([variant.id]);
    expect(changed.messages[0].stage_id).toBe(stages[1].id);
    expect(changed.messages[0].asset_ids).toEqual([project.assets[1].id]);
    await expect(api.select(changed, variant)).rejects.toThrow();
    api.reset();
  });
});

it('targets a new Brief request at an open stage without approving it or replacing its candidates', async () => {
  const { api, project } = await setup();
  const ws = await api.startExample(project);
  const first = ws.stages![0];
  const next = await api.send(ws, 'studio', 'Ca în @Video1', null, [], first.id);
  expect(next.messages[0].stage_id).toBe(first.id);
  expect(next.messages[0].asset_ids).toEqual([project.assets[0].id]);
  expect(next.stages).toEqual(ws.stages);
  const later = await api.send(ws, 'studio', 'Altă variantă', null, [], ws.stages![1].id);
  expect(later.messages[0].stage_id).toBe(ws.stages![1].id);
  await expect(api.send(ws, 'studio', 'Altă variantă', null, [], 'foreign')).rejects.toThrow();
  await expect(api.send(ws, 'editing', 'Altă variantă', null, [], first.id)).rejects.toThrow();
  api.reset();
});

it('can skip every suggestion, resume one and approve a video first', async () => {
  const { api, project, variant } = await setup();
  let ws = await api.startExample(project);
  const original = ws.stages!;
  for (const step of original) ws = await api.stage(ws, step.id, 'skip', null);
  expect(suggestedStage(ws)).toBeUndefined();
  expect(ws.messages).toEqual(project.messages);
  expect((await selectClip(ws, variant, api.select)).primary_asset_id).toBe(variant.id);
  const video = original[2].id;
  ws = await api.stage(ws, video, 'resume', null);
  expect(suggestedStage(ws)?.id).toBe(video);
  ws = await api.stage(ws, video, 'propose', variant.id);
  ws = await api.stage(ws, video, 'approve', variant.id);
  expect((await selectClip(ws, variant, api.select)).primary_asset_id).toBe(variant.id);
  expect(original.some((s) => s.skipped)).toBe(false);
  api.reset();
});
