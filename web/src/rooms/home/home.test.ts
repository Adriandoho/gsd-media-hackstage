import { describe, expect, it } from 'vitest';
import { ApiError, type Api } from '../../data/api';
import { exampleRevise, exampleStyle } from '../../data/examples';
import { createMockApi } from '../../data/mockApi';
import { createEditingSession, previewReady, type EditingSession } from '../editing/session';
import { homeView, legend, shortClock, startProject, type HomeState } from './home';

const open = (api: Api = createMockApi({ delay: 0 })) => createEditingSession(api, { jobPollMs: 1, projectPollMs: 60_000 });
const clip = (name: string) => new File(['x'], name, { type: 'video/mp4' });

async function until(check: () => boolean, what: string) {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > 2000) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

async function withFirstEdit(session: EditingSession, file: File | null = null) {
  await session.pickSource(file);
  await session.createFirstEdit();
  await until(() => previewReady(session.getState(), 1), 'preview v1');
}

/** The state of contract/examples/project.json: v1 approved, v2 newer and not approved. */
async function fixtureProject(session: EditingSession) {
  await withFirstEdit(session);
  await session.approveHead();
  await session.send(exampleRevise.request);
  await until(() => session.getState().project?.head_version === 2, 'v2');
}

/** The example with other version numbers, for the wording of each case. */
function withProject(state: HomeState, head: number | null, approved: number | null, count: number): HomeState {
  const versions = Array.from({ length: count }, (_, index) => index + 1);
  return { ...state, project: { ...state.project!, head_version: head, approved_version: approved, versions } };
}

describe('the home screen without a project', () => {
  it('offers a Brief or a source', () => {
    const view = homeView(open().getState(), 'examples');
    expect(view.title).toBe('Niciun proiect deschis');
    expect(view.hint).toBe('Începe cu o idee sau un clip');
    expect(view.project).toBeNull();
    expect(view.start.meta).toBe('Scrie ideea în AI Studio sau alege un clip pentru Editing Room.');
    expect(view.start.note).toBe('Clipul rămâne în browser. Până la primul montaj nu există nicio versiune.');
    expect(view.listNote).toBe(
      'Niciun proiect în această sesiune. După primul mesaj sau material, proiectul apare aici și rămâne selectat în toate camerele.',
    );
    expect(view.canChangeProject).toBe(true);
  });

  it('explains how to start with an idea or a clip', () => {
    const rooms = homeView(open().getState(), 'examples').rooms;
    expect(rooms.map((room) => room.to)).toEqual(['/studio', '/editing']);
    const [studio, editing] = rooms;
    expect(editing.text).toBe('Montaj, versiuni, comparație, aprobare și export. Începe cu un clip.');
    expect(studio.text).toBe('Descrie ideea în Brief, adaugă referințe și alege o variantă pentru montaj.');
  });
});

describe('the home screen with the example project', () => {
  it('keeps a project with an idea and no file visible', () => {
    const state = open().getState();
    const project = { project_id: 'brief', head_version: null, approved_version: null, versions: [] };
    expect(homeView({ ...state, project }, 'engine').project?.thumbLabel).toBe('fără clip');
  });

  it('shows v2 in work and v1 approved, as in the frame', async () => {
    const session = open();
    await fixtureProject(session);
    const view = homeView(session.getState(), 'examples');
    expect(view.title).toBe('Proiect de exemplu');
    expect(view.hint).toBe('Proiectul deschis rămâne selectat în toate camerele');
    expect(view.modeLabel).toEqual({ tone: 'working', text: 'Simulare · date de exemplu' });
    expect(view.project).toMatchObject({
      title: 'Proiect de exemplu',
      ratio: 9 / 16,
      thumbLabel: '9:16 · 0:08',
      meta: `Stil „${exampleStyle.name}” · clip vertical de 8 secunde`,
      labels: [
        { tone: 'working', text: 'v2 · în lucru' },
        { tone: 'approved', text: 'v1 · aprobată' },
        { tone: 'neutral', text: '2 versiuni' },
      ],
      note: 'Exportul pleacă din versiunea aprobată, v1. Aprobă v2 ca să o poți exporta.',
      listLine: 'v2 în lucru · v1 aprobată',
    });
    expect(view.listNote).toBe(
      'Vezi proiectul deschis în această sesiune. Lista proiectelor mai vechi nu este disponibilă încă.',
    );
  });

  it('names the two rooms with their labels and buttons', async () => {
    const session = open();
    await fixtureProject(session);
    expect(homeView(session.getState(), 'examples').rooms).toEqual([
      {
        to: '/studio',
        name: 'AI Studio',
        text: 'Descrie ideea în Brief, adaugă referințe și alege o variantă pentru montaj.',
        label: { tone: 'neutral', text: 'Brief și referințe' },
        action: 'Deschide AI Studio',
      },
      {
        to: '/editing',
        name: 'Editing Room',
        text: 'Montaj, versiuni, comparație, aprobare și export pentru proiectul deschis.',
        label: { tone: 'working', text: 'Simulare în browser' },
        action: 'Deschide Editing Room',
      },
    ]);
  });

});

