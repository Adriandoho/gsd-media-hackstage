import { Check, Film, Layers, PanelRight, Volume2, VolumeX, X } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import type { BadgeTone } from '../../components/Badge';
import { Button, buttonClass } from '../../components/Button';
import { EditRow } from '../../components/EditRow';
import { JobStatus } from '../../components/JobStatus';
import { Player } from '../../components/Player';
import { RevisionCard } from '../../components/RevisionCard';
import { Segmented } from '../../components/Segmented';
import { Transport } from '../../components/Transport';
import { VersionRow, type VersionStatus } from '../../components/VersionRow';
import type { Job, JobStatus as JobState } from '../../data/contract';
import { describeCompare } from '../../lib/describe';
import { editDuration, range, scale, secondsLabel } from '../../lib/format';
import { exportSizeLabel } from '../../lib/frame';
import { captionAt, captionPosition } from '../../lib/timeline';
import { BriefPanel, Materials } from '../shared/Brief';
import { RoomHeader } from '../../components/RoomHeader';
import { heardVersion, type SoundChoice } from './compareSound';
import { RenderedMedia, SimulatedMedia } from './PreviewMedia';
import {
  exportedVersion,
  intentText,
  previewReady,
  versionStatus,
  type Origin,
  type VersionEntry,
} from './session';
import { useWorkbench } from '../shared/Workbench';

/** Width divided by height of an upright 9:16 clip, the shape of the approved frame. */
const UPRIGHT = 9 / 16;
const insertPosition = {
  full: 'cadru întreg', center: 'centru', 'top-left': 'stânga sus', 'top-right': 'dreapta sus',
  'bottom-left': 'stânga jos', 'bottom-right': 'dreapta jos',
};

interface Box {
  height: string;
  width: string;
}

/** Fit the entire frame in the space left by the toolbar and transport. */
function playerBox(ratio: number): Box {
  const height = `min(calc(100cqh - 118px), calc(100cqw / ${ratio}))`;
  return { height, width: `calc(${height} * ${ratio})` };
}

/** Portrait comparisons sit side by side, wide comparisons stack. */
function compareBox(ratio: number): Box {
  const height =
    ratio < 1
      ? `min(calc(100cqh - 200px), calc((100cqw - 24px) / 2 / ${ratio}))`
      : `min(calc((100cqh - 250px) / 2), calc(100cqw / ${ratio}))`;
  return { height, width: `calc(${height} * ${ratio})` };
}

const statusWord: Record<VersionStatus, string> = {
  approved: 'aprobată',
  draft: 'în lucru',
  rendering: 'se randează',
  failed: 'eșuată',
  previous: 'anterioară',
};

const statusTone: Record<VersionStatus, BadgeTone> = {
  approved: 'approved',
  draft: 'accent',
  rendering: 'accent',
  failed: 'error',
  previous: 'neutral',
};

// D26: the origin is shown only because this open session saw the version arrive.
const originWord: Record<Origin, string> = {
  style: 'din stil',
  chat: 'din Brief',
  manual: 'editare manuală',
  restore: 'revenire',
  external: 'din afara site-ului',
};

interface StatusLine {
  state: JobState;
  label: string;
  progress?: number;
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="t-overline text-text-muted">{label}</h2>
      {children}
    </section>
  );
}

const iconButton =
  'flex size-6 shrink-0 items-center justify-center rounded-sm text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary';

/** One caption row while its text is being changed. Enter saves, Escape leaves it as it was. */
function CaptionEditor(props: {
  time: string;
  value: string;
  onChange: (text: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        props.onSave();
      }}
      className="flex h-10 items-center gap-2 rounded-sm border border-accent-default bg-bg-raised p-2"
    >
      <span className="w-16 shrink-0 t-label text-text-muted">{props.time}</span>
      <input
        autoFocus
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') props.onCancel();
        }}
        aria-label="Textul subtitrării"
        className="min-w-0 flex-1 bg-transparent t-body text-text-primary outline-none"
      />
      <button type="submit" aria-label="Salvează subtitrarea" className={iconButton}>
        <Check aria-hidden className="size-3.5" strokeWidth={1.5} />
      </button>
      <button type="button" onClick={props.onCancel} aria-label="Renunță la editare" className={iconButton}>
        <X aria-hidden className="size-3.5" strokeWidth={1.5} />
      </button>
    </form>
  );
}

