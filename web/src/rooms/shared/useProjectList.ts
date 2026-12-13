import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { call, post } from '../../data/engineApi';
import type { EditingSession } from '../editing/session';
import type { useWorkspace } from './useWorkspace';

export interface ProjectRow {
  project_id: string;
  revision: number;
  stamp: string;
  updated_ms: number;
  title: string;
  pinned: boolean;
  archived: boolean;
  has_source: boolean;
  generating: boolean;
}
export type Action = 'rename' | 'pin' | 'unpin' | 'archive' | 'restore' | 'trash';
const path = '/api/desktop/projects';

type RoomPath = '/studio' | '/editing';

function memoryKey(id: string) {
  return 'gsd.room.' + id;
}

export function lastRoom(id: string | undefined, source: boolean): RoomPath {
  try {
    const room = id && localStorage.getItem(memoryKey(id));
    if (room === '/editing' || room === '/studio') return room;
  } catch { /* Private browsing can disable storage. */ }
  return source ? '/editing' : '/studio';
}

export function useProjectList(ws: ReturnType<typeof useWorkspace>, session: EditingSession, closeDrawer: () => void) {
  const navigate = useNavigate();
  const id = session.getState().project?.project_id;
  const [rows, setRows] = useState<ProjectRow[]>();
  const [error, setError] = useState('');
  const [offline, setOffline] = useState(false);
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const n = ++sequence.current;
    try {
      const result = await call<ProjectRow[]>(path);
      if (sequence.current !== n) return;
      setRows(result);
      setOffline(false);
    } catch {
      if (sequence.current === n) setOffline(true);
    }
  }, []);
  useEffect(() => {
    if (!ws.codex.desktop) return;
    void refresh();
    const poll = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, 4000);
    return () => { sequence.current++; clearInterval(poll); };
  }, [ws.codex.desktop, id, ws.data?.revision, refresh]);

  const { pathname, search } = useLocation();
  const switching = useRef(false);
  useEffect(() => {
    if (!id || switching.current || ws.busy || new URLSearchParams(search).has('project') || (pathname !== '/studio' && pathname !== '/editing')) return;
    try { localStorage.setItem(memoryKey(id), pathname); } catch { /* Optional preference. */ }
  }, [id, pathname, search, ws.busy]);

  function enter(path: RoomPath) {
    closeDrawer();
    navigate(path);
    requestAnimationFrame(() => document.getElementById('brief-text')?.focus());
  }

  async function create() {
    setError('');
    if (await ws.create()) {
      enter('/studio');
      return true;
    }
    if (ws.codex.desktop) void refresh();
    setError('Verifică lista înainte să încerci din nou.');
    return false;
  }

  async function open(row: ProjectRow) {
    setError('');
    if (row.archived || ws.busy) return;
    const path = lastRoom(row.project_id, row.has_source);
    switching.current = true;
    try {
      if (id !== row.project_id) await session.openProject(row.project_id);
    } finally {
      switching.current = false;
    }
    if (session.getState().project?.project_id === row.project_id) enter(path);
    else {
      setError('Nu am putut deschide proiectul.');
      void refresh();
    }
  }

  async function change(row: ProjectRow, action: Action, title?: string) {
    setError('');
    try {
      const close = action === 'archive' || action === 'trash'
        ? { id: row.project_id, forget: action === 'trash' } : undefined;
      const changed = await ws.manageProject(() => post<void>(path + '/' + encodeURIComponent(row.project_id), {
        revision: row.revision, stamp: row.stamp, action, title,
      }), close);
      if (changed && action === 'trash') {
        try { localStorage.removeItem(memoryKey(row.project_id)); } catch { /* Optional preference. */ }
      }
      if (changed && close?.id === id) navigate('/acasa');
      return changed;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Verifică lista de proiecte.');
      return false;
    } finally {
      // Only a read after an uncertain result. Never repeat the action.
      void refresh();
    }
  }

  return {
    id, rows, title: rows?.find((row) => row.project_id === id)?.title,
    create, open, change, busy: ws.busy,
    working: ws.codex.active ? ws.codex.run?.project : undefined,
    error: error || (offline ? 'Lista proiectelor nu este disponibilă.' : ''),
  };
}

export type ProjectListState = ReturnType<typeof useProjectList>;
