import { describe, expect, it } from 'vitest';
import { ApiError, type Api } from '../../data/api';
import { exampleRevise } from '../../data/examples';
import { createMockApi } from '../../data/mockApi';
import { createEditingSession, previewReady, type EditingSession } from '../editing/session';
import { can, cannot, checkEngine, connectionsView, type ConnectionsState } from './connections';

const open = (api: Api = createMockApi({ delay: 0 })) => createEditingSession(api, { jobPollMs: 1, projectPollMs: 60_000 });

async function until(check: () => boolean, what: string) {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > 2000) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

async function withFirstEdit(session: EditingSession) {
  await session.pickSource(null);
  await session.createFirstEdit();
  await until(() => previewReady(session.getState(), 1), 'preview v1');
}

/** A project made in the site, then a revision saved from outside, as the „Simulări” menu does. */
async function withOutsideVersion(session: EditingSession) {
  await withFirstEdit(session);
  await session.simulateExternal();
  await until(() => session.getState().versions[2] !== undefined, 'v2 from outside');
}

/** The same versions as if every one of them had been saved from outside, as after an MCP import. */
function madeOutside(state: ConnectionsState): ConnectionsState {
  const versions = Object.fromEntries(
    Object.entries(state.versions).map(([version, entry]) => [version, { ...entry, origin: 'external' as const }]),
  );
  return { ...state, source: { name: 'prj_7f3a', url: '/api/media/asset_001' }, versions };
}

const approved = (state: ConnectionsState, version: number): ConnectionsState => ({
  ...state,
  project: { ...state.project!, approved_version: version },
});

describe('Conexiuni in examples mode', () => {
  it('says the connector is not available, as in the frame', async () => {
    const session = open();
    await withFirstEdit(session);
    const view = connectionsView(session.getState(), 'examples', 'none');
    expect(view.title).toBe('Proiect de exemplu');
    expect(view.simulated).toBe(true);
    expect(view.hint).toBe('Mod exemple · niciun motor pornit');
    expect(view.state).toEqual({ tone: 'working', text: 'Indisponibil în modul exemple' });
    expect(view.footer).toEqual({
      title: 'Conectorul are nevoie de motorul local',
      text: 'În modul exemple nu rulează niciun motor, deci un client AI nu are la ce să se conecteze. Versiunile din afară sunt simulate în Editing Room.',
    });
    expect(view.action).toEqual({ label: 'Vezi versiunea din afară', version: null });
    expect(view.real).toBe('Nimic nu e conectat. Ecranul rulează pe date de exemplu.');
  });

  it('says the same without a project, under the title the other rooms use', () => {
    const view = connectionsView(open().getState(), 'examples', 'none');
    expect(view.title).toBe('Proiect nou');
    expect(view.action.version).toBeNull();
    expect(view.footer.title).toBe('Conectorul are nevoie de motorul local');
  });

  it('marks a revision from the „Simulări” menu as a simulation and opens it', async () => {
    const session = open();
    await withOutsideVersion(session);
    const view = connectionsView(session.getState(), 'examples', 'none');
    expect(view.state).toEqual({ tone: 'working', text: 'Indisponibil în modul exemple' });
    expect(view.footer).toEqual({
      title: 'Simulare: v2 a fost salvată ca din afara site-ului · neaprobată',
      text: 'În modul exemple nu rulează niciun motor. Versiunea vine din meniul „Simulări” din Editing Room, nu de la un client AI.',
    });
    expect(view.action).toEqual({ label: 'Vezi v2 în Editing Room', version: 2 });
    expect(view.real).toBe('Nimic nu e conectat. Versiunea v2 din afară e o simulare din Editing Room.');
  });

  it('does not take a version asked for in the chat as one from outside', async () => {
    const session = open();
    await withFirstEdit(session);
    await session.send(exampleRevise.request);
    await until(() => session.getState().project?.head_version === 2, 'v2');
    expect(connectionsView(session.getState(), 'examples', 'none').action.version).toBeNull();
  });
});

