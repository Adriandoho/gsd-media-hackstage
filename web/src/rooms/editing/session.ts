// State and actions of the Editing Room, kept outside React so the rules can
// be tested on their own and the open project survives a visit to another room.
//
// Rules that come from contract v1:
//   - a revision or an approval always names the head version it was based on;
//   - a job result is bound to the version it was started for;
//   - while a new version renders, the last good preview stays on screen;
//   - only the approved version can be exported;
//   - the project is re-read every 2 s, and a version that arrived from outside
//     (MCP) is loaded without touching the unsent chat text;
//   - a stale base (409) reloads the project and waits for an explicit reapply;
//   - a job without a result after 90 s is offered again, never restarted on its own.
//
// Engine mode also remembers the open project in the browser (remember.ts), so
// a reload reopens it from the engine instead of starting empty. A project the
// browser never uploaded, for example one imported through MCP, is opened by
// its ID from a link.

import { ApiError, type Api } from '../../data/api';
import type { Edit, Job, Project, Style } from '../../data/contract';
import type { Workspace } from '../../data/workspace';
import { describeChange, describeFirst, describeRestore, type VersionSummary } from '../../lib/describe';
import { exportSizeLabel } from '../../lib/frame';
import type { VersionStatus } from '../../components/VersionRow';
import type { ClipInfo, Memory, Remembered } from './remember';

/** Where a version came from, as far as this browser session knows (D26). */
export type Origin = 'style' | 'chat' | 'manual' | 'restore' | 'external';

/** What the creator was trying to do when a newer version got in the way. */
export type Intent =
  | { kind: 'request'; text: string }
  | { kind: 'removeZoom'; at: number }
  | { kind: 'editCaption'; start: number; text: string }
  | { kind: 'restore'; source: number }
  | { kind: 'approve'; version: number };

/** A 409 from the engine. Nothing is resent until the creator asks for it. */
export interface Conflict {
  message: string;
  currentVersion: number | null;
  intent: Intent;
}

export interface VersionEntry {
  edit: Edit;
  origin: Origin;
  summary: VersionSummary;
  /** The preview job started for this version, or null before it starts. */
  preview: Job | null;
  /** True when that job gave no result in time. The same job can be followed again. */
  stalled: boolean;
}

export type ThreadItem =
  | { id: number; kind: 'assistant' | 'user' | 'error'; text: string }
  /** The assistant's line about one version. Its text follows the state of that version's preview. */
  | { id: number; kind: 'reply'; version: number }
  | { id: number; kind: 'card'; version: number };

export interface SessionState {
  source: { name: string; url: string | null } | null;
  /** What is known about the source clip. The transcript is not kept. */
  clip: ClipInfo | null;
  styles: Style[];
  styleId: string | null;
  project: Project | null;
  versions: Record<number, VersionEntry>;
  /** Version in the player. Null before the first edit. */
  shown: number | null;
  /** Two versions side by side, or null for the single player. */
  compare: { left: number; right: number } | null;
  thread: ThreadItem[];
  /** Unsent chat text. Only the creator and a failed send may change it. */
  draft: string;
  busy: 'upload' | 'edit' | 'revise' | 'approve' | 'export' | null;
  exportJob: Job | null;
  exportStalled: boolean;
  conflict: Conflict | null;
  /** Examples mode: failures armed for the next call. */
  simulation: { failNextRender: boolean; conflictNext: boolean };
}

