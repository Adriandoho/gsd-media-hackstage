// What AI Studio remembers while the page is open, kept outside React so a
// visit to another room does not lose it: the open tab, the recipe picked on
// each tab, the brief as the creator edited it and the example clips picked
// from the disk.
//
// A local preview belongs to the catalogue until the creator explicitly adds
// it as a variant to the project. Its URL is separate from the project media.

import { defaultBrief, type Brief, type StudioTab, type Workflow } from '../../data/studio';

/** A clip picked from the disk, with the address the browser plays it from. */
export interface PickedClip {
  file: File;
  url: string;
}

export interface StudioState {
  tab: StudioTab;
  /** The recipe picked on each tab, or null for a tab without recipes. */
  selected: Record<StudioTab, string | null>;
  /** Briefs the creator changed, by recipe id. A recipe without an entry shows its default. */
  briefs: Record<string, Brief>;
  /** Example clips picked from the disk, by recipe id. */
  clips: Record<string, PickedClip>;
}

/** Makes and releases the address a picked file is played from. Tests pass their own. */
export interface ClipUrls {
  create(file: File): string;
  revoke(url: string): void;
}

const browserUrls: ClipUrls = {
  create: (file) => URL.createObjectURL(file),
  revoke: (url) => URL.revokeObjectURL(url),
};

/** The recipe a tab opens on: the first one with a prepared example, else the first one. */
function firstRecipe(workflows: Workflow[], tab: StudioTab): string | null {
  const onTab = workflows.filter((workflow) => workflow.tab === tab);
  return (onTab.find((workflow) => workflow.sample_file) ?? onTab[0])?.id ?? null;
}

export function createStudio(workflows: Workflow[], urls: ClipUrls = browserUrls) {
  let state: StudioState = {
    tab: 'production',
    selected: { production: firstRecipe(workflows, 'production'), animation: firstRecipe(workflows, 'animation') },
    briefs: {},
    clips: {},
  };
  const listeners = new Set<() => void>();

  function set(patch: Partial<StudioState>) {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  }

  const known = (id: string) => workflows.find((workflow) => workflow.id === id);

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    setTab(tab: StudioTab) {
      if (tab !== state.tab) set({ tab });
    },

    /** Picks a recipe. The tab follows the recipe, so the two never disagree. */
    selectRecipe(id: string) {
      const workflow = known(id);
      if (!workflow) return;
      set({ tab: workflow.tab, selected: { ...state.selected, [workflow.tab]: workflow.id } });
    },

    /** Changes one field of a recipe's brief. In memory only. */
    setBrief(id: string, key: keyof Brief, value: string) {
      if (!known(id)) return;
      set({ briefs: { ...state.briefs, [id]: { ...(state.briefs[id] ?? defaultBrief(id)), [key]: value } } });
    },

    /** Keeps a clip picked from the disk for one recipe. The clip it replaces is released. */
    pickClip(id: string, file: File) {
      if (!known(id)) return;
      const previous = state.clips[id];
      if (previous) urls.revoke(previous.url);
      set({ clips: { ...state.clips, [id]: { file, url: urls.create(file) } } });
    },

    /** Release the local preview only after the project has accepted that exact clip. */
    releaseClip(id: string, clip: PickedClip) {
      if (state.clips[id] !== clip) return;
      const clips = { ...state.clips };
      delete clips[id];
      urls.revoke(clip.url);
      set({ clips });
    },
  };
}

export type Studio = ReturnType<typeof createStudio>;

/** The recipe on screen: the one picked on the open tab. */
export function currentRecipe(state: StudioState, workflows: Workflow[]): Workflow | null {
  const id = state.selected[state.tab];
  return workflows.find((workflow) => workflow.id === id && workflow.tab === state.tab) ?? null;
}

/** The brief of one recipe as it stands: the creator's version, or the default. */
export function briefOf(state: StudioState, id: string): Brief {
  return state.briefs[id] ?? defaultBrief(id);
}
