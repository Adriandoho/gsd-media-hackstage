import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router';
import { projectTitle } from '../../lib/project';
import { useEditingSession } from '../editing/useEditingSession';
import { useWorkspace } from './useWorkspace';
import { lastRoom, useProjectList } from './useProjectList';

function useWorkbenchState() {
  const { pathname } = useLocation();
  const { state, session } = useEditingSession();
  const ws = useWorkspace(state.project?.project_id ?? null, session);
  const [small, setSmall] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [folded, setFolded] = useState(() => {
    try { return localStorage.getItem('gsd.studio.collapsed') === '1'; } catch { return false; }
  });
  const projects = useProjectList(ws, session, () => setDrawer(false));
  const expanded = small ? drawer : !folded;
  const title = projects.title ?? (state.source ? projectTitle(state.source)
    : ws.data?.messages.find((m) => m.role === 'user')?.text || 'Proiect nou');
  const resume = pathname === '/editing' || pathname === '/studio' ? pathname : lastRoom(projects.id, !!state.source);
  const running = Boolean(projects.working || projects.rows?.some((p) => p.generating));

  useEffect(() => {
    const media = matchMedia('(max-width: 860px)');
    function resize() {
      setSmall(media.matches);
      setDrawer(false);
    }
    resize();
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, []);
  useEffect(() => { setDrawer(false); }, [pathname]);

  function expand(value: boolean) {
    if (small) setDrawer(value);
    else {
      setFolded(!value);
      try { localStorage.setItem('gsd.studio.collapsed', value ? '0' : '1'); } catch { /* Optional. */ }
    }
  }

  return { state, session, ws, projects, title, resume, running, small, expanded, expand };
}

const Workbench = createContext<ReturnType<typeof useWorkbenchState> | null>(null);

export function WorkbenchProvider({ children }: { children: ReactNode }) {
  const value = useWorkbenchState();
  return <Workbench.Provider value={value}>{children}</Workbench.Provider>;
}

export function useWorkbench() {
  const value = useContext(Workbench);
  if (!value) throw new Error('Missing WorkbenchProvider');
  return value;
}