const initialState: SessionState = {
  source: null,
  clip: null,
  styles: [],
  styleId: null,
  project: null,
  versions: {},
  shown: null,
  compare: null,
  thread: [],
  draft: '',
  busy: null,
  exportJob: null,
  exportStalled: false,
  conflict: null,
  simulation: { failNextRender: false, conflictNext: false },
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function errorText(cause: unknown): string {
  if (cause instanceof ApiError) return cause.message;
  return 'A apărut o eroare neașteptată. Încearcă din nou.';
}

/** Status of one version for the version list, the tabs and the cards. */
/**
 * What the room may say about the source clip. The engine analyses the upload
 * and answers with the clip's length and its words. In examples mode nothing
 * analyses a picked file: the upload answers with the example's figures
 * whatever was picked. Those are not said about another clip, and the length
 * comes later from the file itself (`noteSourceLength`). The example opened
 * without a clip keeps its own figures.
 */
export function sourceClip(
  mode: Api['mode'],
  upload: { asset_id: string; duration_s: number; transcript: unknown[] },
  picked: boolean,
): ClipInfo {
  if (mode === 'examples' && picked) return { assetId: upload.asset_id, durationS: null, hasWords: null };
  return { assetId: upload.asset_id, durationS: upload.duration_s, hasWords: upload.transcript.length > 0 };
}

export function versionStatus(state: SessionState, version: number): VersionStatus {
  const entry = state.versions[version];
  const project = state.project;
  if (project?.approved_version === version) return 'approved';
  if (entry?.preview?.status === 'failed') return 'failed';
  if (entry && (!entry.preview || entry.preview.status === 'queued' || entry.preview.status === 'running')) {
    return 'rendering';
  }
  return project?.head_version === version ? 'draft' : 'previous';
}

export function previewReady(state: SessionState, version: number): boolean {
  return state.versions[version]?.preview?.status === 'succeeded';
}

/** The version whose final export finished in this session, or null. */
export function exportedVersion(state: SessionState): number | null {
  return state.exportJob?.status === 'succeeded' ? state.exportJob.version : null;
}

/** The assistant's line about one version. It changes when that version's preview is ready. */
export function replyText(state: SessionState, version: number): string {
  const entry = state.versions[version];
  if (!entry) return '';
  const status = entry.preview?.status;
  if (status === 'failed') return `v${version} e salvată, dar preview-ul ei nu s-a randat.`;
  if (status !== 'succeeded') {
    const onScreen = state.shown !== null && state.shown !== version && previewReady(state, state.shown);
    return onScreen
      ? `Lucrez la v${version}. Până e gata, pe ecran rămâne preview-ul v${state.shown}.`
      : `Lucrez la v${version}.`;
  }
  return entry.origin === 'external'
    ? `v${version} a fost salvată din afara site-ului. ${entry.summary.reply}`
    : entry.summary.reply;
}

/** One line on what was not applied because of a conflict. */
export function intentText(intent: Intent): string {
  switch (intent.kind) {
    case 'request':
      return `Cererea „${intent.text}” nu a fost aplicată.`;
    case 'removeZoom':
      return 'Scoaterea zoomului nu a fost aplicată.';
    case 'editCaption':
      return `Subtitrarea „${intent.text}” nu a fost salvată.`;
    case 'restore':
      return `Revenirea la v${intent.source} nu a fost aplicată.`;
    case 'approve':
      return `Aprobarea lui v${intent.version} nu a fost aplicată.`;
  }
}

export function createEditingSession(
  api: Api,
  options: { jobPollMs?: number; projectPollMs?: number; jobTimeoutMs?: number; memory?: Memory } = {},
) {
  // Examples mode has nothing to reopen: its project lives in memory only.
  const memory = api.mode === 'engine' ? (options.memory ?? null) : null;
  const jobPollMs = options.jobPollMs ?? 1000;
  const projectPollMs = options.projectPollMs ?? 2000;
  const jobTimeoutMs = options.jobTimeoutMs ?? 90_000;

  let state = initialState;
  // Only release URLs created here. The workspace owns any object URL it supplies.
  let ownedSourceUrl: string | null = null;
  let nextId = 1;
  let refreshing = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  /** For a restored version, the version it copies. Kept so a reopened project describes it the same way. */
  let restored: Record<number, number> = {};
  /** True while a project is being read from the engine. Nothing is written to the memory meanwhile. */
  let reopening = false;
  let reopenTried = false;
  /** The reopen or open-by-ID in flight, so that the next one waits for it. */
  let opening: Promise<void> = Promise.resolve();
  const listeners = new Set<() => void>();
  const drafts = new Map<string, string>();

  function set(patch: Partial<SessionState> | ((current: SessionState) => Partial<SessionState>)) {
    const next = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
    const previousId = state.project?.project_id;
    const nextId = next.project?.project_id;
    if (previousId && previousId !== nextId) {
      if (state.draft) drafts.set(previousId, state.draft);
      else drafts.delete(previousId);
    }
    if (nextId && nextId !== previousId && drafts.has(nextId)) next.draft = drafts.get(nextId)!;
    state = next;
    listeners.forEach((listener) => listener());
    persist();
  }

  /** Keeps what a reload needs to reopen this project. The memory writes only when the record changes. */
  function persist() {
    if (!memory || reopening || !state.project) return;
    const previews: Record<number, string> = {};
    const origins: Record<number, Origin> = {};
    for (const entry of Object.values(state.versions)) {
      if (entry.preview) previews[entry.edit.version] = entry.preview.id;
      origins[entry.edit.version] = entry.origin;
    }
    memory.save({
      projectId: state.project.project_id,
      name: state.source?.name ?? state.project.project_id,
      // A Brief or reference may precede the source. Never persist its text, media or object URL.
      clip: state.clip ?? { assetId: '', durationS: null, hasWords: null },
      styleId: state.styleId,
      previews,
      exportJob: state.exportJob?.id ?? null,
      origins,
      restored,
    });
  }

  function say(kind: 'assistant' | 'user' | 'error', text: string) {
    set((s) => ({ thread: [...s.thread, { id: nextId++, kind, text }] }));
  }

  function addVersionToThread(version: number) {
    set((s) => ({
      thread: [
        ...s.thread,
        { id: nextId++, kind: 'reply', version },
        { id: nextId++, kind: 'card', version },
      ],
    }));
  }

  function putVersion(edit: Edit, origin: Origin, restoredFrom?: number) {
    const previous = state.versions[edit.version - 1]?.edit;
    const styleName = state.styles.find((style) => style.id === edit.style)?.name ?? edit.style;
    const summary = !previous
      ? describeFirst(edit, styleName)
      : restoredFrom !== undefined
        ? describeRestore(previous, edit, restoredFrom)
        : describeChange(previous, edit);
    set((s) => ({
      versions: { ...s.versions, [edit.version]: { edit, origin, summary, preview: null, stalled: false } },
    }));
  }

  function setPreview(version: number, job: Job) {
    // A job belongs to the version it was started for. A late job for another
    // version can never replace this one.
    if (job.version !== version) return;
    set((s) => {
      const entry = s.versions[version];
      if (!entry || entry.edit.project_id !== job.project_id) return {};
      return { versions: { ...s.versions, [version]: { ...entry, preview: job } } };
    });
  }

  function setStalled(version: number, stalled: boolean) {
    set((s) => {
      const entry = s.versions[version];
      return entry ? { versions: { ...s.versions, [version]: { ...entry, stalled } } } : {};
    });
  }

  /** Follows one job until it ends or the wait runs out. An unfinished job is returned as it is. */
  async function follow(job: Job, onUpdate: (job: Job) => void): Promise<Job> {
    const started = Date.now();
    let current = job;
    while (current.status !== 'succeeded' && current.status !== 'failed') {
      if (Date.now() - started > jobTimeoutMs) break;
      await sleep(jobPollMs);
      try {
        current = await api.getJob(current.id);
      } catch {
        continue;
      }
      onUpdate(current);
    }
    return current;
  }

  async function watchPreview(version: number, started: Job) {
    setStalled(version, false);
    const job = await follow(started, (update) => setPreview(version, update));
    if (state.project?.project_id !== started.project_id) return;
    if (job.status === 'succeeded') {
      // Show the newest version once it is ready. An older job that finishes late changes nothing on screen.
      if (state.project.head_version === version) set({ shown: version, compare: null });
    } else if (job.status === 'failed') {
      const last = state.shown !== null && state.shown !== version ? ` Pe ecran rămâne v${state.shown}.` : '';
      say('error', `Randarea v${version} a eșuat. ${job.error?.message ?? ''}${last}`.trim());
    } else {
      // No result in time. The same job is offered again. No other job starts on its own.
      setStalled(version, true);
    }
  }

  function disarmFailedRender() {
    if (state.simulation.failNextRender) set((s) => ({ simulation: { ...s.simulation, failNextRender: false } }));
  }

  async function trackPreview(version: number) {
    const project = state.project;
    if (!project) return;
    let job: Job;
    try {
      job = await api.render({ project_id: project.project_id, version, quality: 'preview' });
    } catch (cause) {
      if (state.project?.project_id === project.project_id) say('error', `Preview-ul pentru v${version} nu a pornit. ${errorText(cause)}`);
      return;
    } finally {
      disarmFailedRender();
    }
    if (state.project?.project_id !== project.project_id) return;
    setPreview(version, job);
    await watchPreview(version, job);
  }

  async function watchExport(started: Job) {
    set({ exportStalled: false });
    const job = await follow(started, (update) => {
      if (state.exportJob?.id === update.id) set({ exportJob: update });
    });
    if (state.exportJob?.id !== job.id) return;
    if (job.status === 'succeeded') {
      const size = exportSizeLabel(state.versions[job.version]?.edit.aspect);
      say(
        'assistant',
        api.mode === 'examples'
          ? `Exportul v${job.version} este simulat: ${size}, cu eticheta AI. Fișierul real vine din motor.`
          : `Exportul v${job.version} e gata: ${size}, cu eticheta AI.`,
      );
    } else if (job.status === 'failed') {
      say('error', `Exportul v${job.version} a eșuat. ${job.error?.message ?? ''}`.trim());
    } else {
      set({ exportStalled: true });
    }
  }

  async function adopt(edit: Edit, origin: Origin, restoredFrom?: number) {
    if (state.project?.project_id !== edit.project_id || state.versions[edit.version]) return;
    const first = Object.keys(state.versions).length === 0;
    if (restoredFrom !== undefined) restored = { ...restored, [edit.version]: restoredFrom };
    putVersion(edit, origin, restoredFrom);
    if (first) set({ shown: edit.version });
    // The saved edit already says that this version exists. The project read below confirms the rest.
    set((s) =>
      s.project && !s.project.versions.includes(edit.version)
        ? {
            project: {
              ...s.project,
              head_version: Math.max(s.project.head_version ?? 0, edit.version),
              versions: [...s.project.versions, edit.version],
            },
          }
        : {},
    );
    addVersionToThread(edit.version);
    try {
      const project = await api.getProject(edit.project_id);
      if (state.project?.project_id === edit.project_id) set({ project });
    } catch {
      // The next poll brings the project up to date.
    }
    if (state.project?.project_id === edit.project_id) void trackPreview(edit.version);
  }

  async function refresh() {
    const project = state.project;
    if (!project || state.busy || refreshing) return;
    refreshing = true;
    try {
      const fresh = await api.getProject(project.project_id);
      // Something of ours started meanwhile, or another project was opened: let that finish first.
      if (state.busy || state.project?.project_id !== fresh.project_id) return;
      const known = state.project.head_version ?? 0;
      const head = fresh.head_version ?? 0;
      if (head > known) {
        for (let version = known + 1; version <= head; version += 1) {
          if (state.project?.project_id !== fresh.project_id) return;
          if (state.versions[version]) continue;
          await adopt(await api.getEdit(fresh.project_id, version), 'external');
        }
      } else if (fresh.approved_version !== state.project.approved_version) {
        set({ project: fresh });
      }
    } catch {
      // A failed poll is silent. The last known state stays usable.
    } finally {
      refreshing = false;
    }
  }

  function releaseSourceUrl() {
    if (ownedSourceUrl) URL.revokeObjectURL(ownedSourceUrl);
    ownedSourceUrl = null;
  }

  /** Only the designated video can be the source. References never become a clip by position. */
  function workspaceSource(ws: Workspace, url: string | null, previous: ClipInfo | null) {
    const asset = ws.assets.find((item) =>
      item.id === ws.primary_asset_id && item.kind === 'video' && item.role !== 'reference',
    );
    if (!asset) return { source: null, clip: null };
    const known = previous?.assetId === asset.id ? previous : null;
    return {
      source: {
        name: asset.name,
        url: url ?? (api.mode === 'engine' ? `/api/media/${encodeURIComponent(asset.id)}` : null),
      },
      clip: {
        assetId: asset.id,
        durationS: asset.duration_s ?? known?.durationS ?? null,
        hasWords: known?.hasWords ?? null,
      },
    };
  }

  /** A Brief, a reference or a source can start a project. None of these creates an edit. */
  function adoptWorkspace(ws: Workspace, url: string | null) {
    const same = state.project?.project_id === ws.project_id;
    if (!same && state.busy) return;
    const { source, clip } = workspaceSource(ws, url, same ? state.clip : null);
    if (same) {
      // A legacy edit can still have a source that predates workspace metadata.
      if (!clip && state.project?.head_version != null) return;
      if (
        state.source?.name === source?.name && state.source?.url === source?.url &&
        state.clip?.assetId === clip?.assetId && state.clip?.durationS === clip?.durationS
      ) return;
      if (source?.url !== ownedSourceUrl) releaseSourceUrl();
      set({ source, clip });
      return;
    }
    releaseSourceUrl();
    restored = {};
    set({
      ...initialState,
      styles: state.styles,
      project: { project_id: ws.project_id, head_version: null, approved_version: null, versions: [] },
      source,
      clip,
    });
  }

  /** One remembered job, read again. Null when it is gone or belongs to something else. */
  async function savedJob(id: string | null | undefined, projectId: string, version: number, quality: Job['quality']) {
    if (!id) return null;
    try {
      const job = await api.getJob(id);
      return job.project_id === projectId && job.version === version && job.quality === quality ? job : null;
    } catch {
      return null;
    }
  }

  /** Starts the missing previews one after another. The engine renders one at a time and its queue is short. */
  async function renderInTurn(projectId: string, versions: number[]) {
    for (const version of versions) {
      if (state.project?.project_id !== projectId) return;
      await trackPreview(version);
    }
  }

  /**
   * Reads one project from the engine and puts it on screen: its versions,
   * the approval and the jobs this browser has on record. A job that already
   * ended is not started a second time. A version with no job on record gets
   * a new preview, the newest first. Nothing on screen changes until the
   * project and all its versions were read, so a failure leaves the room as
   * it was. A workspace can also be opened with a Brief alone.
   */
  async function load(projectId: string, saved: Remembered | null, line: string): Promise<boolean> {
    const project = await api.getProject(projectId);
    const styles = state.styles.length > 0 ? state.styles : await api.listStyles().catch((): Style[] => []);
    const edits: Edit[] = [];
    for (const version of [...project.versions].sort((a, b) => a - b)) {
      edits.push(await api.getEdit(project.project_id, version));
    }
    // A project may start with a Brief or references. Older adapters expose only the
    // upload record and the first segment of the initial edit.
    const remembered = saved?.clip.assetId ? saved.clip : null;
    const workspace = edits.length === 0 ? await api.getWorkspace?.(projectId) : undefined;
    const current = edits.find((edit) => edit.version === project.head_version);
    const found = edits[0]?.segments[0]?.src ?? current?.segments[0]?.src;
    const legacy = remembered ?? (found ? { assetId: found, durationS: null, hasWords: null } : null);
    if (!workspace && !legacy) return false;
    const { source, clip } = workspace
      ? workspaceSource(workspace, null, remembered)
      : {
          source: legacy ? { name: saved?.name ?? project.project_id, url: `/api/media/${encodeURIComponent(legacy.assetId)}` } : null,
          clip: legacy,
        };
    releaseSourceUrl();
    restored = saved?.restored ?? {};
    set({
      source,
      clip,
      styles,
      styleId: edits[0]?.style ?? saved?.styleId ?? (workspace ? null : styles[0]?.id ?? null),
      project,
      draft: state.project?.project_id === projectId ? state.draft : '',
      versions: {},
      shown: null,
      compare: null,
      thread: [],
      exportJob: null,
      exportStalled: false,
      conflict: null,
    });
    for (const edit of edits) {
      putVersion(edit, saved?.origins[edit.version] ?? 'external', saved?.restored[edit.version]);
      addVersionToThread(edit.version);
    }
    const unknown: number[] = [];
    for (const edit of edits) {
      const job = await savedJob(saved?.previews[edit.version], project.project_id, edit.version, 'preview');
      if (!job) {
        unknown.push(edit.version);
        continue;
      }
      // A failed job stays failed: starting it again is the creator's choice.
      setPreview(edit.version, job);
      if (job.status === 'queued' || job.status === 'running') void watchPreview(edit.version, job);
    }
    const ready = edits.map((edit) => edit.version).filter((version) => previewReady(state, version));
    if (ready.length > 0) set({ shown: Math.max(...ready) });
    if (project.approved_version !== null) {
      const job = await savedJob(saved?.exportJob, project.project_id, project.approved_version, 'final');
      if (job && job.status !== 'failed') {
        set({ exportJob: job });
        if (job.status !== 'succeeded') void watchExport(job);
      }
    }
    if (edits.length > 0) say('assistant', line);
    void renderInTurn(project.project_id, unknown.sort((a, b) => b - a));
    return true;
  }

  const REOPENED = 'Am redeschis proiectul după reîncărcarea paginii.';

  /**
   * Reopens the project this browser had open before a reload. A project
   * the engine no longer has is forgotten.
   */
  async function reopen() {
    const saved = memory?.load() ?? null;
    if (!memory || !saved || state.project || state.busy) return;
    reopening = true;
    set({ busy: 'upload' });
    try {
      await load(saved.projectId, saved, REOPENED);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 404) {
        memory.clear();
        memory.forget?.(saved.projectId);
      }
      else say('error', 'Nu am putut redeschide proiectul de dinainte. Reîncarcă pagina când motorul răspunde.');
    } finally {
      reopening = false;
      set({ busy: null });
    }
  }

  /**
   * Opens a project this browser did not upload, for example one imported
   * through MCP. If the browser does have a record of it, that record is used
   * and no preview is rendered twice.
   */
  async function openById(projectId: string) {
    if (state.busy) return;
    reopening = true;
    set({ busy: 'upload' });
    try {
      const remembered = memory?.load() ?? null;
      const saved = remembered?.projectId === projectId ? remembered : memory?.forProject?.(projectId) ?? null;
      const opened = await load(
        projectId,
        saved,
        saved ? REOPENED : 'Am deschis proiectul din motor, după ID. Preview-urile se randează din nou, pe rând.',
      );
      if (!opened) say('error', 'Proiectul nu are încă un montaj, deci site-ul nu îi găsește sursa.');
    } catch (cause) {
      say(
        'error',
        cause instanceof ApiError && cause.status === 404
          ? `Proiectul „${projectId}” nu există în motorul de pe acest calculator.`
          : `Nu am putut deschide proiectul. ${errorText(cause)}`,
      );
    } finally {
      reopening = false;
      set({ busy: null });
    }
  }

  function headEdit(): Edit | null {
    const head = state.project?.head_version ?? null;
    return head === null ? null : (state.versions[head]?.edit ?? null);
  }

  /**
   * Runs one change of the project. A stale base (409) is kept as a conflict
   * with what the creator intended, the project is read again, and nothing is
   * resent. Any other error goes into the thread.
   */
  async function mutate(busy: 'revise' | 'approve', intent: Intent, run: () => Promise<void>): Promise<boolean> {
    if (state.busy) return false;
    set({ busy, conflict: null });
    let conflicted = false;
    try {
      await run();
      return true;
    } catch (cause) {
      if (cause instanceof ApiError && cause.body.code === 'VERSION_CONFLICT') {
        conflicted = true;
        set({ conflict: { message: cause.message, currentVersion: cause.body.current_version ?? null, intent } });
      } else {
        say('error', errorText(cause));
      }
      return false;
    } finally {
      set((s) => ({ busy: null, simulation: { ...s.simulation, conflictNext: false } }));
      if (conflicted) await refresh();
    }
  }

  /**
   * Sends the chat request as a revision of the current head. A reapplied
   * request is already in the thread, so it is not shown a second time.
   */
  async function send(text: string, reapplied = false) {
    const project = state.project;
    const request = text.trim();
    if (!project || project.head_version === null || state.busy || !request) return;
    const base = project.head_version;
    // Text the creator typed meanwhile is theirs and stays in the input.
    const typed = state.draft.trim();
    const kept = typed === request ? '' : state.draft;
    set({ draft: kept });
    if (!reapplied) say('user', request);
    const done = await mutate('revise', { kind: 'request', text: request }, async () => {
      await adopt(await api.revise({ project_id: project.project_id, base_version: base, request }), 'chat');
    });
    // Nothing is resent on its own. The text goes back into the input.
    if (!done && !kept.trim()) set({ draft: request });
  }

  /** Manual change, no model: removes one zoom from the head version. */
  async function removeZoom(at: number) {
    const project = state.project;
    const head = headEdit();
    if (!project || !head) return;
    await mutate('revise', { kind: 'removeZoom', at }, async () => {
      const edit = await api.revise({
        project_id: project.project_id,
        base_version: head.version,
        changes: { zooms: head.zooms.filter((zoom) => zoom.at !== at) },
      });
      await adopt(edit, 'manual');
    });
  }

  /** Manual change, no model: new text for the caption that starts at `start`. */
  /**
   * `startedOn` is the version the creator was looking at when they began to
   * type. If a newer version arrived meanwhile, nothing is sent: the text was
   * written against an edit that is no longer the newest, so it waits for an
   * explicit reapply, exactly as after a 409.
   */
  async function editCaption(start: number, text: string, startedOn?: number) {
    const project = state.project;
    const head = headEdit();
    const next = text.trim();
    if (project && head && next && startedOn !== undefined && startedOn !== head.version) {
      if (state.busy) return;
      set({
        conflict: {
          message: `Între timp a apărut v${head.version}. Corecția a fost începută pe v${startedOn}. Verifică v${head.version} înainte să o aplici.`,
          currentVersion: head.version,
          intent: { kind: 'editCaption', start, text: next },
        },
      });
      return;
    }
    const current = head?.captions.find((caption) => caption.start === start);
    if (!project || !head || !current || !next || next === current.text) return;
    await mutate('revise', { kind: 'editCaption', start, text: next }, async () => {
      const edit = await api.revise({
        project_id: project.project_id,
        base_version: head.version,
        changes: { captions: head.captions.map((caption) => (caption.start === start ? { ...caption, text: next } : caption)) },
      });
      await adopt(edit, 'manual');
    });
  }

  /** Copies an older version into a new one. History stays and the approval does not move. */
  async function restore(source: number) {
    const project = state.project;
    const head = headEdit();
    if (!project || !head || source === head.version || !state.versions[source]) return;
    await mutate('revise', { kind: 'restore', source }, async () => {
      const edit = await api.restore({ project_id: project.project_id, base_version: head.version, source_version: source });
      await adopt(edit, 'restore', source);
    });
  }

  /** Approves the head version. The contract approves the current version only. */
  async function approveHead() {
    const project = state.project;
    if (!project || project.head_version === null) return;
    const head = project.head_version;
    await mutate('approve', { kind: 'approve', version: head }, async () => {
      const fresh = await api.approve({ project_id: project.project_id, base_version: head, approved: true, comment: '' });
      set({ project: fresh, exportJob: null, exportStalled: false });
      const older = fresh.versions.filter((version) => version !== head);
      if (older.length === 1) {
        say('assistant', `v${head} e aprobată. v${older[0]} rămâne în istoric și poți reveni oricând la ea.`);
      } else if (older.length > 1) {
        say('assistant', `v${head} e aprobată. Versiunile anterioare rămân în istoric și poți reveni oricând la ele.`);
      }
    });
  }

  return {
    mode: api.mode,
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    /** Starts re-reading the project every 2 s while the tab is visible. The first call also reopens a remembered project. */
    start() {
      if (memory && !reopenTried) {
        reopenTried = true;
        opening = reopen();
      }
      if (state.styles.length === 0) {
        void api
          .listStyles()
          .then((styles) => set((s) => ({ styles, styleId: s.styleId ?? styles[0]?.id ?? null })))
          .catch(() => undefined);
      }
      if (timer === null) {
        timer = setInterval(() => {
          if (typeof document === 'undefined' || document.visibilityState === 'visible') void refresh();
        }, projectPollMs);
      }
    },
    stop() {
      if (timer !== null) clearInterval(timer);
      timer = null;
    },
    refresh,
    adoptWorkspace,
    closeProject(projectId: string, forget: boolean) {
      if (state.project?.project_id === projectId) {
        memory?.clear();
        releaseSourceUrl();
        restored = {};
        set({ ...initialState, styles: state.styles });
      }
      if (forget) {
        drafts.delete(projectId);
        memory?.forget?.(projectId);
      }
    },

    /**
     * Opens a project by its ID, as a link of the form #/editing?project=<id>
     * asks. Engine mode only. A reopen that is still running finishes first.
     */
    async openProject(projectId: string) {
      if (api.mode !== 'engine') return;
      await opening;
      if (state.project?.project_id === projectId || state.busy) return;
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(projectId)) {
        say('error', 'ID-ul de proiect din link nu e valid.');
        return;
      }
      opening = openById(projectId);
      await opening;
    },

    setDraft(draft: string) {
      set({ draft });
    },
    selectStyle(styleId: string) {
      if (Object.keys(state.versions).length === 0) set({ styleId });
    },

    /** Uploads the main clip and opens a new project. `null` runs without a clip (examples only). */
    async pickSource(file: File | null) {
      if (state.busy) return;
      set({ busy: 'upload' });
      try {
        const upload = await api.upload(file);
        const styles = state.styles.length > 0 ? state.styles : await api.listStyles();
        const project = await api.getProject(upload.project_id);
        releaseSourceUrl();
        restored = {};
        ownedSourceUrl = file ? URL.createObjectURL(file) : null;
        set({
          source: { name: file?.name ?? 'Fără clip', url: ownedSourceUrl },
          // The transcript is not kept. The room only says whether words were found.
          clip: sourceClip(api.mode, upload, file !== null),
          styles,
          // A style picked for the earlier clip may not fit this one (415). A new clip starts from the first style.
          styleId: state.clip ? (styles[0]?.id ?? null) : (state.styleId ?? styles[0]?.id ?? null),
          project,
          draft: '',
          versions: {},
          shown: null,
          compare: null,
          thread: [],
          exportJob: null,
          exportStalled: false,
          conflict: null,
          simulation: { failNextRender: false, conflictNext: false },
        });
      } catch (cause) {
        say('error', errorText(cause));
      } finally {
        set({ busy: null });
      }
    },

    /** Examples mode: swaps the clip the simulation plays. The project and its versions stay. */
    replaceClip(file: File) {
      releaseSourceUrl();
      ownedSourceUrl = URL.createObjectURL(file);
      set({
        source: { name: file.name, url: ownedSourceUrl },
        // What was said about the earlier clip, or about the example, is not true of this one.
        clip: state.clip ? { ...state.clip, durationS: null, hasWords: null } : null,
      });
    },

    /**
     * Examples mode: the length of the picked clip, as the browser read it from
     * the file. With the engine the length comes from the upload and stays.
     */
    noteSourceLength(seconds: number) {
      const { clip, source } = state;
      if (api.mode !== 'examples' || !clip || !source?.url) return;
      if (!Number.isFinite(seconds) || seconds <= 0 || clip.durationS === seconds) return;
      set({ clip: { ...clip, durationS: seconds } });
    },

    async createFirstEdit() {
      const { clip, styleId, project } = state;
      if (!clip || !styleId || !project || state.busy) return;
      set({ busy: 'edit' });
      try {
        const edit = await api.createEdit({ project_id: project.project_id, asset_id: clip.assetId, style_id: styleId });
        await adopt(edit, 'style');
      } catch (cause) {
        // For example 415: the source does not fit the style. The source stays and no version is created.
        say('error', errorText(cause));
      } finally {
        set({ busy: null });
      }
    },

    send: (text: string) => send(text),
    removeZoom,
    editCaption,
    restore,
    approveHead,

    /**
     * Applies again, on the version that is now the newest, what a conflict
     * stopped. Only on request. A manual change is worked out again from the
     * new version, so it cannot undo what that version brought.
     */
    async reapply() {
      const conflict = state.conflict;
      const head = headEdit();
      if (!conflict || !head || state.busy) return;
      const { intent } = conflict;
      if (intent.kind === 'request') return send(intent.text, true);
      if (intent.kind === 'restore') return restore(intent.source);
      if (intent.kind === 'removeZoom') {
        if (head.zooms.some((zoom) => zoom.at === intent.at)) return removeZoom(intent.at);
        set({ conflict: null });
        say('assistant', `v${head.version} nu mai are acel zoom. Nu a mai rămas nimic de aplicat.`);
        return;
      }
      if (intent.kind === 'editCaption') {
        const caption = head.captions.find((item) => item.start === intent.start);
        if (caption && caption.text !== intent.text) return editCaption(intent.start, intent.text);
        set({ conflict: null });
        say(
          'assistant',
          caption
            ? `v${head.version} are deja acest text în subtitrare.`
            : `v${head.version} nu mai are acea subtitrare. Nu a mai rămas nimic de aplicat.`,
        );
        return;
      }
      // An approval is never moved to a version the creator has not looked at.
      set({ conflict: null });
    },
    dismissConflict() {
      set({ conflict: null });
    },

    /** Starts the final render of the approved version. */
    async exportApproved() {
      const project = state.project;
      const approved = project?.approved_version ?? null;
      if (!project || approved === null || state.busy) return;
      set({ busy: 'export' });
      let job: Job;
      try {
        job = await api.render({ project_id: project.project_id, version: approved, quality: 'final' });
      } catch (cause) {
        say('error', errorText(cause));
        set({ busy: null });
        return;
      } finally {
        disarmFailedRender();
      }
      set({ exportJob: job, busy: null });
      await watchExport(job);
    },
    /** Follows the same export job again after a wait without a result. */
    resumeExport() {
      if (state.exportStalled && state.exportJob) void watchExport(state.exportJob);
    },

    /** Starts the preview of one version again, after a failed job. Explicit, never automatic. */
    retryPreview(version: number) {
      if (state.versions[version]?.preview?.status === 'failed') void trackPreview(version);
    },
    /** Follows the same preview job again after a wait without a result. */
    resumePreview(version: number) {
      const entry = state.versions[version];
      if (entry?.stalled && entry.preview) void watchPreview(version, entry.preview);
    },

    show(version: number) {
      if (previewReady(state, version)) set({ shown: version, compare: null });
    },
    compareVersions(left: number, right: number) {
      if (previewReady(state, left) && previewReady(state, right)) set({ compare: { left, right } });
    },

    /** Examples mode: a revision saved from outside, as MCP would, then an immediate re-read. */
    async simulateExternal() {
      if (!api.simulate || state.busy) return;
      try {
        await api.simulate.externalRevision();
        await refresh();
      } catch (cause) {
        say('error', errorText(cause));
      }
    },
    /** Examples mode: the first caption moved to the top from outside (D32), then an immediate re-read. */
    async simulateMove() {
      if (!api.simulate || state.busy) return;
      try {
        await api.simulate.externalMove();
        await refresh();
      } catch (cause) {
        say('error', errorText(cause));
      }
    },
    /** Examples mode: the next render job ends as failed. */
    simulateFailedRender() {
      if (!api.simulate) return;
      api.simulate.failNextRender();
      set((s) => ({ simulation: { ...s.simulation, failNextRender: true } }));
    },
    /** Examples mode: a version is saved from outside right before the next change, which then gets a 409. */
    simulateConflict() {
      if (!api.simulate) return;
      api.simulate.conflictNext();
      set((s) => ({ simulation: { ...s.simulation, conflictNext: true } }));
    },
  };
}

export type EditingSession = ReturnType<typeof createEditingSession>;
