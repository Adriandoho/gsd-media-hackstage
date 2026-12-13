import { useRef, type ChangeEvent, type ReactNode } from 'react';
import { Button } from '../../components/Button';
import { Badge, type BadgeTone } from '../../components/Badge';
import { PresetCard } from '../../components/PresetCard';
import { Segmented } from '../../components/Segmented';
import {
  briefFields,
  briefWritten,
  lightReferences,
  recipeChips,
  recipeDescription,
  shotAt,
  shotSeek,
  stepLabel,
  stepStates,
  stepsNote,
  storyOf,
  studioCatalog,
  type StepState,
  type Story,
  type Workflow,
} from '../../data/studio';
import { clock } from '../../lib/format';
import { aspectRatio } from '../../lib/frame';
import { Stage, type StageClip } from './Stage';
import { briefOf, currentRecipe } from './studio';
import { useStudio } from './useStudio';

const stepTone: Record<StepState, BadgeTone> = {
  ready: 'approved',
  written: 'approved',
  editing: 'accent',
  missing: 'neutral',
};

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="t-overline text-text-muted">{label}</h2>
      {children}
    </section>
  );
}

/** The steps of one recipe, each with its state. A list to read, not a control: nothing runs from here. */
function Steps({ workflow, written }: { workflow: Workflow; written: boolean }) {
  const states = stepStates(workflow, written);
  return (
    <ol className="flex flex-col gap-2">
      {workflow.steps.map((step, index) => (
        <li
          key={step}
          className="flex h-[42px] items-center gap-3 rounded-md border border-border-subtle px-2 [@media(max-height:800px)]:h-[34px]"
        >
          <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-bg-raised t-label text-text-secondary">
            {index + 1}
          </span>
          <span className="min-w-0 flex-1 truncate t-body text-text-primary">{step}</span>
          <Badge tone={stepTone[states[index]]}>{stepLabel[states[index]]}</Badge>
        </li>
      ))}
    </ol>
  );
}

/** Shape of a shot when the recipe does not say one. */
const WIDE = 2.39;
const SHOT_GAP = 8;

/**
 * Height of the list of shots as a CSS sum: the heading (16), the names (16), two gaps (8 and 6)
 * and the thumbnails, each as wide as its column and `ratio` to 1.
 */
const shotsHeight = (count: number, ratio: number) =>
  `46px + (100cqw - ${(count - 1) * SHOT_GAP}px) / ${count} / ${ratio}`;

/**
 * The shots of the prepared example, named neutrally. Before a file is picked
 * the list only names them. With a clip in the player, a shot is a button
 * that moves the clip to where that shot starts (data/studio.ts, measured on
 * the real clip). A shot that starts after the picked clip has ended is
 * disabled. The shot the clip is in is marked, by colour and for screen
 * readers, and follows playback, the transport and a click on a shot.
 * Without a clip nothing plays, so no shot is marked. A thumbnail fills its
 * column and keeps the shape of the clip at every width.
 */
