// What the home screen says, worked out from the Editing Room session.
//
// Contract v1 reads one project by its ID and has no list of projects and no
// project name. So the screen shows the one project open in this session, by
// the title the other rooms use, and says that older projects are not listed.
// Nothing here calls the engine: every figure is already in the session.

import type { BadgeTone } from '../../components/Badge';
import { aspectRatio, ratioLabel } from '../../lib/frame';
import { projectTitle } from '../../lib/project';
import type { EditingSession, SessionState } from '../editing/session';

export type Mode = EditingSession['mode'];

/** The part of the session the home screen reads. */
export type HomeState = Pick<SessionState, 'source' | 'clip' | 'styles' | 'styleId' | 'project' | 'versions' | 'busy'>;

export interface Label {
  tone: BadgeTone;
  text: string;
}

/** The project open in this session, as the card and the list show it. */
export interface OpenProject {
  title: string;
  /** Width divided by height of the clip, for the shape of the thumbnail. */
  ratio: number;
  /** For example "9:16 · 0:08", or only the shape when the length is not known. */
  thumbLabel: string;
  /** For example: Stil „UGC produs · tăieturi rapide” · clip vertical de 8 secunde. */
  meta: string;
  /** The newest version, the approved one and how many there are. Empty before the first edit. */
  labels: Label[];
  /** Which version an export would start from, or what is missing for one. */
  note: string;
  /** The same state on one line, for the list: "v2 în lucru · v1 aprobată". */
  listLine: string;
}

export interface RoomCard {
  to: string;
  name: string;
  text: string;
  label: Label;
  action: string;
}

export interface HomeView {
  /** The title in the header. */
  title: string;
  /** The line at the right of the header. */
  hint: string;
  /** The label beside the title: sample data in examples mode, the local engine otherwise. */
  modeLabel: Label;
  project: OpenProject | null;
  /** The two lines of the card when no project is open. */
  start: { meta: string; note: string };
  rooms: RoomCard[];
  /** The line under the list of projects. */
  listNote: string;
  /** False while Editing Room is in the middle of something, so the project cannot be changed. */
  canChangeProject: boolean;
}

/**
 * Said beside „Proiect nou”, before the creator picks a file: the pick itself
 * opens the new project, so there is no second step to warn at.
 */
export const REPLACE_NOTE = 'Înlocuiește proiectul deschis.';

/** The labels the rooms use for where a result comes from, with what each one means. */
export const legend: { label: Label; text: string }[] = [
  { label: { tone: 'working', text: 'Simulare' }, text: 'Date de exemplu aplicate în browser. Nu s-a randat nimic.' },
  { label: { tone: 'neutral', text: 'Pregătit anterior' }, text: 'Material făcut înainte, nu generat acum.' },
  { label: { tone: 'ai', text: 'Generat cu AI' }, text: 'Conținut generat sau modificat cu AI. Eticheta rămâne și la export.' },
];

/** Romanian puts „de” after a count that ends in 00 or in 20 to 99: „8 secunde”, „22 de secunde”. */
function counted(count: number, one: string, many: string): string {
  if (count === 1) return one;
  const tail = count % 100;
  return `${count} ${tail === 0 || tail >= 20 ? 'de ' : ''}${many}`;
}

