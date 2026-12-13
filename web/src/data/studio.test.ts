import { describe, expect, it } from 'vitest';
import {
  briefWritten,
  defaultBrief,
  isSampleFile,
  lightReferences,
  opensWithOriginal,
  recipeChips,
  recipeDescription,
  shotAt,
  shotSeek,
  stepStates,
  stepsNote,
  storyOf,
  studioCatalog,
  type Workflow,
} from './studio';

const recipe = (id: string): Workflow => {
  const found = studioCatalog.workflows.find((workflow) => workflow.id === id);
  if (!found) throw new Error(`no recipe ${id} in studio.json`);
  return found;
};

describe('AI Studio catalogue', () => {
  it('is the example catalogue from the contract, with three production recipes', () => {
    expect(studioCatalog.mode).toBe('example');
    const production = studioCatalog.workflows.filter((workflow) => workflow.tab === 'production');
    expect(production.map((workflow) => workflow.name)).toEqual(['UGC cu voce', 'VALUSIS', 'Supercars']);
  });

  it('has a description for every recipe', () => {
    for (const workflow of studioCatalog.workflows) {
      expect(recipeDescription(workflow.id)).not.toBe('');
    }
  });

  it('writes the chips from the catalogue', () => {
    expect(recipeChips(recipe('ugc'))).toEqual(['9:16', '5 pași', 'Fără material']);
    expect(recipeChips(recipe('valusis'))).toEqual(['9:16', '6 pași', 'Exemplu pregătit']);
  });
});

describe('brief', () => {
  it('starts from the brief of the recipe, and empty for a recipe that is not in the catalogue', () => {
    expect(defaultBrief('valusis')).toEqual({
      character: 'Bărbat în costum negru, cămașă albă și cravată',
      location: 'Terasă cu orașul în fundal, lumină laterală',
      product: 'Ceas cu mecanism vizibil și brățară metalică',
    });
    expect(defaultBrief('supercars').character).toBe('Fără personaj');
    expect(briefWritten(defaultBrief('supercars'))).toBe(true);
    expect(defaultBrief('unknown')).toEqual({ character: '', location: '', product: '' });
  });

  it('hands out a copy, so an edit never changes the default', () => {
    const brief = defaultBrief('ugc');
    brief.product = 'altceva';
    expect(defaultBrief('ugc').product).toBe('Ceas de mână · model de test');
  });

  it('counts as written only when every field has text', () => {
    expect(briefWritten(defaultBrief('ugc'))).toBe(true);
    expect(briefWritten({ ...defaultBrief('ugc'), location: '  ' })).toBe(false);
  });
});

describe('step states', () => {
  it('marks a prepared example as done, with the edit left to Editing Room', () => {
    expect(stepStates(recipe('valusis'), true)).toEqual(['ready', 'ready', 'ready', 'ready', 'ready', 'editing']);
    expect(stepStates(recipe('supercars'), false)).toEqual(['ready', 'ready', 'ready', 'ready', 'ready', 'ready']);
  });

  it('marks only the brief on a recipe without material, and only when it is written', () => {
    expect(stepStates(recipe('ugc'), true)).toEqual(['written', 'missing', 'missing', 'missing', 'missing']);
    expect(stepStates(recipe('ugc'), false)).toEqual(['missing', 'missing', 'missing', 'missing', 'missing']);
  });

  it('never claims that something is generated', () => {
    expect(stepsNote(recipe('valusis'))).toContain('nu rulează');
    expect(stepsNote(recipe('ugc'))).toContain('nu rulează');
  });
});

describe('isSampleFile', () => {
  it('compares the picked name with the catalogue, ignoring case', () => {
    expect(isSampleFile(recipe('valusis'), '01-valusis.mp4')).toBe(true);
    expect(isSampleFile(recipe('valusis'), '01-VALUSIS.MP4')).toBe(true);
    expect(isSampleFile(recipe('valusis'), 'altceva.mp4')).toBe(false);
  });

  it('is false for a recipe without a prepared example', () => {
    expect(isSampleFile(recipe('ugc'), 'orice.mp4')).toBe(false);
  });
});