function Shots({ story, ratio, clip }: { story: Story; ratio: number; clip: StageClip | null }) {
  const count = story.shotStarts.length;
  const current = clip ? shotAt(story, clip.timeS) : null;
  return (
    <section className="flex w-full shrink-0 flex-col gap-2">
      <h2 className="t-overline text-text-muted">Planuri · {count}</h2>
      <ol className="grid" style={{ gap: SHOT_GAP, gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}>
        {story.shotStarts.map((_, index) => {
          const start = clip ? shotSeek(story, index, clip.durationS) : null;
          const isCurrent = index === current;
          const body = (
            <>
              <span
                aria-hidden
                style={{ aspectRatio: String(ratio) }}
                className={`w-full rounded-sm border bg-bg-raised ${
                  isCurrent
                    ? 'border-accent-default'
                    : 'border-border-subtle group-enabled:group-hover:border-border-default group-enabled:group-hover:bg-bg-hover'
                }`}
              />
              <span
                className={`truncate t-label ${
                  isCurrent ? 'text-text-primary' : 'text-text-secondary group-enabled:group-hover:text-text-primary'
                }`}
              >
                Planul {index + 1}
              </span>
            </>
          );
          return (
            <li key={index} className="min-w-0">
              {clip ? (
                <button
                  type="button"
                  disabled={start === null}
                  aria-current={isCurrent ? 'true' : undefined}
                  onClick={() => start !== null && clip.seek(start)}
                  title={
                    start === null ? 'Clipul ales se termină înainte de acest plan.' : `Sari la ${clock(start)}`
                  }
                  className="group flex w-full flex-col gap-1.5 rounded-sm text-left disabled:opacity-40"
                >
                  {body}
                </button>
              ) : (
                <div className="flex flex-col gap-1.5">{body}</div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

interface StudioExamplesProps {
  busy: boolean;
  examples: boolean;
  projectId: string | null;
  locked: boolean;
  error: string | null;
  onBack: () => void;
  onAdd: (file: File) => Promise<boolean>;
}

/** The local catalogue is separate from the project's Brief and plan. */
export function StudioExamples({ busy, examples, projectId, locked, error, onBack, onAdd }: StudioExamplesProps) {
  const { state, studio } = useStudio();
  const workflows = studioCatalog.workflows;
  const workflow = currentRecipe(state, workflows);
  const clip = workflow ? (state.clips[workflow.id] ?? null) : null;
  const brief = workflow ? briefOf(state, workflow.id) : null;
  const adding = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);

  function onFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file && workflow) studio.pickClip(workflow.id, file);
  }

  async function addVariant() {
    if (!clip || !workflow || adding.current || busy || locked) return;
    adding.current = true;
    try {
      if (await onAdd(clip.file)) {
        studio.releaseClip(workflow.id, clip);
        onBack();
      }
    } finally {
      adding.current = false;
    }
  }

  const story = workflow ? storyOf(workflow.id) : null;
  const shotRatio = (workflow && aspectRatio(workflow.aspect)) || WIDE;

  return (
    <div className="example-catalog flex min-w-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border-subtle px-6">
        <span className="shrink-0 t-label text-text-muted">AI Studio</span>
        <span aria-hidden className="t-label text-text-muted">
          /
        </span>
        <h1 className="min-w-0 truncate t-heading text-text-primary">Exemple</h1>
        {examples && <Badge tone="working">Simulare · date locale</Badge>}
        <Segmented
          label="Tabul din AI Studio"
          active={state.tab}
          onChange={studio.setTab}
          options={[
            { id: 'production', label: 'Production' },
            { id: 'animation', label: '3D & Animation' },
          ]}
        />
        <span className="min-w-0 flex-1 truncate text-right t-label text-text-muted">
          {projectId ? `Proiect · ${projectId}` : 'Proiect nou'}
        </span>
        <Button variant="secondary" disabled={busy} onClick={onBack}>Înapoi la Brief</Button>
      </header>

      {error && <p role="alert" className="px-6 pt-2 t-body text-status-error">{error}</p>}
      <div className="example-body">
        <aside
          aria-label="Rețete"
          className="flex w-[280px] shrink-0 flex-col gap-4 overflow-y-auto rounded-lg border border-border-subtle bg-bg-surface p-4"
        >
          <Group label="Rețetă">
            {workflows
              .filter((item) => item.tab === state.tab)
              .map((item) => (
                <PresetCard
                  key={item.id}
                  name={item.name}
                  description={recipeDescription(item.id)}
                  chips={recipeChips(item)}
                  selected={item.id === workflow?.id}
                  onSelect={() => studio.selectRecipe(item.id)}
                />
              ))}
          </Group>
          {state.tab === 'animation' && (
            <Group label="Repere de lumină">
              {/* A list to read, not a control: all three are in the one film that was rendered. */}
              <ul className="flex flex-col gap-2">
                {lightReferences.map((name) => (
                  <li
                    key={name}
                    className="flex h-[42px] shrink-0 items-center rounded-md border border-border-subtle bg-bg-raised/50 px-3"
                  >
                    <span className="min-w-0 flex-1 truncate t-body text-text-primary">{name}</span>
                  </li>
                ))}
              </ul>
              <p className="t-label text-text-muted">Toate trei apar în același film.</p>
            </Group>
          )}
        </aside>

        <section
          aria-label="Exemplul rețetei"
          className="flex min-h-0 min-w-0 flex-1 flex-col items-center gap-3 [container-type:size]"
        >
          <input
            ref={fileInput}
            type="file"
            accept="video/mp4,.mp4"
            onChange={onFile}
            className="hidden"
            aria-label="Clip de pe calculator"
          />
          {workflow && (
            <Stage
              key={workflow.id}
              workflow={workflow}
              clip={clip}
              locked={locked}
              busy={busy}
              extras={story ? (playing) => <Shots story={story} ratio={shotRatio} clip={playing} /> : undefined}
              extrasHeight={story ? shotsHeight(story.shotStarts.length, shotRatio) : undefined}
              onPick={() => fileInput.current?.click()}
              onAdd={() => void addVariant()}
            />
          )}
        </section>

        <aside
          aria-label={story ? 'Poveste și pași' : 'Brief și pași'}
          className="flex w-[360px] shrink-0 flex-col gap-3 overflow-y-auto rounded-lg border border-border-subtle bg-bg-surface p-4 [@media(max-height:800px)]:gap-2"
        >
          {workflow && brief && (
            <>
              {story ? (
                <Group label="Poveste">
                  <div className="flex flex-col gap-1">
                    <span className="t-label text-text-secondary">Rezumat</span>
                    {/* Text to read. The story belongs to the team and is not written here. */}
                    <p className="rounded-md border border-border-subtle bg-bg-raised px-3 py-2.5 t-body text-text-primary">
                      {story.summary}
                    </p>
                  </div>
                  <p className="t-label text-text-muted">
                    Povestea și cadrele sunt ale echipei. Aici le alegi și le revezi, nu le generezi.
                  </p>
                </Group>
              ) : (
                <Group label="Brief">
                  {briefFields.map((field) => (
                    <label key={field.key} className="flex flex-col gap-1">
                      <span className="t-label text-text-secondary">{field.label}</span>
                      <input
                        value={brief[field.key]}
                        onChange={(event) => studio.setBrief(workflow.id, field.key, event.target.value)}
                        placeholder="Necompletat"
                        // A value wider than the field ends in „…” while the field is not being edited. The value itself stays whole.
                        className="h-[42px] rounded-md border border-border-subtle bg-bg-raised px-3 t-body text-ellipsis text-text-primary [@media(max-height:800px)]:h-9"
                      />
                    </label>
                  ))}
                  <p className="t-label text-text-muted">
                    Personajul este fictiv. Modificările din exemplu rămân aici și nu schimbă proiectul.
                  </p>
                </Group>
              )}
              <hr className="shrink-0 border-border-subtle" />
              <Group label={`Pașii rețetei · ${workflow.name}`}>
                <Steps workflow={workflow} written={briefWritten(brief)} />
              </Group>
              <span className="flex-1" />
              <p className="shrink-0 t-label text-text-muted">{stepsNote(workflow)}</p>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