describe('the versions of the open project', () => {
  it('has no version labels before the first edit and sends the creator to Editing Room', async () => {
    const session = open();
    await session.pickSource(null);
    const project = homeView(session.getState(), 'examples').project!;
    expect(project.labels).toEqual([]);
    expect(project.meta).toBe('Clip vertical de 8 secunde · niciun montaj încă');
    expect(project.note).toBe('Sursa este intactă. Scrie în Brief ce vrei să editezi.');
    expect(project.listLine).toBe('niciun montaj încă');
  });

  it('asks for an approval while the only version is not approved', async () => {
    const session = open();
    await withFirstEdit(session);
    const project = homeView(session.getState(), 'examples').project!;
    expect(project.labels).toEqual([
      { tone: 'working', text: 'v1 · în lucru' },
      { tone: 'neutral', text: '1 versiune' },
    ]);
    expect(project.note).toBe('Nicio versiune aprobată încă. Aprobă v1 ca să o poți exporta.');
    expect(project.listLine).toBe('v1 în lucru');
  });

  it('says only where the export starts when the newest version is the approved one', async () => {
    const session = open();
    await withFirstEdit(session);
    await session.approveHead();
    const project = homeView(session.getState(), 'examples').project!;
    expect(project.labels).toEqual([
      { tone: 'approved', text: 'v1 · aprobată' },
      { tone: 'neutral', text: '1 versiune' },
    ]);
    expect(project.note).toBe('Exportul pleacă din versiunea aprobată, v1.');
    expect(project.listLine).toBe('v1 aprobată');
  });

  it('counts the versions the way Romanian does', async () => {
    const session = open();
    await withFirstEdit(session);
    const state = session.getState();
    const count = (versions: number) => homeView(withProject(state, versions, 1, versions), 'examples').project!.labels.at(-1)!.text;
    expect(count(3)).toBe('3 versiuni');
    expect(count(19)).toBe('19 versiuni');
    expect(count(20)).toBe('20 de versiuni');
    expect(count(101)).toBe('101 versiuni');
  });
});

describe('the clip of the open project', () => {
  it('takes the title, the shape and the length of a picked file', async () => {
    const session = open();
    await session.pickSource(clip('03-wick.mp4'));
    // Examples mode: nothing is said about the length until the browser has read the file.
    const before = homeView(session.getState(), 'examples').project!;
    expect(before.title).toBe('03-wick');
    expect(before.thumbLabel).toBe('9:16');
    expect(before.meta).toBe('Clip vertical · niciun montaj încă');

    session.noteSourceLength(22);
    const after = homeView(session.getState(), 'examples', 2048 / 858).project!;
    expect(after.ratio).toBeCloseTo(2.387, 3);
    expect(after.thumbLabel).toBe('2.39:1 · 0:22');
    expect(after.meta).toBe('Clip panoramic de 22 de secunde · niciun montaj încă');
  });

  it('names the other shapes and lengths', async () => {
    const session = open();
    await session.pickSource(clip('clip.mp4'));
    const meta = (ratio: number, seconds: number) => {
      session.noteSourceLength(seconds);
      return homeView(session.getState(), 'examples', ratio).project!.meta;
    };
    expect(meta(16 / 9, 13.04)).toBe('Clip orizontal de 13 secunde · niciun montaj încă');
    expect(meta(1, 1.2)).toBe('Clip pătrat de o secundă · niciun montaj încă');
    expect(meta(9 / 16, 0.3)).toBe('Clip vertical sub o secundă · niciun montaj încă');
    expect(meta(9 / 16, 120)).toBe('Clip vertical de 120 de secunde · niciun montaj încă');
  });

  it('falls back to the shape of the newest edit when the file has not been read', async () => {
    const session = open();
    await withFirstEdit(session);
    const state = session.getState();
    const wide: HomeState = {
      ...state,
      versions: { 1: { ...state.versions[1], edit: { ...state.versions[1].edit, aspect: '2.39:1' as never } } },
    };
    expect(homeView(wide, 'examples').project).toMatchObject({ ratio: 2.39, thumbLabel: '2.39:1 · 0:08' });
  });

  it('writes whole seconds on the thumbnail', () => {
    expect(shortClock(8)).toBe('0:08');
    expect(shortClock(83.4)).toBe('1:23');
    expect(shortClock(59.6)).toBe('1:00');
  });
});

