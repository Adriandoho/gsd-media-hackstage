import { useSyncExternalStore } from 'react';
import { call, post } from '../../data/engineApi';

interface Connection {
  state: 'missing' | 'off' | 'linked' | 'ready';
  blender: boolean;
  account?: string;
  workspace?: string;
}

type Action = 'connect' | 'login' | 'disconnect';
interface View {
  data?: Connection;
  pending?: Action;
  error?: string;
}

let view: View = {};
let request = 0;
const listeners = new Set<() => void>();
function update(next: View) {
  view = next;
  listeners.forEach((listen) => listen());
}

// GET reads the worker's local state. Only explicit actions can contact the provider.
async function refresh(action?: Action) {
  if (view.pending) return;
  const id = ++request;
  if (action) update({ data: view.data, pending: action });
  try {
    const data = action ? await post<Connection>('/api/higgsfield/' + action, {}) : await call<Connection>('/api/higgsfield');
    if (id === request) update({ data });
  } catch (error) {
    if (id === request) update({ data: view.data, error: error instanceof Error ? error.message : 'Verifică sesiunea Higgsfield.' });
  }
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) void refresh();
  return () => { listeners.delete(listener); };
}
const snapshot = () => view;

export function useHiggsfield() {
  const state = useSyncExternalStore(subscribe, snapshot, snapshot);
  return { ...state, refresh, connected: state.data?.state === 'ready' || state.data?.state === 'linked' };
}
