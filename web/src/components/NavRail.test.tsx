import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import { createMockApi } from '../data/mockApi';
import { ConnectionsRoom } from '../rooms/connections/ConnectionsRoom';
import { createEditingSession } from '../rooms/editing/session';
import { HomeRoom } from '../rooms/home/HomeRoom';
import { WorkbenchProvider } from '../rooms/shared/Workbench';
import { RoomHeader } from './RoomHeader';
import { NavRail } from './NavRail';

// Render the initial state without the browser-only store subscription.
vi.mock('../rooms/editing/useEditingSession', () => ({
  useEditingSession() {
    const session = createEditingSession(createMockApi());
    return { session, state: session.getState() };
  },
}));

it('keeps the working rooms and both supporting screens in the navigation', () => {
  const rail = renderToStaticMarkup(<MemoryRouter><WorkbenchProvider><NavRail /><RoomHeader /></WorkbenchProvider></MemoryRouter>);
  const links = Array.from(rail.matchAll(/href="([^"]+)"/g), (match) => match[1]);
  expect(links).toEqual(['/acasa', '/conexiuni', '/studio', '/editing']);
});

it('keeps paused analytics and social account controls out of the supporting screens', () => {
  for (const [Screen, label] of [[HomeRoom, 'Explorează exemplele'], [ConnectionsRoom, 'GSD MCP']] as const) {
    const page = renderToStaticMarkup(<MemoryRouter><WorkbenchProvider><Screen /></WorkbenchProvider></MemoryRouter>);
    expect(page).toContain(label);
    expect(page).not.toMatch(/analytics|Conectează (YouTube|TikTok|Instagram)/i);
  }
});

it('keeps the home brief and import as entry points, with the room switcher inside projects', () => {
  const page = renderToStaticMarkup(<MemoryRouter><WorkbenchProvider><NavRail /><HomeRoom /></WorkbenchProvider></MemoryRouter>);
  expect(page.match(/aria-label="Mesaj în Brief"/g)).toHaveLength(1);
  expect(page.match(/aria-label="Salută-l pe Clac"/g)).toHaveLength(1);
  expect(page).toContain('Importă MP4');
  expect(page).not.toContain('aria-label="Camere"');
  expect(page).not.toContain('href="/editing"');
});
