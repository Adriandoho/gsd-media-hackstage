// AI Studio catalogue. The recipes come from contract/examples/studio.json,
// imported, never copied. Contract v1 has no field for anything else on the
// screen, so the rest is local text and lives in this one file.
//
// The texts come from Adrian (issue #1, 12 Dec 2026), copied as he wrote them:
// the descriptions of UGC, VALUSIS and Supercars, the briefs of VALUSIS and
// Supercars, the WICK summary and the three light references. Two texts are
// still the ones drawn in the Figma frames, because Adrian supplied none for
// them: the UGC brief (23:154) and the line on the WICK card (24:189). Nothing
// here was generated and nothing here generates.

import studioJson from '@contract/studio.json';
import type { Aspect } from './contract';

export type StudioTab = 'production' | 'animation';

/** One recipe, as in contract/examples/studio.json. */
export interface Workflow {
  id: string;
  tab: StudioTab;
  name: string;
  steps: string[];
  /** File name of the prepared example, or null when the recipe has none. The file itself is not in the site. */
  sample_file: string | null;
  aspect: Aspect;
}

export const studioCatalog = studioJson as { mode: string; workflows: Workflow[] };

/** What the creator fills in for a production recipe. Kept in memory only. */
export interface Brief {
  character: string;
  location: string;
  product: string;
}

export const briefFields: { key: keyof Brief; label: string }[] = [
  { key: 'character', label: 'Personaj fictiv' },
  { key: 'location', label: 'Locație' },
  { key: 'product', label: 'Produs' },
];

const emptyBrief: Brief = { character: '', location: '', product: '' };

// ---- Texts by recipe id. A recipe without an entry shows no description and an empty brief.

const descriptions: Record<string, string> = {
  ugc: 'Un personaj fictiv prezintă produsul la cameră și arată cum îl folosește.',
  valusis: 'Un bărbat își aranjează cravata. Camera se apropie de mecanismul ceasului.',
  supercars: 'Camera urmărește dintr-o singură mișcare o serie de mașini sport.',
  // From frame 24:189. Adrian's two sentences about WICK are the story, below.
  wick: 'Scurtmetraj animat despre o lumânare. Panoramic, cu sunet.',
};

const briefs: Record<string, Brief> = {
  // From frame 23:154. UGC has no prepared example, and Adrian gave it a description only.
  ugc: {
    character: 'Mara · 27 de ani, vorbește la cameră',
    location: 'Atelier cu lumină caldă, dimineața',
    product: 'Ceas de mână · model de test',
  },
  valusis: {
    character: 'Bărbat în costum negru, cămașă albă și cravată',
    location: 'Terasă cu orașul în fundal, lumină laterală',
    product: 'Ceas cu mecanism vizibil și brățară metalică',
  },
  supercars: {
    character: 'Fără personaj',
    location: 'Studio cu fundal roșu închis și podea luminată',
    product: 'Mașini sport în nuanțe închise',
  },
};

export function recipeDescription(id: string): string {
  return descriptions[id] ?? '';
}

export function defaultBrief(id: string): Brief {
  return { ...(briefs[id] ?? emptyBrief) };
}

/** True when every field of the brief has text. */
export function briefWritten(brief: Brief): boolean {
  return briefFields.every((field) => brief[field.key].trim() !== '');
}

/** The chips on a recipe card: shape, number of steps, and whether a prepared example exists. */
export function recipeChips(workflow: Workflow): string[] {
  return [workflow.aspect, `${workflow.steps.length} pași`, workflow.sample_file ? 'Exemplu pregătit' : 'Fără material'];
}

// ---- Step states. The contract lists the steps of a recipe and nothing about their state.

export type StepState = 'ready' | 'editing' | 'written' | 'missing';

export const stepLabel: Record<StepState, string> = {
  ready: 'Pregătit',
  editing: 'În Editing Room',
  written: 'Scris',
  missing: 'Nepregătit',
};

/**
 * The state shown beside each step. A recipe with a prepared example went
 * through all its steps before the demo, except the edit, which happens in
 * Editing Room. A recipe without one has only what the creator wrote here:
 * the brief.
 */
export function stepStates(workflow: Workflow, written: boolean): StepState[] {
  return workflow.steps.map((step) => {
    if (workflow.sample_file) return step === 'Montaj' ? 'editing' : 'ready';
    return step === 'Brief' && written ? 'written' : 'missing';
  });
}

/** The line at the bottom of the steps panel. It says what the list is, and that nothing runs. */
export function stepsNote(workflow: Workflow): string {
  if (workflow.tab === 'animation') {
    return 'Animația și randarea au fost făcute în Blender înainte de demo. Aici nu pornește nicio randare.';
  }
  return workflow.sample_file
    ? 'Pașii arată cum a fost făcut exemplul. Generarea de cadre noi nu rulează în această versiune.'
    : 'Pașii arată ce trebuie pregătit pentru această rețetă. Generarea nu rulează în această versiune.';
}

/** True when the picked file carries the name the catalogue gives for the prepared example. */
export function isSampleFile(workflow: Workflow, fileName: string): boolean {
  return workflow.sample_file !== null && workflow.sample_file.toLowerCase() === fileName.trim().toLowerCase();
}

// ---- 3D & Animation. The story of a recipe and the light references of its film.

export interface Story {
  summary: string;
  /**
   * Where each shot of the prepared example starts, in seconds from the start
   * of the clip, in order. One entry per shot. Not contract data.
   */
  shotStarts: number[];
}

const stories: Record<string, Story> = {
  wick: {
    summary:
      'Pe un pervaz înghețat, Wick abia își salvează flacăra de vânt. Când îl vede pe Pip tremurând, se apropie și îi aprinde fitilul.',
    // Adrian's measurements on the real WICK clip, 528 frames at 24 fps (issue #1, 12 Dec): seven shots
    // in 22 s. From 20 to 22 s the picture is black. These are not read from the picked file.
    shotStarts: [0, 3, 7.5, 10, 12, 14.5, 16.5],
  },
};

export function storyOf(id: string): Story | null {
  return stories[id] ?? null;
}

/**
 * Where a click on shot `index` takes a clip `durationS` long, in seconds.
 * Null when the clip ends before that shot starts, as a test clip shorter
 * than the real one does, and when the length of the clip is not known:
 * the shot then leads nowhere.
 */
export function shotSeek(story: Story, index: number, durationS: number): number | null {
  const start = story.shotStarts[index];
  if (start === undefined || !(durationS > 0) || start >= durationS) return null;
  return start;
}

/**
 * The shot on screen at `timeS` seconds into the clip, as an index: the last
 * shot that has started. A time on a start belongs to the shot that starts
 * there. After the last start it stays the last shot, also through the black
 * end of the clip. An unknown time counts as the start of the clip.
 */
export function shotAt(story: Story, timeS: number): number {
  let current = 0;
  story.shotStarts.forEach((start, index) => {
    if (start <= timeS) current = index;
  });
  return current;
}

/**
 * The light references of the WICK film, in the order Adrian gave them. All
 * three appear in the one film that was rendered: they are read, not chosen.
 * The contract has one prepared file per recipe and no field for a choice.
 */
export const lightReferences: string[] = ['Albastru de iarnă', 'Licăr în penumbră', 'Chihlimbar cald'];

/**
 * True for a recipe whose example is not upright. In Editing Room such a clip
 * gets the "Original" style, which keeps the whole frame (D28). The upright
 * UGC preset would refuse it.
 */
export function opensWithOriginal(workflow: Workflow): boolean {
  return workflow.aspect !== '9:16';
}
