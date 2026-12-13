import { call, post } from './engineApi';

export type Room = 'studio' | 'editing';
export interface Asset {
  id: string;
  alias: string;
  handle?: string;
  previous_handles?: string[];
  ai_label?: boolean;
  generation_id?: string;
  name: string;
  kind: 'video' | 'image' | 'audio';
  role: 'source' | 'reference' | 'variant';
  duration_s: number | null;
}

export interface Message {
  id: string;
  room: Room;
  role: 'user' | 'assistant';
  text: string;
  asset_ids: string[];
  source_id: string | null;
  version: number | null;
  reply_to: string | null;
  provider?: 'codex';
  stage_id?: string;
  style_only_ids?: string[];
}

export type StageAction = 'propose' | 'approve' | 'revise' | 'select_image' | 'clear_image' | 'skip' | 'resume';

export interface StudioStage {
  id: string;
  kind?: Generation['kind'];
  title: string;
  asset_ids: string[];
  approved_asset_id: string | null;
  needs_review?: boolean;
  skipped?: boolean;
  feedback: string | null;
}

export type GenerationDecision = 'allow_inputs' | 'approve' | 'decline';
export interface Generation {
  id: string;
  stage_id: string;
  message_id: string;
  kind: 'portrait' | 'outfit' | 'character' | 'location' | 'object' | 'storyboard' | 'frame' | 'anchor' | 'previs' | 'video' | 'voice';
  status: 'permission' | 'pricing' | 'quoted' | 'approved' | 'claimed' | 'running' | 'completed' | 'failed' | 'declined' | 'superseded';
  model: string;
  prompt: string;
  references: { asset_id: string; role: string }[];
  connector?: 'higgsfield';
  price_changed?: boolean;
  failure?: 'quote' | 'skipped';
  batch_count?: number;
  suggested_count?: number;
  group_id?: string;
  position?: number;
  budget_credits?: number;
  estimated_credits?: number;
  confirmed_credits?: number;
  provider_job_id?: string;
  asset_id?: string;
  aspect?: string;
  resolution?: string;
  duration_s?: number;
  draft?: boolean;
  generate_audio?: boolean;
  voice_id?: string;
  scene?: { lens_mm: number; blocks: unknown[]; camera: unknown[] };
}

export interface Workspace {
  project_id: string;
  revision: number;
  primary_asset_id: string | null;
  assets: Asset[];
  messages: Message[];
  steps: string[];
  stages?: StudioStage[];
  generations?: Generation[];
}

export function allowsImageChoice(ws: Workspace, stage: StudioStage) {
  return !['previs', 'video', 'voice'].includes(stage.kind ?? '') &&
    (!stage.approved_asset_id || ws.assets.some((a) => a.id === stage.approved_asset_id && a.kind === 'image'));
}

export function needsClipApproval(ws: Workspace, id: string) {
  const variants = new Set(ws.assets.filter((a) => a.role === 'variant').map((a) => a.id));
  const reviews = (ws.stages ?? []).filter((s) => !s.skipped &&
    (s.asset_ids.includes(id) || (s.approved_asset_id && variants.has(s.approved_asset_id))));
  return reviews.length > 0 && !reviews.some((s) => s.approved_asset_id === id && s.asset_ids.includes(id));
}

/** Suggested focus only. A creator may use any stage, including one previously skipped. */
export function suggestedStage(ws: Workspace, preferred?: string) {
  const stages = ws.stages ?? [];
  const open = stages.filter((s) => !s.skipped && !s.approved_asset_id);
  const latest = ws.generations?.at(-1);
  return open.find((s) => s.id === preferred) ??
    open.find((s) => s.id === latest?.stage_id && !['superseded', 'declined', 'failed'].includes(latest.status)) ??
    open[0];
}

const base = (ws: Workspace) => `/api/projects/${encodeURIComponent(ws.project_id)}`;

export type HiggsfieldAction = { action: 'generate'; credits: number; count: number; voice_id?: string }
  | { action: 'submit'; credits: number };

export const assetNames = (a: Asset) => [a.alias, ...(a.handle ? [a.handle] : []), ...(a.previous_handles ?? [])];
export function mentionedIds(assets: Asset[], text: string) {
  const mentions = text.normalize().match(/(?<![\p{L}\p{N}_@])@[\p{L}\p{N}_]+/gu) ?? [];
  return [...new Set(mentions.map((token) => {
    const asset = assets.find((a) => assetNames(a).some((name) => name.toLowerCase() === token.toLowerCase()));
    if (!asset) throw new Error('Verifică numele materialelor menționate cu @.');
    return asset.id;
  }))];
}

