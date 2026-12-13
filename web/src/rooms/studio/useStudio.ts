import { useSyncExternalStore } from 'react';
import { studioCatalog } from '../../data/studio';
import { createStudio } from './studio';

// One studio for the whole app, so the picked recipe, the brief and the picked
// clips are still there after a visit to another room. Nothing is stored
// across a reload.
const studio = createStudio(studioCatalog.workflows);

export function useStudio() {
  const state = useSyncExternalStore(studio.subscribe, studio.getState);
  return { state, studio };
}