describe('Conexiuni with the local engine', () => {
  it('reports a version the site did not ask for, as in the frame', async () => {
    const session = open();
    await withOutsideVersion(session);
    const view = connectionsView(session.getState(), 'engine', 'answers');
    expect(view.simulated).toBe(false);
    expect(view.hint).toBe('Motorul local răspunde pe acest calculator');
    expect(view.state).toEqual({ tone: 'approved', text: 'v2 primită din afara site-ului' });
    expect(view.footer).toEqual({
      title: 'v2 a apărut fără să fie cerută din site · neaprobată',
      text: 'Site-ul vede versiunea nouă, nu și clientul care a trimis-o. Aprobarea rămâne la tine.',
    });
    expect(view.action).toEqual({ label: 'Vezi v2 în Editing Room', version: 2 });
    expect(view.real).toBe('Motorul local răspunde. Versiunea v2 a venit din afara site-ului, de exemplu prin conector.');
  });

  it('says so when that version is already approved', async () => {
    const session = open();
    await withOutsideVersion(session);
    const view = connectionsView(approved(session.getState(), 2), 'engine', 'answers');
    expect(view.footer).toEqual({
      title: 'v2 a apărut fără să fie cerută din site · aprobată',
      text: 'Site-ul vede versiunea nouă, nu și clientul care a trimis-o. Aprobarea ai dat-o tu, în site.',
    });
  });

  it('shows the newest of several versions from outside', async () => {
    const session = open();
    await withOutsideVersion(session);
    await session.simulateExternal();
    await until(() => session.getState().versions[3] !== undefined, 'v3 from outside');
    const view = connectionsView(session.getState(), 'engine', 'answers');
    expect(view.state.text).toBe('v3 primită din afara site-ului');
    expect(view.action).toEqual({ label: 'Vezi v3 în Editing Room', version: 3 });
  });

  it('has nothing to open while every version came from the site', async () => {
    const session = open();
    await withFirstEdit(session);
    const view = connectionsView(session.getState(), 'engine', 'answers');
    expect(view.state).toEqual({ tone: 'neutral', text: 'Nicio versiune din afară încă' });
    expect(view.footer.title).toBe('Nicio versiune nu a venit încă din afara site-ului');
    expect(view.action).toEqual({ label: 'Vezi versiunea din afară', version: null });
    expect(view.real).toBe(
      'Motorul local răspunde. Site-ul nu vede dacă un client AI e conectat, doar versiunile pe care le salvează.',
    );
  });

  it('asks for a project when none is open', () => {
    const view = connectionsView(open().getState(), 'engine', 'answers');
    expect(view.footer).toEqual({
      title: 'Niciun proiect deschis',
      text: 'Deschide un proiect în Editing Room. O versiune salvată din afara site-ului apare apoi aici.',
    });
    expect(view.action.version).toBeNull();
  });

  it('does not say „fără să fie cerută din site” about a project made entirely outside', async () => {
    const session = open();
    await withFirstEdit(session);
    const view = connectionsView(madeOutside(session.getState()), 'engine', 'answers');
    expect(view.title).toBe('prj_7f3a');
    expect(view.state).toEqual({ tone: 'approved', text: 'Proiect făcut în afara site-ului' });
    expect(view.footer).toEqual({
      title: 'Proiectul a fost făcut în afara site-ului · v1 neaprobată',
      text: 'Toate versiunile lui au fost salvate din afară, de exemplu prin conector. Site-ul nu vede clientul care le-a trimis. Aprobarea rămâne la tine.',
    });
    expect(view.action).toEqual({ label: 'Vezi v1 în Editing Room', version: 1 });
    expect(view.real).toBe(
      'Motorul local răspunde. Proiectul deschis a fost făcut în afara site-ului, de exemplu prin conector.',
    );
    expect(JSON.stringify(view)).not.toContain('fără să fie cerută');
  });

  it('stays neutral while the engine is being asked', async () => {
    const session = open();
    await withFirstEdit(session);
    const view = connectionsView(session.getState(), 'engine', 'checking');
    expect(view.hint).toBe('Se verifică motorul local…');
    expect(view.state).toEqual({ tone: 'neutral', text: 'Se verifică motorul local' });
    expect(view.real).toBe('Se verifică dacă motorul local răspunde.');
  });

  it('says the engine does not answer and keeps the rest of the screen', () => {
    const view = connectionsView(open().getState(), 'engine', 'silent');
    expect(view.hint).toBe('Motorul local nu răspunde');
    expect(view.state).toEqual({ tone: 'error', text: 'Motorul local nu răspunde' });
    expect(view.footer.title).toBe('Motorul local nu răspunde');
    expect(view.action.version).toBeNull();
    expect(view.real).toBe('Motorul local nu răspunde, deci nicio versiune nouă nu poate ajunge aici.');
  });

  it('still opens a version it already has when the engine stops answering', async () => {
    const session = open();
    await withOutsideVersion(session);
    const view = connectionsView(session.getState(), 'engine', 'silent');
    expect(view.state.tone).toBe('error');
    expect(view.footer.title).toBe('v2 a apărut fără să fie cerută din site · neaprobată');
    expect(view.action).toEqual({ label: 'Vezi v2 în Editing Room', version: 2 });
  });

  it('never claims that a client is connected', async () => {
    const session = open();
    await withOutsideVersion(session);
    for (const engine of ['checking', 'answers', 'silent'] as const) {
      const text = JSON.stringify(connectionsView(session.getState(), 'engine', engine)).toLowerCase();
      expect(text).not.toMatch(/e conectat\b|este conectat|conectat la/);
    }
  });
});

describe('the check that the engine answers', () => {
  const engine = (listStyles: Api['listStyles']) => ({ mode: 'engine' as const, listStyles });

  it('asks no engine in examples mode', async () => {
    let asked = 0;
    const api = { mode: 'examples' as const, listStyles: async () => (asked++, []) };
    expect(await checkEngine(api)).toBe('none');
    expect(asked).toBe(0);
  });

  it('takes any answer to the list of styles as an engine that answers', async () => {
    expect(await checkEngine(engine(async () => []))).toBe('answers');
  });

  it('takes a failed request as an engine that does not answer', async () => {
    const down = async (): Promise<never> => {
      throw new ApiError(502, { code: 'ENGINE_UNAVAILABLE', message: 'Motorul nu răspunde.', retryable: true });
    };
    expect(await checkEngine(engine(down))).toBe('silent');
    expect(await checkEngine(engine(() => Promise.reject(new TypeError('Failed to fetch'))))).toBe('silent');
  });
});

describe('the lists on the card', () => {
  it('names what the connector can do and what it cannot, as Adrian listed them', () => {
    expect(can).toEqual([
      'Citi și răspunde în Brief',
      'Analiza referințe, cadre și sunet',
      'Salva tăieturi și revizii ca versiune nouă',
      'Importa un MP4 din inbox',
      'Crea o previzualizare locală în Blender',
      'Estima costuri în credite',
    ]);
    expect(cannot).toEqual(['Aproba o versiune', 'Exporta sau publica', 'Rula cod arbitrar pe calculatorul tău']);
  });
});