export const localProjects = {
  nameImage: (ws: Workspace, id: string, handle: string) =>
    post<Workspace>(`${base(ws)}/assets/${encodeURIComponent(id)}/name`, { revision: ws.revision, handle }),
  estimate: (ws: Workspace, id: string, voice_id?: string) =>
    post<{ totals: number[] }>(`${base(ws)}/generations/${encodeURIComponent(id)}/higgsfield/estimate`,
      { revision: ws.revision, voice_id }),
  higgsfield: (ws: Workspace, id: string, { action, ...params }: HiggsfieldAction) =>
    post<Workspace>(`${base(ws)}/generations/${encodeURIComponent(id)}/higgsfield/${action}`, { revision: ws.revision, ...params }),
  create: () => call<Workspace>('/api/projects', { method: 'POST' }),
  upload(ws: Workspace, file: File, role: Asset['role']) {
    const form = new FormData();
    form.set('revision', String(ws.revision));
    form.set('role', role);
    form.set('file', file);
    return call<Workspace>(`${base(ws)}/assets`, { method: 'POST', body: form });
  },
  decide: (ws: Workspace, id: string, action: GenerationDecision) =>
    post<Workspace>(`${base(ws)}/generations/${encodeURIComponent(id)}`, { revision: ws.revision, action }),
  renderStudy: (ws: Workspace, id: string) =>
    post<Workspace>(`${base(ws)}/generations/${encodeURIComponent(id)}/render`, { revision: ws.revision }),
  stage: (ws: Workspace, stageId: string, action: StageAction, assetId: string | null, feedback?: string) =>
    post<Workspace>(`${base(ws)}/stages/${encodeURIComponent(stageId)}`, { revision: ws.revision, action, asset_id: assetId, feedback }),
  send: (ws: Workspace, room: Room, text: string, baseVersion: number | null, styleOnly: string[] = [], stageId?: string) =>
    post<Workspace>(`${base(ws)}/brief`, {
      revision: ws.revision, room, text, base_version: baseVersion, style_only_ids: styleOnly, stage_id: stageId,
    }),
  select: (ws: Workspace, asset: Asset) =>
    post<Workspace>(`${base(ws)}/select`, { revision: ws.revision, asset_id: asset.id }),
  url: (ws: Workspace, asset: Asset) => `${base(ws)}/assets/${encodeURIComponent(asset.id)}`,
};