describe('3D & Animation', () => {
  it('has one recipe on the tab, WICK, with a story and seven shots', () => {
    const animation = studioCatalog.workflows.filter((workflow) => workflow.tab === 'animation');
    expect(animation.map((workflow) => workflow.id)).toEqual(['wick']);
    expect(storyOf('wick')?.shotStarts).toHaveLength(7);
    expect(storyOf('wick')?.summary).toContain('Wick abia își salvează flacăra');
    expect(storyOf('valusis')).toBeNull();
  });

  it('starts each shot later than the one before, the first at zero', () => {
    const starts = storyOf('wick')!.shotStarts;
    expect(starts).toEqual([0, 3, 7.5, 10, 12, 14.5, 16.5]);
    expect(starts.every((start, index) => index === 0 || start > starts[index - 1]!)).toBe(true);
  });

  it('takes the real clip to the start of the clicked shot', () => {
    const story = storyOf('wick')!;
    expect(story.shotStarts.map((_, index) => shotSeek(story, index, 22))).toEqual([0, 3, 7.5, 10, 12, 14.5, 16.5]);
  });

  it('leads nowhere from a shot that starts after a shorter clip has ended', () => {
    const story = storyOf('wick')!;
    // The 8 s test clip holds the first three shots only.
    expect(story.shotStarts.map((_, index) => shotSeek(story, index, 8))).toEqual([0, 3, 7.5, null, null, null, null]);
    // A shot that starts exactly where the clip ends has nothing to show.
    expect(shotSeek(story, 3, 10)).toBeNull();
  });

  it('names the shot on screen: the last one that has started', () => {
    const story = storyOf('wick')!;
    const at = (timeS: number) => shotAt(story, timeS) + 1;
    // Exactly on a start, the shot that starts there.
    expect(story.shotStarts.map(at)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    // Before the second shot starts, and one frame before each later start.
    expect(at(0.5)).toBe(1);
    expect(at(2.99)).toBe(1);
    expect([7.5, 10, 12, 14.5, 16.5].map((start) => at(start - 1 / 24))).toEqual([2, 3, 4, 5, 6]);
    // After the last start, also through the black end from 20 to 22 s.
    expect([16.6, 19.99, 20, 21, 22].map(at)).toEqual([7, 7, 7, 7, 7]);
  });

  it('counts an unknown or negative time as the first shot', () => {
    const story = storyOf('wick')!;
    expect(shotAt(story, Number.NaN)).toBe(0);
    expect(shotAt(story, -1)).toBe(0);
  });

  it('leads nowhere while the length of the clip is not known, and for a shot that does not exist', () => {
    const story = storyOf('wick')!;
    expect(shotSeek(story, 0, 0)).toBeNull();
    expect(shotSeek(story, 1, Number.NaN)).toBeNull();
    expect(shotSeek(story, 7, 22)).toBeNull();
  });

  it('writes the chips with the wide shape from the catalogue', () => {
    expect(recipeChips(recipe('wick'))).toEqual(['2.39:1', '7 pași', 'Exemplu pregătit']);
  });

  it('marks every step of the prepared short as done and says that nothing renders', () => {
    expect(stepStates(recipe('wick'), false).every((state) => state === 'ready')).toBe(true);
    expect(stepsNote(recipe('wick'))).toContain('nu pornește nicio randare');
  });

  it('lists the three light references of the film, in the order Adrian gave them', () => {
    expect(lightReferences).toEqual(['Albastru de iarnă', 'Licăr în penumbră', 'Chihlimbar cald']);
  });

  it('opens only the clip that is not upright with the Original style', () => {
    expect(opensWithOriginal(recipe('wick'))).toBe(true);
    expect(opensWithOriginal(recipe('valusis'))).toBe(false);
    expect(opensWithOriginal(recipe('ugc'))).toBe(false);
  });
});
