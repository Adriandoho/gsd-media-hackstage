import { useEffect, useSyncExternalStore } from 'react';
import { api } from '../../data';
import { exampleProjects, localProjects, mentionedIds, type Asset, type GenerationDecision, type HiggsfieldAction, type Room, type StageAction, type Workspace } from '../../data/workspace';
import type { EditingSession } from '../editing/session';
import { selectClip } from '../studio/handoff';
import { useCodex } from './useCodex';

const examples = exampleProjects();
const client = api.mode === 'engine' ? localProjects : examples;

// The same write lock and last complete snapshot survive a change of room.
interface State {
  data: Workspace | null;
  busy: boolean;
  creating?: boolean;
  error: string | null;
  offline: string | null;
  styleOnly: string[];
  stageTarget?: { id: string; title: string };
  reviewing?: { stageId: string; assetId: string };
}

let state: State = { data: null, styleOnly: [], busy: false, error: null, offline: null };
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
const snapshot = () => state;

function update(patch: Partial<State>) {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

function detail(error: unknown) {
  return error instanceof Error ? error.message : 'Proiectul nu este disponibil.';
}

function accept(session: EditingSession, data: Workspace) {
  const primary = data.assets.find((asset) => asset.id === data.primary_asset_id);
  const url = primary ? client.url(data, primary) || session.getState().source?.url || null : null;
  const same = state.data?.project_id === data.project_id;
  const latest = data.generations?.at(-1);
  const proposed = same && latest && latest.id !== state.data?.generations?.at(-1)?.id && !latest.group_id;
  update({ data, offline: null, styleOnly: same ? state.styleOnly : [], stageTarget: same ? state.stageTarget : undefined,
    reviewing: proposed ? { stageId: latest.stage_id, assetId: '' } : same ? state.reviewing : undefined });
  session.adoptWorkspace(data, url);
}

async function read(session: EditingSession, id: string) {
  if (state.busy || session.getState().busy) return;
  const { source, clip } = session.getState();
  if (api.mode === 'examples' && state.data?.project_id === id) return;
  try {
    const data = api.getWorkspace
      ? await api.getWorkspace(id)
      : await examples.create(id, source && clip ? {
          id: clip.assetId, name: source.name, alias: '@Video1', role: 'source', kind: 'video', duration_s: clip.durationS,
        } : undefined);
    // A slow poll may return after a newer write or an explicit switch of project.
    if (session.getState().project?.project_id !== id || state.busy) return;
    if (state.data?.project_id !== id || data.revision > state.data.revision) accept(session, data);
    else if (state.offline) update({ offline: null });
  } catch (error) {
    if (session.getState().project?.project_id === id && !state.busy) update({ offline: detail(error) });
  }
}

export function useWorkspace(id: string | null, session: EditingSession) {
  const codex = useCodex();
  const result = codex.run?.project === id ? codex.run : null;
  const view = useSyncExternalStore(subscribe, snapshot, snapshot);
  const data = view.data?.project_id === id ? view.data : null;
  const sessionBusy = !!session.getState().busy;
  const busy = view.busy || sessionBusy || (!!id && !data);
  useEffect(() => {
    if (id && result && ['done', 'conflict', 'uncertain'].includes(result.phase)) void read(session, id);
  }, [session, id, result?.id, result?.phase]);
  useEffect(() => {
    if (!id) return;
    if (state.data?.project_id !== id) update({ data: null, error: null, offline: null,
      styleOnly: [], stageTarget: undefined, reviewing: undefined });
    if (sessionBusy) return;
    void read(session, id);
    if (api.mode === 'examples') return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void read(session, id);
    }, 2000);
    return () => clearInterval(timer);
  }, [session, id, sessionBusy]);

  async function write(action: (current: Workspace) => Promise<Workspace>, fresh = false) {
    if (busy || state.busy || session.getState().busy || (session.getState().project?.project_id ?? null) !== id) return false;
    update({ busy: true, creating: fresh, error: null });
    let target = id;
    try {
      let current = data;
      if (!current || fresh) {
        current = await client.create();
        if ((session.getState().project?.project_id ?? null) !== id || session.getState().busy) return false;
        const draft = session.getState().draft;
        accept(session, current);
        target = current.project_id;
        if (!fresh && draft) session.setDraft(draft);
      }
      const result = await action(current);
      if (session.getState().project?.project_id !== target) return false;
      accept(session, result);
      return true;
    } catch (error) {
      update({ error: detail(error) });
      return false;
    } finally {
      update({ busy: false, creating: false });
      // Read after an uncertain failure. No automatic replay, even on a conflict.
      if (state.error && target && session.getState().project?.project_id === target) void read(session, target);
    }
  }

  return {
    data, busy, codex, error: view.error ?? view.offline,
    switching: !!view.creating || session.getState().busy === 'upload',
    examples: api.mode === 'examples',
    draft: session.getState().draft,
    stageTarget: view.stageTarget,
    reviewing: view.reviewing,
    review: (stageId: string, assetId: string) => update({ reviewing: { stageId, assetId } }),
    choosingBlocked: busy || (codex.active && codex.run?.project === id),
    async chooseImage(stageId: string, assetId: string | null) {
      if (codex.active && codex.run?.project === id) return false;
      const current = data?.stages?.find((s) => s.id === stageId);
      if (!current) return false;
      if (current.approved_asset_id !== assetId) {
        const action = assetId === null ? 'clear_image' : 'select_image';
        if (!await write((ws) => client.stage(ws, stageId, action, assetId))) return false;
      }
      update({ reviewing: { stageId, assetId: assetId ?? '' }, stageTarget: undefined });
      return true;
    },
    targetStage: (stageTarget?: State['stageTarget']) => update({ stageTarget }),
    setDraft: session.setDraft,
    url: (asset: Asset) => data ? client.url(data, asset) || session.getState().source?.url || '' : '',
    styleOnly: view.styleOnly,
    toggleStyle: (assetId: string) => update({ styleOnly: state.styleOnly.includes(assetId)
      ? state.styleOnly.filter((id) => id !== assetId) : [...state.styleOnly, assetId] }),
    async stage(stageId: string, action: StageAction, assetId: string | null, feedback?: string) {
      if (action === 'revise' && (codex.active || codex.busy)) return false;
      let saved: Workspace | undefined;
      const sent = await write(async (ws) => {
        saved = await client.stage(ws, stageId, action, assetId, feedback);
        return saved;
      });
      const message = saved?.messages.at(-1);
      if (sent && (action === 'skip' || action === 'resume')) update({ stageTarget: undefined });
      if (action === 'revise' && sent && saved && codex.ready && message?.stage_id === stageId &&
          message.role === 'user') await codex.turn(saved, message.id);
      return sent;
    },
    decide: (generationId: string, action: GenerationDecision) =>
      api.mode === 'engine' ? write((ws) => localProjects.decide(ws, generationId, action)) : Promise.resolve(false),
    nameImage: (assetId: string, name: string) => write((ws) => client.nameImage(ws, assetId, name)),
    higgsfield: (generationId: string, action: HiggsfieldAction) =>
      codex.desktop ? write((ws) => localProjects.higgsfield(ws, generationId, action)) : Promise.resolve(false),
    renderStudy: (generationId: string) =>
      codex.desktop ? write((ws) => localProjects.renderStudy(ws, generationId)) : Promise.resolve(false),
    startExample: () => api.mode === 'examples' ? write((ws) => examples.startExample(ws)) : Promise.resolve(false),
    create: () => write(async (ws) => ws, true),
    async manageProject(change: () => Promise<void>, close?: { id: string; forget: boolean }) {
      if (state.busy || session.getState().busy) return false;
      update({ busy: true });
      try {
        await change();
        if (close) {
          if (state.data?.project_id === close.id) update({ data: null, error: null, offline: null,
            styleOnly: [], stageTarget: undefined, reviewing: undefined });
          session.closeProject(close.id, close.forget);
        }
        return true;
      } finally {
        update({ busy: false });
      }
    },
    select: (asset: Asset) => write((ws) => selectClip(ws, asset, client.select)),
    upload: (files: File[], role: Asset['role']) => write(async (ws) => {
      // Only advance after each confirmed file. The next revision belongs to that response.
      for (const file of files) {
        if (session.getState().project?.project_id !== ws.project_id) break;
        try {
          ws = await client.upload(ws, file, role);
        } catch (error) {
          throw new Error(`${file.name} · ${detail(error)} Încărcarea s-a oprit aici.`);
        }
        if (session.getState().project?.project_id === ws.project_id) accept(session, ws);
      }
      return ws;
    }),
    async send(room: Room, options?: { analyzeImages?: boolean; variant?: { id: string; text: string } }) {
      const draft = options?.variant?.text ?? session.getState().draft;
      if (!draft.trim() || codex.active || codex.busy) return;
      const base = session.getState().project?.head_version ?? null;
      const target = room === 'studio' ? options?.variant?.id ?? view.stageTarget?.id : undefined;
      let saved: Workspace | undefined;
      const sent = await write(async (ws) => {
        const styleOnly = room === 'studio' ? [] : mentionedIds(ws.assets, draft).filter((asset) => state.styleOnly.includes(asset));
        saved = await client.send(ws, room, draft.trim(), base, styleOnly, target);
        return saved;
      });
      if (sent && options?.variant) update({ stageTarget: undefined });
      if (sent && !options?.variant && session.getState().draft === draft) {
        update({ stageTarget: undefined });
        session.setDraft('');
      }
      const message = saved?.messages.at(-1);
      if (sent && saved && codex.ready && message?.role === 'user') await codex.turn(saved, message.id, options?.analyzeImages);
    },
  };
}
