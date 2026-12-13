import { useSyncExternalStore } from 'react';
import { api } from '../../data';
import { call, post } from '../../data/engineApi';
import type { Workspace } from '../../data/workspace';

export const desktop = api.mode === 'engine' && typeof location !== 'undefined' && location.protocol === 'gsd:' && location.host === 'app';

export const connectionLabel = {
  off: 'Codex oprit',
  checking: 'Se verifică sesiunea…',
  signedOut: 'Autentificare necesară',
  login: 'Continuă în browser…',
  ready: 'Codex conectat',
  changed: 'Cont schimbat',
  unsupported: 'Este necesar un cont ChatGPT',
  offline: 'Codex indisponibil',
};

export const phaseLabel = {
  working: 'Codex răspunde…',
  stopping: 'Se oprește…',
  stopped: 'Ai oprit răspunsul.',
  saving: 'Se salvează…',
  done: 'Răspuns salvat.',
  failed: 'Codex nu a finalizat răspunsul. Mesajul tău este salvat.',
  rejected: 'Propunerea nu a trecut verificarea. Proiectul a rămas neschimbat.',
  conflict: 'Răspuns nesalvat. Verifică mesajul și versiunea actuală.',
  uncertain: 'Conexiune întreruptă. Verifică istoricul înainte să reîncerci.',
};

export const activityLabel: Record<string, string> = {
  get_brief: 'Verifică etapele și materialele…', get_project: 'Verifică montajul…',
  get_preview: 'Verifică previzualizarea…', inspect_asset: 'Analizează materialul…',
  inspect_media: 'Verifică secvența…', transcribe_media: 'Transcrie local…',
  analyze_references: 'Compară referințele…', quote_higgsfield: 'Verifică estimarea…',
  reply_brief: 'Verifică propunerea…', propose_stage: 'Pregătește varianta…',
  propose_generation: 'Pregătește cererea de producție…',
};

type Permission = { id: string } & (
  { kind: 'media'; aliases: string[]; version: number | null } | { kind: 'quote'; model: string }
);

interface Status {
  state: keyof typeof connectionLabel;
  model: string | null;
  effort: string | null;
  models: { id: string; label: string; efforts: string[] }[];
  run: { project: string; message: string; id: string; phase: keyof typeof phaseLabel; text: string;
    activity?: string; permission?: Permission; reason?: string } | null;
}

type Action = 'connect' | 'login' | 'disconnect' | 'model' | 'turn' | 'stop' | 'permission';
interface View extends Status {
  busy: boolean;
  error: string | null;
}

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout>;
let sequence = 0;
let view: View = { state: 'checking', model: null, effort: null, models: [], run: null, busy: false, error: null };

function update(patch: Partial<View>) {
  view = { ...view, ...patch };
  listeners.forEach((listen) => listen());
}

function active(run: Status['run']) {
  return !!run && ['working', 'stopping', 'saving'].includes(run.phase);
}

// Subscribe only in the Mac app. A new component or a restart always starts with
// a read. No polling path can initiate a turn or repeat a failed write.
async function request(action?: Action, body: object = {}) {
  if (!desktop || view.busy) return;
  const current = ++sequence;
  clearTimeout(timer);
  if (action) update({ busy: true, error: null });
  try {
    const status = action ? await post<Status>('/codex/' + action, body) : await call<Status>('/codex/status');
    if (current !== sequence) return;
    update({ ...status, busy: false, error: action || view.error === unavailable ? null : view.error });
  } catch {
    if (current !== sequence) return;
    update({ busy: false, error: action ? 'Verifică istoricul. Acțiunea nu a fost repetată.' : unavailable });
  } finally {
    if (current === sequence && listeners.size) {
      const frequently = active(view.run) || view.state === 'checking' || view.state === 'login';
      timer = setTimeout(() => void request(), frequently ? 200 : 2000);
    }
  }
}

const unavailable = 'Starea Codex nu este disponibilă.';
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) void request();
  return () => {
    listeners.delete(listener);
    if (!listeners.size) clearTimeout(timer);
  };
}
const snapshot = () => view;

export function useCodex() {
  const state = useSyncExternalStore(subscribe, snapshot, snapshot);
  return {
    ...state, desktop, active: active(state.run),
    ready: desktop && state.state === 'ready', action: request,
    turn: (ws: Workspace, message: string, analyzeImages = false) => request('turn', {
      project: ws.project_id, revision: ws.revision, message, analyzeImages,
    }),
  };
}