// The examples build holds only the current tab's files. It never simulates an AI reply.
export function exampleProjects() {
  const urls = new Map<string, string>();
  function reset() {
    urls.forEach((url) => URL.revokeObjectURL(url));
    urls.clear();
  }

  return {
    reset,
    async nameImage(ws: Workspace, id: string, input: string): Promise<Workspace> {
      const handle = '@' + input.trim().replace(/^@/, '').normalize();
      const image = ws.assets.find((a) => a.id === id && a.kind === 'image');
      if (!image || !/^@\p{L}[\p{L}\p{N}_]{0,31}$/u.test(handle) || /^@(image|audio|video)\d+$/i.test(handle))
        throw new Error('Începe cu o literă și folosește până la 32 de litere, cifre sau _.');
      if (ws.assets.some((a) => a.id !== id && assetNames(a).some((name) => name.toLowerCase() === handle.toLowerCase())))
        throw new Error('Numele aparține altei imagini din proiect.');
      const previous = assetNames(image).slice(1).filter((name) => name.toLowerCase() !== handle.toLowerCase());
      return { ...ws, revision: ws.revision + 1,
        assets: ws.assets.map((a) => a.id === id ? { ...a, handle, previous_handles: previous } : a) };
    },
    async create(id: string = crypto.randomUUID(), source?: Asset): Promise<Workspace> {
      reset();
      return { project_id: id, revision: 0, primary_asset_id: source?.id ?? null,
        assets: source ? [source] : [], messages: [], steps: [] };
    },
    async startExample(ws: Workspace): Promise<Workspace> {
      if (ws.primary_asset_id || ws.stages?.length) throw new Error('Proiectul are deja un plan sau o sursă.');
      const steps = ['Personaj', 'Locație', 'Clip final'];
      return { ...ws, revision: ws.revision + 1, steps,
        stages: steps.map((title) => ({ id: crypto.randomUUID(), title, asset_ids: [], approved_asset_id: null, feedback: null })) };
    },
    async stage(ws: Workspace, stageId: string, action: StageAction, assetId: string | null, feedback?: string): Promise<Workspace> {
      const stages = structuredClone(ws.stages ?? []);
      const index = stages.findIndex((s) => s.id === stageId);
      const stage = stages[index];
      if (!stage) throw new Error('Etapa nu este disponibilă.');
      const next = { ...ws, stages, revision: ws.revision + 1 };
      if (action === 'skip' || action === 'resume') {
        if (ws.primary_asset_id || stage.approved_asset_id || assetId !== null || feedback != null ||
            !!stage.skipped !== (action === 'resume')) throw new Error('Verifică etapa aleasă.');
        if (action === 'skip') stage.skipped = true;
        else delete stage.skipped;
        return next;
      }
      if (action === 'select_image' || action === 'clear_image') {
        const previous = stage.approved_asset_id;
        if (!allowsImageChoice(ws, stage) || previous === assetId || feedback != null ||
            (action === 'clear_image') !== (assetId === null) ||
            (assetId !== null && (!stage.asset_ids.includes(assetId) || !ws.assets.some((a) => a.id === assetId && a.kind === 'image'))))
          throw new Error('Alege o imagine din această etapă.');
        stage.approved_asset_id = assetId;
        delete stage.skipped;
        stage.feedback = null;
        delete stage.needs_review;
        // Example plans have no provider jobs or reference graph.
        if (previous) for (const later of stages.slice(index + 1)) {
          if (!later.approved_asset_id || ['portrait', 'outfit', 'location', 'object', 'voice'].includes(later.kind ?? '')) continue;
          if (ws.primary_asset_id && !ws.assets.some((a) => a.id === later.approved_asset_id && a.kind === 'image')) continue;
          later.approved_asset_id = null;
          later.needs_review = true;
        }
        return next;
      }
      if (ws.primary_asset_id) throw new Error('Etapa nu este disponibilă.');
      if (action === 'revise') {
        if (!feedback?.trim()) throw new Error('Spune ce vrei să modifici.');
        delete stage.skipped;
        stage.feedback = feedback.trim();
        if (stage.approved_asset_id) for (const later of stages.slice(index + 1)) {
          if (!later.approved_asset_id || ['portrait', 'outfit', 'location', 'object', 'voice'].includes(later.kind ?? '')) continue;
          later.approved_asset_id = null;
          later.needs_review = true;
        }
        stage.approved_asset_id = null;
        const message: Message = { id: crypto.randomUUID(), stage_id: stageId, room: 'studio', role: 'user',
          text: stage.feedback, asset_ids: mentionedIds(ws.assets, stage.feedback), reply_to: null, version: null, source_id: null };
        next.messages = [...ws.messages, message];
      } else {
        if (!assetId || !ws.assets.some((a) => a.id === assetId)) throw new Error('Alege un material din proiect.');
        if (action === 'propose') {
          if (stage.asset_ids.includes(assetId)) throw new Error('Varianta a fost adăugată deja.');
          stage.asset_ids.push(assetId);
        } else {
          if (!stage.asset_ids.includes(assetId) || stage.approved_asset_id)
            throw new Error('Verifică varianta aleasă.');
          stage.approved_asset_id = assetId;
          delete stage.skipped;
          stage.feedback = null;
          delete stage.needs_review;
        }
      }
      return next;
    },
    async upload(ws: Workspace, file: File, role: Asset['role']): Promise<Workspace> {
      if (role === 'source' && ws.stages?.length) throw new Error('Alege varianta aprobată din AI Studio.');
      const kind = /\.mp4$/i.test(file.name) ? 'video' : /\.(wav|mp3)$/i.test(file.name) ? 'audio'
        : /\.(png|jpe?g|webp)$/i.test(file.name) ? 'image' : null;
      if (!kind || (kind !== 'video' && role !== 'reference') || !file.size || file.size > 256 * 1024 * 1024)
        throw new Error('Verifică formatul și dimensiunea fișierului.');
      if (role === 'source' && ws.primary_asset_id) throw new Error('Ai ales deja sursa proiectului.');
      const number = ws.assets.filter((a) => a.kind === kind).length + 1;
      const alias = `@${kind[0].toUpperCase()}${kind.slice(1)}${number}`;
      const asset: Asset = { id: crypto.randomUUID(), name: file.name, role, kind, alias, duration_s: null };
      urls.set(asset.id, URL.createObjectURL(file));
      return { ...ws, revision: ws.revision + 1, assets: [...ws.assets, asset],
        primary_asset_id: role === 'source' ? asset.id : ws.primary_asset_id };
    },
    async send(ws: Workspace, room: Room, text: string, baseVersion: number | null = null, styleOnly: string[] = [], stageId?: string): Promise<Workspace> {
      const ids = mentionedIds(ws.assets, text);
      if (stageId && (room !== 'studio' || ws.primary_asset_id || !ws.stages?.some((s) => s.id === stageId)))
        throw new Error('Verifică etapa aleasă înainte să trimiți mesajul.');
      if (styleOnly.some((id) => !ids.includes(id))) throw new Error('Menționează referința de stil în Brief.');
      const message: Message = { id: crypto.randomUUID(), room, role: 'user', text, asset_ids: ids,
        reply_to: null, version: baseVersion, source_id: ws.primary_asset_id, style_only_ids: styleOnly, stage_id: stageId };
      return { ...ws, revision: ws.revision + 1, messages: [...ws.messages, message] };
    },
    async select(ws: Workspace, asset: Asset): Promise<Workspace> {
      const variant = ws.assets.find((a) => a.id === asset.id && a.role === 'variant' && a.kind === 'video');
      if (needsClipApproval(ws, asset.id))
        throw new Error('Aprobă clipul ales pentru montaj.');
      if (!variant || ws.primary_asset_id) throw new Error('Alege o variantă video din proiect.');
      return { ...ws, revision: ws.revision + 1, primary_asset_id: variant.id,
        assets: ws.assets.map((a) => a.id === variant.id ? { ...a, role: 'source' } : a) };
    },
    url: (_ws: Workspace, asset: Asset) => urls.get(asset.id) ?? '',
  };
}
