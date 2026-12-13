import { useEffect, useSyncExternalStore } from 'react';
import { api } from '../../data';
import { desktop } from '../shared/useCodex';
import { browserMemory } from './remember';
import { createEditingSession } from './session';

/** The browser's storage, or null where it is refused (some private modes throw on access). */
function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

// One session for the whole app, so the open project and its chat are still
// there after a visit to another room. In engine mode the project is also
// remembered across a reload.
const session = createEditingSession(api, { memory: browserMemory(storage(), undefined, desktop) });

export function useEditingSession() {
  const state = useSyncExternalStore(session.subscribe, session.getState);
  useEffect(() => {
    session.start();
    return () => session.stop();
  }, []);
  return { state, session };
}
