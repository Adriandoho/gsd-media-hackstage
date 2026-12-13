// What the Connections screen says, worked out from the Editing Room session,
// the data mode and one check that the local engine answers.
//
// The site cannot know whether an AI client is connected to the GSD MCP server:
// the server talks to the client over stdio and no route reports it. So the
// screen never says "connected". It says only what the site can see: that the
// engine answers over HTTP, and that a version was saved which the site did not
// ask for. No account is connected from here and nothing is sent.

import type { BadgeTone } from '../../components/Badge';
import type { Api } from '../../data/api';
import { projectTitle } from '../../lib/project';
import type { EditingSession, SessionState } from '../editing/session';

export type Mode = EditingSession['mode'];

/**
 * Whether the local engine answers. `none` in examples mode, where no engine
 * is asked. `checking` until the one request made on entering the screen ends.
 */
export type Engine = 'none' | 'checking' | 'answers' | 'silent';

/** The part of the session the screen reads. */
export type ConnectionsState = Pick<SessionState, 'source' | 'project' | 'versions'>;

export interface Label {
  tone: BadgeTone;
  text: string;
}

/**
 * What the GSD MCP server lets a client do and what it does not, from the
 * engine's own guide (engine/README.md, "Edit through MCP" and "Production
 * through MCP") as Adrian listed it on issue #1 on 12 Dec 2026 for A03.4c.
 * Kept here, in one place, so a change to the server is one edit.
 */
export const can: string[] = [
  'Citi și răspunde în Brief',
  'Analiza referințe, cadre și sunet',
  'Salva tăieturi și revizii ca versiune nouă',
  'Importa un MP4 din inbox',
  'Crea o previzualizare locală în Blender',
  'Estima costuri în credite',
];

export const cannot: string[] = ['Aproba o versiune', 'Exporta sau publica', 'Rula cod arbitrar pe calculatorul tău'];

export const texts = {
  what: 'Clientul tău AI se conectează la GSD pe acest calculator și lucrează pe același proiect și pe același istoric de versiuni ca site-ul.',
  media:
    'Clientul poate trimite cadre și sunet către furnizorul modelului său. Folosește doar materiale pe care ai voie să le trimiți.',
  notAsked: ['Parola sau contul abonamentului tău AI. Clientul tău se conectează la GSD, nu invers.'],
  where: [
    'Conectorul rulează doar pe acest calculator. Nu are port public și nu folosește nicio cheie.',
    'Doar o editare creează o versiune. Un răspuns în Brief poate propune pași sau cere detalii.',
  ],
};

export interface ConnectionsView {
  /** The title in the header, by the rule the other rooms use. */
  title: string;
  /** True in examples mode: the header carries the sample data label. */
  simulated: boolean;
  /** The line at the right of the header. */
  hint: string;
  /** The label beside „GSD MCP”. */
  state: Label;
  /** The two lines at the bottom of the card. */
  footer: { title: string; text: string };
  /** The button beside them. Without a version there is nothing to open, so it is disabled. */
  action: { label: string; version: number | null };
  /** The paragraph under „Ce e real acum”. */
  real: string;
}

/** The newest version the site did not ask for, or null when every version came from the site. */
interface Outside {
  version: number;
  approved: boolean;
  /** True when every version came from outside: the project itself was made there, for example an MCP import. */
  whole: boolean;
}

function outside(state: ConnectionsState): Outside | null {
  const entries = Object.values(state.versions);
  const external = entries.filter((entry) => entry.origin === 'external').map((entry) => entry.edit.version);
  if (external.length === 0) return null;
  const version = Math.max(...external);
  return {
    version,
    approved: state.project?.approved_version === version,
    whole: external.length === entries.length,
  };
}

const NOT_YET = 'Vezi versiunea din afară';
const approval = (found: Outside) => (found.approved ? 'aprobată' : 'neaprobată');

/** Examples mode. No engine runs, so the only version from outside is the one the „Simulări” menu makes. */
function onExamples(found: Outside | null): Pick<ConnectionsView, 'hint' | 'state' | 'footer' | 'action' | 'real'> {
  const base = {
    hint: 'Mod exemple · niciun motor pornit',
    state: { tone: 'working', text: 'Indisponibil în modul exemple' } as Label,
  };
  if (!found) {
    return {
      ...base,
      footer: {
        title: 'Conectorul are nevoie de motorul local',
        text: 'În modul exemple nu rulează niciun motor, deci un client AI nu are la ce să se conecteze. Versiunile din afară sunt simulate în Editing Room.',
      },
      action: { label: NOT_YET, version: null },
      real: 'Nimic nu e conectat. Ecranul rulează pe date de exemplu.',
    };
  }
  return {
    ...base,
    footer: {
      title: `Simulare: v${found.version} a fost salvată ca din afara site-ului · ${approval(found)}`,
      text: 'În modul exemple nu rulează niciun motor. Versiunea vine din meniul „Simulări” din Editing Room, nu de la un client AI.',
    },
    action: { label: `Vezi v${found.version} în Editing Room`, version: found.version },
    real: `Nimic nu e conectat. Versiunea v${found.version} din afară e o simulare din Editing Room.`,
  };
}