/** 8 -> "0:08", 83.4 -> "1:23". Whole seconds are enough on a thumbnail. */
export function shortClock(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** How a clip of this shape is called in a sentence. */
function shapeWord(ratio: number): string {
  if (ratio < 0.95) return 'vertical';
  if (ratio >= 2) return 'panoramic';
  return ratio > 1.05 ? 'orizontal' : 'pătrat';
}

/** "clip vertical de 8 secunde", or "clip vertical" when the length is not known. */
function clipWords(ratio: number, lengthS: number | null): string {
  const shape = `clip ${shapeWord(ratio)}`;
  if (lengthS === null) return shape;
  const whole = Math.round(lengthS);
  if (whole < 1) return `${shape} sub o secundă`;
  return `${shape} de ${counted(whole, 'o secundă', 'secunde')}`;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * The shape of the clip. The file says it best, once the browser has read it
 * (`measured`). Until then it is the shape of the newest edit, then of the
 * picked style, as in the Editing Room source line.
 */
function clipShape(state: HomeState, measured: number | null): { ratio: number; label: string } {
  if (measured !== null && Number.isFinite(measured) && measured > 0) return { ratio: measured, label: ratioLabel(measured) };
  const head = state.project?.head_version ?? null;
  const style = state.styles.find((item) => item.id === state.styleId);
  const label = (head !== null ? state.versions[head]?.edit.aspect : undefined) ?? style?.aspect ?? '9:16';
  return { ratio: aspectRatio(label) ?? 9 / 16, label };
}

/** The versions of the open project: the labels, the line about export and the line for the list. */
function versionLines(project: NonNullable<HomeState['project']>): Pick<OpenProject, 'labels' | 'note' | 'listLine'> {
  const head = project.head_version;
  const approved = project.approved_version;
  if (head === null || project.versions.length === 0) {
    return {
      labels: [],
      note: 'Sursa este intactă. Scrie în Brief ce vrei să editezi.',
      listLine: 'niciun montaj încă',
    };
  }
  const count: Label = { tone: 'neutral', text: counted(project.versions.length, '1 versiune', 'versiuni') };
  if (approved === head) {
    return {
      labels: [{ tone: 'approved', text: `v${head} · aprobată` }, count],
      note: `Exportul pleacă din versiunea aprobată, v${head}.`,
      listLine: `v${head} aprobată`,
    };
  }
  const working: Label = { tone: 'working', text: `v${head} · în lucru` };
  if (approved === null) {
    return {
      labels: [working, count],
      note: `Nicio versiune aprobată încă. Aprobă v${head} ca să o poți exporta.`,
      listLine: `v${head} în lucru`,
    };
  }
  return {
    labels: [working, { tone: 'approved', text: `v${approved} · aprobată` }, count],
    note: `Exportul pleacă din versiunea aprobată, v${approved}. Aprobă v${head} ca să o poți exporta.`,
    listLine: `v${head} în lucru · v${approved} aprobată`,
  };
}

function openProject(state: HomeState, measured: number | null): OpenProject | null {
  const { source, project } = state;
  if (!project) return null;
  if (!source) return {
    title: 'Proiect în pregătire',
    ratio: 9 / 16,
    thumbLabel: 'fără clip',
    meta: 'Brief și materiale în același proiect.',
    labels: [],
    note: 'Continuă în AI Studio sau alege sursa în Editing Room.',
    listLine: 'în pregătire',
  };
  const title = projectTitle(source);
  const shape = clipShape(state, measured);
  const lengthS = state.clip?.durationS ?? null;
  const clip = clipWords(shape.ratio, lengthS);
  const lines = versionLines(project);
  // The style an edit was made with. Before the first edit a style is only picked and may still change.
  const head = project.head_version === null ? undefined : state.versions[project.head_version]?.edit;
  const style = head ? (state.styles.find((item) => item.id === head.style)?.name ?? head.style) : null;
  return {
    title,
    ratio: shape.ratio,
    thumbLabel: lengthS === null ? shape.label : `${shape.label} · ${shortClock(lengthS)}`,
    meta: style ? `Stil „${style}” · ${clip}` : lines.labels.length > 0 ? capital(clip) : `${capital(clip)} · niciun montaj încă`,
    ...lines,
  };
}

/** Everything the home screen writes, for one state of the Editing Room session. */
export function homeView(state: HomeState, mode: Mode, measured: number | null = null): HomeView {
  const project = openProject(state, measured);
  const examples = mode === 'examples';
  return {
    title: project?.title ?? 'Niciun proiect deschis',
    hint: project ? 'Proiectul deschis rămâne selectat în toate camerele' : 'Începe cu o idee sau un clip',
    modeLabel: examples ? { tone: 'working', text: 'Simulare · date de exemplu' } : { tone: 'neutral', text: 'Motor local' },
    project,
    start: {
      meta: 'Scrie ideea în AI Studio sau alege un clip pentru Editing Room.',
      note: `${
        examples ? 'Clipul rămâne în browser.' : 'Clipul ajunge doar la motorul de pe acest calculator.'
      } Până la primul montaj nu există nicio versiune.`,
    },
    rooms: [
      {
        to: '/studio',
        name: 'AI Studio',
        text: 'Descrie ideea în Brief, adaugă referințe și alege o variantă pentru montaj.',
        label: { tone: 'neutral', text: 'Brief și referințe' },
        action: 'Deschide AI Studio',
      },
      {
        to: '/editing',
        name: 'Editing Room',
        text: project
          ? 'Montaj, versiuni, comparație, aprobare și export pentru proiectul deschis.'
          : 'Montaj, versiuni, comparație, aprobare și export. Începe cu un clip.',
        // The wording Editing Room itself uses for each data mode.
        label: examples ? { tone: 'working', text: 'Simulare în browser' } : { tone: 'neutral', text: 'Motor local' },
        action: 'Deschide Editing Room',
      },
    ],
    listNote: project
      ? 'Vezi proiectul deschis în această sesiune. Lista proiectelor mai vechi nu este disponibilă încă.'
      : 'Niciun proiect în această sesiune. După primul mesaj sau material, proiectul apare aici și rămâne selectat în toate camerele.',
    canChangeProject: state.busy === null,
  };
}

/**
 * `opened`: Editing Room has the clip as the source of a new project.
 * `refused`: the upload failed and Editing Room says why in its chat.
 * `busy`: Editing Room was in the middle of something, so nothing was sent.
 */
export type Handoff = 'opened' | 'refused' | 'busy';

/**
 * „Alege un clip” and „Proiect nou”. This start action creates a new project with
 * the legacy upload, preserving the previous project on failure.
 */
export async function startProject(session: Pick<EditingSession, 'getState' | 'pickSource'>, file: File): Promise<Handoff> {
  // The session ignores a new clip while it is busy.
  if (session.getState().busy !== null) return 'busy';
  const before = session.getState().source;
  await session.pickSource(file);
  // A new source means a new project. Anything else is what was there before.
  return session.getState().source === before ? 'refused' : 'opened';
}