describe('the home screen with the local engine', () => {
  it('drops the sample data label and says the engine renders', () => {
    const view = homeView(open().getState(), 'engine');
    expect(view.modeLabel).toEqual({ tone: 'neutral', text: 'Motor local' });
    expect(view.rooms.find((room) => room.to === '/editing')?.label).toEqual({ tone: 'neutral', text: 'Motor local' });
    expect(view.start.note).toBe(
      'Clipul ajunge doar la motorul de pe acest calculator. Până la primul montaj nu există nicio versiune.',
    );
  });

  it('shows a project opened from a link by its ID, without a length', async () => {
    const session = open();
    await withFirstEdit(session);
    const state = session.getState();
    // What the session holds after #/editing?project=<id>: the ID as the name and no figures about the clip.
    const linked: HomeState = {
      ...state,
      source: { name: 'prj_7f3a', url: '/api/media/asset_001' },
      clip: { assetId: 'asset_001', durationS: null, hasWords: null },
    };
    const project = homeView(linked, 'engine', 1289 / 540).project!;
    expect(project.title).toBe('prj_7f3a');
    expect(project.thumbLabel).toBe('2.39:1');
    expect(project.meta).toBe(`Stil „${exampleStyle.name}” · clip panoramic`);
  });

  it('names the style by its ID when the engine no longer lists it', async () => {
    const session = open();
    await withFirstEdit(session);
    const project = homeView({ ...session.getState(), styles: [] }, 'engine').project!;
    expect(project.meta).toBe(`Stil „${exampleStyle.id}” · clip vertical de 8 secunde`);
  });
});

describe('„Alege un clip” and „Proiect nou”', () => {
  it('opens the file as the source of a new project', async () => {
    const session = open();
    expect(await startProject(session, clip('ceas.mp4'))).toBe('opened');
    const state = session.getState();
    expect(state.source?.name).toBe('ceas.mp4');
    expect(state.project?.head_version).toBeNull();
    expect(homeView(state, 'examples').title).toBe('ceas');
  });

  it('replaces the project that was open, with its versions', async () => {
    const session = open();
    await fixtureProject(session);
    expect(await startProject(session, clip('altul.mp4'))).toBe('opened');
    const state = session.getState();
    expect(state.source?.name).toBe('altul.mp4');
    expect(state.versions).toEqual({});
    expect(homeView(state, 'examples').project?.labels).toEqual([]);
  });

  it('reports a refused upload and keeps the project that was open', async () => {
    const api = createMockApi({ delay: 0 });
    const session = open(api);
    await withFirstEdit(session);
    api.upload = async (): Promise<never> => {
      throw new ApiError(415, { code: 'UNSUPPORTED_MEDIA', message: 'Fișierul nu este un MP4 valid.', retryable: false });
    };
    expect(await startProject(session, clip('stricat.mp4'))).toBe('refused');
    const state = session.getState();
    expect(state.project?.head_version).toBe(1);
    expect(state.thread.at(-1)).toMatchObject({ kind: 'error', text: 'Fișierul nu este un MP4 valid.' });
  });

  it('sends nothing while Editing Room is busy, and the screen says the project cannot change', async () => {
    const session = open(createMockApi({ delay: 20 }));
    const first = session.pickSource(clip('primul.mp4'));
    expect(session.getState().busy).toBe('upload');
    expect(homeView(session.getState(), 'examples').canChangeProject).toBe(false);
    expect(await startProject(session, clip('al-doilea.mp4'))).toBe('busy');
    await first;
    expect(session.getState().source?.name).toBe('primul.mp4');
    expect(homeView(session.getState(), 'examples').canChangeProject).toBe(true);
  });
});

describe('the legend of the labels', () => {
  it('explains the three labels the rooms use', () => {
    expect(legend.map((item) => item.label.text)).toEqual(['Simulare', 'Pregătit anterior', 'Generat cu AI']);
    expect(legend[2]).toEqual({
      label: { tone: 'ai', text: 'Generat cu AI' },
      text: 'Conținut generat sau modificat cu AI. Eticheta rămâne și la export.',
    });
  });
});