/** The version from outside, in words that stay true for a project made entirely outside the site. */
function versionLines(found: Outside): Pick<ConnectionsView, 'footer' | 'action'> & { label: string; real: string } {
  const action = { label: `Vezi v${found.version} în Editing Room`, version: found.version };
  if (found.whole) {
    return {
      label: 'Proiect făcut în afara site-ului',
      footer: {
        title: `Proiectul a fost făcut în afara site-ului · v${found.version} ${approval(found)}`,
        text: `Toate versiunile lui au fost salvate din afară, de exemplu prin conector. Site-ul nu vede clientul care le-a trimis. ${
          found.approved ? 'Aprobarea ai dat-o tu, în site.' : 'Aprobarea rămâne la tine.'
        }`,
      },
      action,
      real: 'Proiectul deschis a fost făcut în afara site-ului, de exemplu prin conector.',
    };
  }
  return {
    label: `v${found.version} primită din afara site-ului`,
    footer: {
      title: `v${found.version} a apărut fără să fie cerută din site · ${approval(found)}`,
      text: `Site-ul vede versiunea nouă, nu și clientul care a trimis-o. ${
        found.approved ? 'Aprobarea ai dat-o tu, în site.' : 'Aprobarea rămâne la tine.'
      }`,
    },
    action,
    real: `Versiunea v${found.version} a venit din afara site-ului, de exemplu prin conector.`,
  };
}

/** Engine mode. What is said about the engine follows the check, and what is said about versions follows the session. */
function onEngine(
  state: ConnectionsState,
  engine: Engine,
  found: Outside | null,
): Pick<ConnectionsView, 'hint' | 'state' | 'footer' | 'action' | 'real'> {
  const lines = found ? versionLines(found) : null;
  const waiting = {
    footer: state.project
      ? {
          title: 'Nicio versiune nu a venit încă din afara site-ului',
          text: 'Când un client salvează o revizie prin conector, versiunea apare aici și în Editing Room. Site-ul vede versiunea, nu și clientul.',
        }
      : {
          title: 'Niciun proiect deschis',
          text: 'Deschide un proiect în Editing Room. O versiune salvată din afara site-ului apare apoi aici.',
        },
    action: { label: NOT_YET, version: null },
  };
  if (engine === 'silent') {
    return {
      hint: 'Motorul local nu răspunde',
      state: { tone: 'error', text: 'Motorul local nu răspunde' },
      footer: lines?.footer ?? {
        title: 'Motorul local nu răspunde',
        text: 'Pornește motorul pe acest calculator, apoi intră din nou pe această pagină. Conectorul lucrează pe proiectele păstrate de motor.',
      },
      action: lines?.action ?? waiting.action,
      real: `Motorul local nu răspunde, deci nicio versiune nouă nu poate ajunge aici.${lines ? ` ${lines.real}` : ''}`,
    };
  }
  if (engine !== 'answers') {
    return {
      hint: 'Se verifică motorul local…',
      state: { tone: 'neutral', text: 'Se verifică motorul local' },
      footer: lines?.footer ?? waiting.footer,
      action: lines?.action ?? waiting.action,
      real: `Se verifică dacă motorul local răspunde.${lines ? ` ${lines.real}` : ''}`,
    };
  }
  return {
    hint: 'Motorul local răspunde pe acest calculator',
    state: lines ? { tone: 'approved', text: lines.label } : { tone: 'neutral', text: 'Nicio versiune din afară încă' },
    footer: lines?.footer ?? waiting.footer,
    action: lines?.action ?? waiting.action,
    real: lines
      ? `Motorul local răspunde. ${lines.real}`
      : 'Motorul local răspunde. Site-ul nu vede dacă un client AI e conectat, doar versiunile pe care le salvează.',
  };
}

/** Everything the screen writes that depends on the session, the data mode and the engine. */
export function connectionsView(state: ConnectionsState, mode: Mode, engine: Engine): ConnectionsView {
  const found = outside(state);
  return {
    title: projectTitle(state.source),
    simulated: mode === 'examples',
    ...(mode === 'examples' ? onExamples(found) : onEngine(state, engine, found)),
  };
}

/**
 * Asks the engine for something it already offers, the list of styles
 * (GET /api/styles), to learn whether it answers. It says nothing about an
 * AI client: only that the engine's HTTP side is up. No engine is asked in
 * examples mode.
 */
export async function checkEngine(api: Pick<Api, 'mode' | 'listStyles'>): Promise<Engine> {
  if (api.mode !== 'engine') return 'none';
  try {
    await api.listStyles();
    return 'answers';
  } catch {
    return 'silent';
  }
}
