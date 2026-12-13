import { lazy, Suspense } from 'react';
import { HashRouter, Navigate, Outlet, Route, Routes } from 'react-router';
import { jury } from './rooms/showcase/mode';
import { NavRail } from './components/NavRail';
import { ConnectionsRoom } from './rooms/connections/ConnectionsRoom';
import { EditingRoom } from './rooms/editing/EditingRoom';
import { HomeRoom } from './rooms/home/HomeRoom';
import { useWorkbench, WorkbenchProvider } from './rooms/shared/Workbench';
import { StudioRoom } from './rooms/studio/StudioRoom';

const Demo = import.meta.env.MODE === 'jury' ? lazy(() => import('./rooms/showcase/Demo')) : null;
const Network = import.meta.env.MODE === 'jury' ? lazy(() => import('./rooms/showcase/Network')) : null;

function Shell() {
  const { small, expanded } = useWorkbench();
  return (
    <div className="flex h-full overflow-hidden">
      <NavRail />
      <main inert={small && expanded} className="relative flex min-w-0 flex-1">
        <Suspense fallback={<p role="status" className="m-auto text-text-muted">Se încarcă…</p>}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  );
}

// HashRouter keeps direct links and reload working on any static host,
// with no server rewrite rules.
export function App() {
  return (
    <HashRouter>
      <Routes>
        <Route element={<WorkbenchProvider><Shell /></WorkbenchProvider>}>
          {/* The bare address opens Acasă. An unknown one still opens Editing Room, as links did before. */}
          <Route index element={<Navigate to="/acasa" replace />} />
          <Route path="editing" element={<EditingRoom />} />
          <Route path="acasa" element={<HomeRoom />} />
          {jury && Demo && <Route path="demo/:room?" element={<Demo />} />}
          {jury && Network && <Route path="retea" element={<Network />} />}
          <Route path="studio" element={<StudioRoom />} />
          <Route path="analytics" element={<Navigate to="/acasa" replace />} />
          <Route path="conexiuni" element={<ConnectionsRoom />} />
          <Route path="*" element={<Navigate to="/editing" replace />} />
        </Route>
      </Routes>
    </HashRouter>
  );
}