/** A source can be played as-is. The Brief and materials belong to the same project as its revisions. */
export function EditingRoom() {
  const { state, session, ws, small, title } = useWorkbench();
  const [brief, setBrief] = useState<boolean>();
  const [materials, setMaterials] = useState(false);
  const last = state.thread.at(-1);
  const permission = ws.codex.run?.project === state.project?.project_id && ws.codex.run?.permission;
  const warning = state.conflict || ws.error || ws.codex.error || permission || last?.kind === 'error';
  const showBrief = (brief ?? !small) && !(small && materials);
  useEffect(() => {
    if (warning) { setBrief(true); setMaterials(false); }
  }, [!!warning, last?.id, state.project?.project_id]);
  function toggleBrief() {
    setBrief(!showBrief);
    if (small) setMaterials(false);
  }
  const examples = session.mode === 'examples';
  const { project, versions, shown, compare } = state;

  // A link of the form #/editing?project=<id> opens that project from the engine, once.
  // The address is cleaned afterwards, so a later reload follows what the browser remembers.
  const [params, setParams] = useSearchParams();
  const wanted = params.get('project');
  useEffect(() => {
    if (!wanted) return;
    void session.openProject(wanted);
    setParams({}, { replace: true });
  }, [wanted, session, setParams]);
  const head = project?.head_version ?? null;
  const approved = project?.approved_version ?? null;
  const shownEntry = shown !== null ? versions[shown] : undefined;
  const leftEntry = compare ? versions[compare.left] : undefined;
  const rightEntry = compare ? versions[compare.right] : undefined;
  const comparing = Boolean(leftEntry && rightEntry);
  // The lists on the left describe the version in the player, or the newer one of a pair.
  const listed = comparing ? rightEntry : shownEntry;

  const duration = comparing
    ? Math.max(editDuration(leftEntry!.edit), editDuration(rightEntry!.edit))
    : shownEntry
      ? editDuration(shownEntry.edit)
      : 0;

  // ---- The shape of the clip on screen, read from the file itself. 9:16 until a clip says otherwise.
  const [ratio, setRatio] = useState(UPRIGHT);
  const [sourceFailed, setSourceFailed] = useState(false);
  const [renderSize, setRenderSize] = useState<{ width: number; height: number } | null>(null);
  const sourceUrl = state.source?.url ?? null;
  useEffect(() => {
    setSourceFailed(false);
    setRenderSize(null);
    if (!sourceUrl) setRatio(UPRIGHT);
  }, [sourceUrl]);
  const onSourceSize = (width: number, height: number) => {
    setRatio(Number((width / height).toFixed(4)));
  };
  const onRenderSize = (width: number, height: number) => {
    setRatio(Number((width / height).toFixed(4)));
    setRenderSize((current) => (current?.width === width && current.height === height ? current : { width, height }));
  };
  const box = playerBox(ratio);
  const compareSize = compareBox(ratio);
  const generated = ws.data?.assets.find((asset) => asset.id === ws.data?.primary_asset_id)?.ai_label;
  const controlsWidth = 'min(100%, 840px)';

  // ---- The clock. Edit time in seconds, shared by every player on screen.
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const clock = useRef(0);

  function seek(next: number) {
    clock.current = next;
    setTime(next);
  }

  useEffect(() => {
    if (!playing) return;
    // The clock follows real time from the moment play was pressed, like the video
    // element does. Counting frames would run slow whenever the browser draws fewer of them.
    const startedAt = performance.now();
    const startedFrom = clock.current;
    let frame = 0;
    let done = false;
    const update = () => {
      if (done) return;
      const next = Math.min(duration, startedFrom + (performance.now() - startedAt) / 1000);
      clock.current = next;
      setTime(next);
      if (next >= duration) {
        done = true;
        setPlaying(false);
      }
    };
    const tick = () => {
      update();
      if (!done) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    // Animation frames slow down or stop in a window that is not in front. The timer keeps time moving.
    const timer = setInterval(update, 250);
    return () => {
      // One last reading, so a pause lands on the moment it was pressed.
      update();
      done = true;
      cancelAnimationFrame(frame);
      clearInterval(timer);
    };
  }, [playing, duration]);

  // A new project starts from zero. A shorter version never leaves the clock past its end.
  const projectId = project?.project_id ?? null;
  const empty = head === null;
  useEffect(() => {
    if (empty) {
      setPlaying(false);
      seek(0);
    }
  }, [projectId, empty]);
  useEffect(() => {
    if (clock.current > duration) seek(duration);
  }, [duration]);

  function togglePlay() {
    if (duration <= 0) return;
    if (!playing && clock.current >= duration - 0.01) seek(0);
    setPlaying((value) => !value);
  }

  // ---- Manual changes. They always apply to the newest version, never to an older one on screen.
  // `base` is the version on screen when the editor opened. A version saved from outside may arrive while typing.
  const [editing, setEditing] = useState<{ start: number; text: string; base: number } | null>(null);
  const canEdit = !comparing && listed !== undefined && listed.edit.version === head && state.busy === null;

  useEffect(() => {
    setEditing(null);
  }, [projectId]);

  // ---- Labels
  function previewLine(version: number): StatusLine {
    const job: Job | null = versions[version]?.preview ?? null;
    if (versions[version]?.stalled) return { state: 'queued', label: `Preview v${version} · fără rezultat după 90 s` };
    if (!job || job.status === 'queued') return { state: 'queued', label: `Preview v${version} · în coadă` };
    if (job.status === 'running') {
      return { state: 'running', label: `Preview v${version} · se randează ${job.progress}%`, progress: job.progress };
    }
    if (job.status === 'failed') return { state: 'failed', label: job.error?.message ?? 'Randarea a eșuat.' };
    return {
      state: 'succeeded',
      label: examples
        ? `Preview v${version} gata · simulare în browser`
        : `Preview v${version} gata${renderSize ? ` · ${renderSize.width}×${renderSize.height}` : ''}`,
    };
  }

  function exportLine(job: Job): StatusLine {
    if (state.exportStalled) return { state: 'queued', label: `Export v${job.version} · fără rezultat după 90 s` };
    if (job.status === 'queued') return { state: 'queued', label: `Export v${job.version} · în coadă` };
    if (job.status === 'running') {
      return { state: 'running', label: `Export v${job.version} · se randează ${job.progress}%`, progress: job.progress };
    }
    if (job.status === 'failed') return { state: 'failed', label: job.error?.message ?? 'Exportul a eșuat.' };
    return {
      state: 'succeeded',
      label: `Export v${job.version} ${examples ? 'simulat' : 'gata'} · ${exportSizeLabel(state.versions[job.version]?.edit.aspect)} · etichetat AI`,
    };
  }

  const headPending = head !== null && !previewReady(state, head);
  const exportJob = state.exportJob;
  const exporting = exportJob?.status === 'queued' || exportJob?.status === 'running';
  const exported = exportedVersion(state);

  const stageLine: StatusLine | null = headPending
    ? previewLine(head)
    : exportJob
      ? exportLine(exportJob)
      : shown !== null
        ? previewLine(shown)
        : null;

  const headerHint =
    exported !== null
      ? examples
        ? 'Export simulat · fișierul vine din motor'
        : 'Export final gata'
      : state.exportStalled
        ? `Exportul v${exportJob!.version} durează mai mult`
        : exporting
          ? `Se exportă v${exportJob!.version}`
        : headPending && versionStatus(state, head!) === 'rendering'
          ? `v${head} se randează`
          : approved === null
            ? 'Export după aprobare'
            : approved === head
              ? 'Se exportă exact versiunea aprobată'
              : `v${head} nu e aprobată încă`;

  function versionMeta(version: number, entry: VersionEntry): string {
    const origin = originWord[entry.origin];
    if (approved === version) return `${origin} · ${exported === version ? 'exportată' : 'se exportă'}`;
    return version === head ? origin : 'în istoric · poți reveni la ea';
  }

  // ---- Version tabs. At most three: the one on screen, the newest and the approved one.
  const tabVersions: number[] = [];
  for (const candidate of [shown, head, approved, head !== null ? head - 1 : null]) {
    if (candidate !== null && versions[candidate] && !tabVersions.includes(candidate) && tabVersions.length < 3) {
      tabVersions.push(candidate);
    }
  }
  tabVersions.sort((a, b) => a - b);

  const pairRight = head;
  const pairLeft = head === null ? null : approved !== null && approved !== head ? approved : head - 1;
  const canCompare =
    pairLeft !== null && pairRight !== null && previewReady(state, pairLeft) && previewReady(state, pairRight);

  function onTab(id: string) {
    if (id === 'compare') {
      if (canCompare) session.compareVersions(pairLeft!, pairRight!);
    } else {
      session.show(Number(id.slice(1)));
    }
  }

  async function approveFromCompare() {
    await session.approveHead();
    if (head !== null) session.show(head);
  }

  // ---- Players
  function media(entry: VersionEntry, muted: boolean): ReactNode {
    if (!previewReady(state, entry.edit.version)) return undefined;
    if (examples) {
      return (
        <SimulatedMedia
          edit={entry.edit}
          time={time}
          playing={playing}
          src={state.source?.url ?? null}
          muted={muted}
          onSize={onSourceSize}
          onLength={session.noteSourceLength}
        />
      );
    }
    const url = entry.preview?.result_url;
    return url ? <RenderedMedia src={url} time={time} playing={playing} muted={muted} onSize={onRenderSize} /> : undefined;
  }

  function player(entry: VersionEntry, size: CSSProperties, muted = false) {
    const { edit } = entry;
    const status = versionStatus(state, edit.version);
    const ready = previewReady(state, edit.version);
    // The engine burns captions into its render. Only the simulation draws them on top.
    const shownCaption = examples && ready ? captionAt(edit, time) : null;
    const caption = shownCaption ? { ...shownCaption, position: captionPosition(edit, shownCaption) } : null;
    const zoomNote =
      edit.zooms.length === 1
        ? `Zoom ${scale(edit.zooms[0].scale)} la ${secondsLabel(edit.zooms[0].at)}`
        : edit.zooms.length > 1
          ? `${edit.zooms.length} zoomuri`
          : null;
    return (
      <Player
        versionLabel={`v${edit.version} · ${statusWord[status]}`}
        versionTone={statusTone[status]}
        caption={caption}
        zoomNote={zoomNote}
        hint={examples ? 'Simulare în browser' : undefined}
        labeledRender={!examples && Boolean(entry.preview?.result_url)}
        style={size}
      >
        {media(entry, muted)}
      </Player>
    );
  }

  const compareText = comparing ? describeCompare(leftEntry!.edit, rightEntry!.edit) : null;

  // ---- The sound of a compared pair. After a cut the two versions no longer sound the same, so one is heard:
  // the newer one, until the creator picks the other with its speaker button. Leaving the comparison forgets the pick.
  const [soundChoice, setSoundChoice] = useState<SoundChoice | null>(null);
  useEffect(() => {
    if (!compare) setSoundChoice(null);
  }, [compare]);
  const heard = compare ? heardVersion(compare, soundChoice) : null;

  function compareSide(entry: VersionEntry, label: string) {
    const version = entry.edit.version;
    const on = heard === version;
    // A narrow player over an engine render shows no version label (see Player), so the row under it names the version.
    const named = !examples && Boolean(entry.preview?.result_url);
    const plain = label === `Versiunea ${version}`;
    return (
      // The side is a container of the player's width, so the row can follow the same 250 px rule as the player.
      <div className="@container flex flex-col items-center gap-2" style={{ width: compareSize.width }}>
        {player(entry, { width: '100%', aspectRatio: String(ratio) }, !on)}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-pressed={on}
            aria-label={`Ascultă v${version}`}
            title={on ? `Se aude v${version}` : `Ascultă v${version}`}
            onClick={() => setSoundChoice({ ...compare!, version })}
            className={`-my-1 flex size-6 shrink-0 items-center justify-center rounded-sm ${
              on ? 'bg-accent-soft text-accent-text' : 'text-text-muted hover:bg-bg-hover hover:text-text-primary'
            }`}
          >
            {on ? (
              <Volume2 aria-hidden className="size-4" strokeWidth={1.5} />
            ) : (
              <VolumeX aria-hidden className="size-4" strokeWidth={1.5} />
            )}
          </button>
          <span className="t-label whitespace-nowrap text-text-secondary">
            {named && (
              <span className="hidden @max-[250px]:inline">
                v{version} · {statusWord[versionStatus(state, version)]}
                {plain ? '' : ' · '}
              </span>
            )}
            <span className={named && plain ? '@max-[250px]:hidden' : undefined}>{label}</span>
          </span>
        </div>
      </div>
    );
  }
  const order = project ? [...project.versions].filter((version) => versions[version]).reverse() : [];

  return (
    <div className="room-page" onKeyDown={(e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector(':modal')) return;
      if (materials) setMaterials(false);
      else if (showBrief) setBrief(false);
    }}>
      <RoomHeader>
        <button className="tool" aria-label="Versiuni și materiale" title="Versiuni și materiale"
          aria-expanded={materials} onClick={() => setMaterials(!materials)}><Layers size={16} /><span className="tool-name">Versiuni</span></button>
        <button className="tool" aria-label="Brief" title="Brief" aria-expanded={showBrief} onClick={toggleBrief}>
          <PanelRight size={16} /><span className="tool-name">Brief</span>{warning && !showBrief && <strong role="status">!</strong>}
        </button>
      </RoomHeader>

      <div className="room-body editing">
        <aside aria-label="Materiale și versiuni" className="inspector edit-assets" hidden={!materials}>
          <div className="panel-title">
            <h2>Versiuni și materiale</h2>
            <button type="button" className="tool" aria-label="Închide materialele" onClick={() => setMaterials(false)}><X size={16} /></button>
          </div>
          <Materials room="editing" ws={ws} onInsert={() => { setBrief(true); setMaterials(false); }} />
          {order.length > 0 && (
            <Group label="Versiuni">
              <div className="flex max-h-[136px] shrink-0 flex-col gap-2 overflow-y-auto">
                {order.map((version) => (
                  <VersionRow
                    key={version}
                    version={version}
                    title={versions[version].summary.title}
                    meta={versionMeta(version, versions[version])}
                    status={versionStatus(state, version)}
                    playing={!comparing && shown === version}
                    onSelect={() => { session.show(version); if (small) setMaterials(false); }}
                  />
                ))}
              </div>
            </Group>
          )}
          {listed && (listed.edit.broll.length > 0 || listed.edit.music) && (
            <Group label="Materiale în montaj">
              {[...listed.edit.broll, ...(listed.edit.music ? [listed.edit.music] : [])].map((item, index) => {
                const asset = ws.data?.assets.find((a) => a.id === item.src);
                const start = item.at ?? 0;
                const end = item.duration == null ? null : start + item.duration;
                return (
                  <div key={index} className="rounded-md border border-border-subtle px-2 py-1.5 t-label text-text-secondary">
                    <div className="truncate text-text-primary">{asset?.alias} · {asset?.name ?? item.src}</div>
                    {end === null ? secondsLabel(start) : range(start, end)}
                    {'volume_db' in item ? ` · ${item.volume_db} dB` : ` · ${insertPosition[item.position ?? 'full']}`}
                  </div>
                );
              })}
            </Group>
          )}
          {listed && listed.edit.captions.length > 0 && (
            <Group label="Subtitrări">
              <div className="flex flex-col gap-1">
                {listed.edit.captions.map((c) =>
                  canEdit && editing?.start === c.start ? (
                    <CaptionEditor
                      key={c.start}
                      time={range(c.start, c.end)}
                      value={editing.text}
                      onChange={(text) => setEditing({ ...editing, text })}
                      onSave={() => {
                        void session.editCaption(c.start, editing.text, editing.base);
                        setEditing(null);
                      }}
                      onCancel={() => setEditing(null)}
                    />
                  ) : (
                    <EditRow
                      key={c.start}
                      kind="caption"
                      time={range(c.start, c.end)}
                      text={c.text}
                      // A manual change always applies to the newest version.
                      onEdit={
                        canEdit ? () => setEditing({ start: c.start, text: c.text, base: listed.edit.version }) : undefined
                      }
                    />
                  ),
                )}
              </div>
            </Group>
          )}
        </aside>

        <section
          aria-label="Previzualizare"
          className="screen"
          inert={small && (materials || showBrief)}
        >
          <div className="version-bar">
            {tabVersions.length >= 2 ? (
              <Segmented
                label="Versiunea afișată"
                active={comparing ? 'compare' : `v${shown}`}
                onChange={onTab}
                options={[
                  ...tabVersions.map((version) => ({
                    id: `v${version}`,
                    label: `v${version} · ${statusWord[versionStatus(state, version)]}`,
                    disabled: !previewReady(state, version),
                  })),
                  { id: 'compare', label: 'Compară', disabled: !canCompare },
                ]}
              />
            ) : (
              <p className="flex h-[38px] shrink-0 items-center t-label text-text-secondary">
                {shownEntry
                  ? `${previewReady(state, shown!) ? 'Se redă ' : ''}v${shown} · ${statusWord[versionStatus(state, shown!)]}`
                  : sourceUrl ? (generated ? 'Sursă originală · Generat cu AI' : 'Sursă originală') : 'Previzualizare'}
              </p>
            )}

            <div className="version-actions">
              {!comparing && head !== null && head === shown && approved !== head && previewReady(state, head) && (
                <Button disabled={state.busy !== null} onClick={() => void session.approveHead()}>
                  <Check size={15} />Aprobă v{head}
                </Button>
              )}
              {approved !== null && (exported !== null && !examples && exportJob?.result_url ? (
                <a href={exportJob.result_url} download className={buttonClass('primary')}>
                  Descarcă MP4 · v{exported}
                </a>
              ) : state.exportStalled ? (
                <Button variant="secondary" onClick={() => session.resumeExport()}>
                  Continuă urmărirea exportului
                </Button>
              ) : (
                <Button
                  disabled={exporting || exported !== null || state.busy !== null}
                  onClick={() => void session.exportApproved()}
                >
                  {exported !== null
                    ? `Export v${exported} ${examples ? 'simulat' : 'gata'}`
                    : exporting
                      ? `Se exportă v${exportJob!.version}…`
                      : `Exportă v${approved} · aprobată`}
                </Button>
              ))}
            </div>
          </div>
          {comparing && compareText ? (
            <>
              <div className={`flex shrink-0 ${ratio < 1 ? 'gap-6' : 'flex-col gap-3'}`}>
                {compareSide(leftEntry!, compareText.left)}
                {compareSide(rightEntry!, compareText.right)}
              </div>
              <p className="shrink-0 text-center t-label text-text-secondary">{compareText.note}</p>
              <Transport
                time={time}
                duration={duration}
                playing={playing}
                captionMarks={rightEntry!.edit.captions.map((c) => c.start)}
                zoomMarks={leftEntry!.edit.zooms.map((z) => z.at)}
                onToggle={togglePlay}
                onSeek={seek}
                style={{ width: controlsWidth }}
              />
              <div className="flex shrink-0 gap-2">
                <Button variant="secondary" onClick={() => session.show(compare!.right)}>
                  Înapoi la v{compare!.right}
                </Button>
                {compare!.right === head && approved !== head && (
                  <Button disabled={state.busy !== null} onClick={() => void approveFromCompare()}>
                    Aprobă v{head}
                  </Button>
                )}
              </div>
            </>
          ) : shownEntry ? (
            <>
              {player(shownEntry, box)}
              <Transport
                time={time}
                duration={duration}
                playing={playing}
                captionMarks={shownEntry.edit.captions.map((c) => c.start)}
                zoomMarks={shownEntry.edit.zooms.map((z) => z.at)}
                onToggle={togglePlay}
                onSeek={seek}
                style={{ width: controlsWidth }}
              />
              <div className="play-status" style={{ width: controlsWidth }}>
                {stageLine && (
                  <JobStatus
                    state={stageLine.state}
                    label={stageLine.label}
                    progress={stageLine.progress}
                    className="min-w-0 flex-1"
                  />
                )}
                <span className="t-label text-text-secondary">{examples ? 'Simulare' : 'Generat cu AI'}</span>
                {head !== null && <span className="truncate t-label text-text-muted" title={headerHint}>{headerHint}</span>}
                {/* An older version on screen can come back as a new one. History stays as it is. */}
                {shown !== head && previewReady(state, shown!) && (
                  <button
                    type="button"
                    onClick={() => void session.restore(shown!)}
                    disabled={state.busy !== null}
                    className="shrink-0 rounded-sm t-label text-accent-text hover:underline disabled:text-text-muted disabled:no-underline"
                  >
                    Revino la v{shown}
                  </button>
                )}
              </div>
            </>
          ) : sourceUrl ? (
            <>
              <video
                key={sourceUrl}
                src={sourceUrl}
                aria-label={`Sursă originală · ${state.source?.name ?? title}`}
                controls
                playsInline
                preload="metadata"
                onLoadedMetadata={(event) => {
                  const video = event.currentTarget;
                  if (video.videoWidth > 0 && video.videoHeight > 0) onSourceSize(video.videoWidth, video.videoHeight);
                  session.noteSourceLength(video.duration);
                  setSourceFailed(false);
                }}
                onError={() => setSourceFailed(true)}
                className="shrink-0 rounded-lg bg-black object-contain"
                style={box}
              />
              {sourceFailed && (
                <p role="alert" className="text-center t-label text-status-error">
                  Clipul nu poate fi redat în acest browser. Verifică sursa și conexiunea la motor.
                </p>
              )}
              {stageLine && <JobStatus {...stageLine} />}
            </>
          ) : (
            <div className="flex min-h-0 w-full flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
              <Film aria-hidden className="size-8 text-text-muted" strokeWidth={1.5} />
              <p className="t-body text-text-primary">
                {state.busy === 'upload' || ws.busy ? 'Se încarcă…' : 'Adaugă un video sau trimite-l din AI Studio.'}
              </p>
              <p className="max-w-xs t-label text-text-secondary">
                Scrie în Brief ce vrei să schimbi. Sursa rămâne intactă.
              </p>
              <Button variant="secondary" onClick={() => setMaterials(true)}>Alege sursa</Button>
              {stageLine && <JobStatus {...stageLine} />}
            </div>
          )}
        </section>

        <aside
          aria-label="Brief și revizii"
          className="inspector edit-side" hidden={!showBrief}
        >
          <div className="panel-title">
            <h2>Brief</h2>
            <button type="button" className="tool" aria-label="Închide Brief" onClick={toggleBrief}><X size={16} /></button>
          </div>
          {state.thread.length > 0 && (
            <section aria-label="Revizii" className="flex max-h-[42%] shrink-0 flex-col-reverse overflow-y-auto">
              <div className="flex flex-col gap-3">
                {state.thread.map((item) => {
                  if (item.kind === 'error') {
                    return (
                      <p key={item.id} role="alert" className="rounded-md bg-status-error-soft px-3 py-2.5 t-label text-status-error">
                        {item.text}
                      </p>
                    );
                  }
                  // Brief owns the conversation. These are status cards for actual versions only.
                  if (item.kind !== 'card') return null;
                  const entry = versions[item.version];
                  if (!entry) return null;
                  const before = item.version - 1;
                  const ready = previewReady(state, item.version);
                  const card = (
                    <RevisionCard
                      key={item.id}
                      version={item.version}
                      title={entry.summary.title}
                      changes={entry.summary.changes}
                      status={versionStatus(state, item.version)}
                      job={ready ? undefined : previewLine(item.version)}
                      compareWith={versions[before] && !(canCompare && item.version === pairRight && before === pairLeft) ? before : undefined}
                      onCompare={() => { session.compareVersions(before, item.version); if (small) setBrief(false); }}
                      onRetry={() => session.retryPreview(item.version)}
                      onResume={entry.stalled ? () => session.resumePreview(item.version) : undefined}
                      onRestore={
                        item.version !== head && previewReady(state, item.version) && state.busy === null
                          ? () => void session.restore(item.version)
                          : undefined
                      }
                    />
                  );
                  return item.version === head || !ready ? card : (
                    <details key={item.id}>
                      <summary className="cursor-pointer truncate t-label text-text-muted hover:text-text-primary">
                        v{item.version} · {entry.summary.title}
                      </summary>
                      {card}
                    </details>
                  );
                })}
              </div>
            </section>
          )}
          {state.conflict && (
            <div
              role="alert"
              className="flex shrink-0 flex-col gap-2 rounded-lg border border-status-working bg-status-working-soft p-3"
            >
              <p className="t-label text-text-primary">{state.conflict.message}</p>
              <p className="t-label text-text-secondary">{intentText(state.conflict.intent)}</p>
              <div className="flex gap-2">
                {/* Nothing is sent again unless the creator asks. An approval is never moved to another version. */}
                {state.conflict.intent.kind !== 'approve' && head !== null && (
                  <Button className="flex-1" disabled={state.busy !== null} onClick={() => void session.reapply()}>
                    Reaplică pe v{head}
                  </Button>
                )}
                <Button variant="secondary" className="flex-1" onClick={() => session.dismissConflict()}>
                  {state.conflict.intent.kind === 'approve' ? 'Am înțeles' : 'Renunță'}
                </Button>
              </div>
            </div>
          )}
          <BriefPanel room="editing" ws={ws} onMaterials={() => setMaterials(!materials)} />
        </aside>
      </div>
    </div>
  );
}
