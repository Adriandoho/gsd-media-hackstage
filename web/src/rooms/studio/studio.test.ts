import { describe, expect, it } from 'vitest';
import { studioCatalog } from '../../data/studio';
import { briefOf, createStudio, currentRecipe, type ClipUrls } from './studio';

const workflows = studioCatalog.workflows;

/** Stand-in for the browser's object URLs, which Node does not have for a File. */
function fakeUrls() {
  const live = new Set<string>();
  let next = 1;
  const urls: ClipUrls = {
    create(file) {
      const url = `blob:test/${next++}/${file.name}`;
      live.add(url);
      return url;
    },
    revoke(url) {
      live.delete(url);
    },
  };
  return { urls, live };
}

const clip = (name: string) => new File(['x'], name, { type: 'video/mp4' });

describe('AI Studio state', () => {
  it('opens on Production, on the first recipe that has a prepared example', () => {
    const studio = createStudio(workflows, fakeUrls().urls);
    expect(studio.getState().tab).toBe('production');
    expect(currentRecipe(studio.getState(), workflows)?.id).toBe('valusis');
  });

  it('keeps the recipe of each tab while the other tab is open', () => {
    const studio = createStudio(workflows, fakeUrls().urls);
    studio.selectRecipe('ugc');
    studio.setTab('animation');
    expect(currentRecipe(studio.getState(), workflows)?.id).toBe('wick');
    studio.setTab('production');
    expect(currentRecipe(studio.getState(), workflows)?.id).toBe('ugc');
  });

  it('moves to the tab of the recipe that was picked', () => {
    const studio = createStudio(workflows, fakeUrls().urls);
    studio.selectRecipe('wick');
    expect(studio.getState().tab).toBe('animation');
  });

  it('ignores a recipe that is not in the catalogue', () => {
    const studio = createStudio(workflows, fakeUrls().urls);
    const before = studio.getState();
    studio.selectRecipe('nu-exista');
    studio.setBrief('nu-exista', 'product', 'x');
    studio.pickClip('nu-exista', clip('a.mp4'));
    expect(studio.getState()).toBe(before);
  });

  it('keeps an edited brief per recipe and leaves the others on their default', () => {
    const studio = createStudio(workflows, fakeUrls().urls);
    studio.setBrief('valusis', 'product', 'Lumânare parfumată');
    expect(briefOf(studio.getState(), 'valusis').product).toBe('Lumânare parfumată');
    expect(briefOf(studio.getState(), 'valusis').character).toBe('Bărbat în costum negru, cămașă albă și cravată');
    expect(briefOf(studio.getState(), 'ugc').product).toBe('Ceas de mână · model de test');
  });

  it('keeps one picked clip per recipe and releases the one it replaces', () => {
    const { urls, live } = fakeUrls();
    const studio = createStudio(workflows, urls);
    studio.pickClip('valusis', clip('01-valusis.mp4'));
    studio.pickClip('supercars', clip('02-supercars.mp4'));
    const first = studio.getState().clips.valusis.url;
    studio.pickClip('valusis', clip('alt.mp4'));
    expect(studio.getState().clips.valusis.file.name).toBe('alt.mp4');
    expect(live.has(first)).toBe(false);
    expect(live.size).toBe(2);
    expect(studio.getState().clips.supercars.file.name).toBe('02-supercars.mp4');
  });

  it('tells its listeners about a change, and stops after unsubscribe', () => {
    const studio = createStudio(workflows, fakeUrls().urls);
    let calls = 0;
    const stop = studio.subscribe(() => {
      calls += 1;
    });
    studio.selectRecipe('ugc');
    stop();
    studio.selectRecipe('supercars');
    expect(calls).toBe(1);
  });
});
