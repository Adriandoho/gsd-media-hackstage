import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Button } from '../../components/Button';
import { post } from '../../data/engineApi';
import { localProjects, type Generation } from '../../data/workspace';
import { useHiggsfield } from '../shared/useHiggsfield';
import type { useWorkspace } from '../shared/useWorkspace';

type Studio = Pick<ReturnType<typeof useWorkspace>, 'data' | 'busy' | 'decide' | 'higgsfield'>;
type Voice = { id: string; name: string };
export const priceLabel = (value: number) =>
  value.toLocaleString('ro-RO', { maximumSignificantDigits: 15 }) + (value === 1 ? ' credit' : ' credite');

export function HiggsfieldActions({ ws, job }: { ws: Studio; job: Generation }) {
  const { connected, data, refresh } = useHiggsfield();
  const [voices, setVoices] = useState<Voice[]>();
  const [voice, setVoice] = useState('');
  const [waiting, setWaiting] = useState('');
  const [error, setError] = useState('');
  const [amount, setAmount] = useState(job.suggested_count ?? 1);
  const [retry, setRetry] = useState(0);
  const [estimate, setEstimate] = useState<{ key: string; totals: number[] }>();
  const busy = ws.busy || !!waiting;
  const quoted = job.connector && job.status === 'quoted' && job.estimated_credits !== undefined;
  const preparing = !quoted && ['permission', 'quoted', 'approved'].includes(job.status);
  const running = job.status === 'running';
  const image = job.kind !== 'voice' && job.kind !== 'video';
  const count = quoted ? job.batch_count ?? 1 : amount;
  const project = ws.data;
  const canEstimate = connected && preparing && (job.kind !== 'voice' || !!voice);
  const key = [job.id, voice, retry].join('/');
  const price = quoted ? job.estimated_credits : estimate?.key === key ? estimate.totals[count - 1] : undefined;

  useEffect(() => {
    if (!project || !canEstimate) {
      setEstimate(undefined);
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      setError('');
      // Only a synthetic prompt and the settings are priced before consent.
      void localProjects.estimate(project, job.id, voice || undefined).then((result) => {
        if (current) { setEstimate({ key, ...result }); void refresh(); }
      }).catch((cause) => {
        if (current) setError(cause instanceof Error ? cause.message : 'Estimare indisponibilă.');
      });
    }, 100);
    return () => { current = false; clearTimeout(timer); };
  }, [canEstimate, project?.project_id, job.id, key]);

  async function loadVoices() {
    setWaiting('Se încarcă vocile…');
    setError('');
    try {
      const presets = await post<Voice[]>('/api/higgsfield/voices', {});
      if (!presets.length) setError('Nu sunt disponibile voci presetate.');
      setVoices(presets);
    } catch { setError('Verifică sesiunea și vocile disponibile în Higgsfield.'); }
    finally { setWaiting(''); }
  }

  async function generate() {
    if (busy || price === undefined) return;
    setWaiting('Se verifică prețul și se pornește generarea…');
    try {
      await ws.higgsfield(job.id, quoted ? { action: 'submit', credits: price }
        : { action: 'generate', credits: price, count, voice_id: voice || undefined });
    } finally { setWaiting(''); void refresh(); }
  }

  return (
    <div className="space-y-2">
      {preparing && image && <div role="group" aria-label="Număr de imagini" className="flex flex-wrap items-center gap-1">
        <span className="mr-2 text-text-primary">{job.kind === 'portrait' ? 'Câte portrete?' : 'Câte imagini?'}</span>
        {[1, 2, 3, 4].map((n) => <button key={n} type="button" aria-pressed={count === n} disabled={busy}
          onClick={() => setAmount(n)} className={`size-8 rounded-md border t-body-strong ${count === n
            ? 'border-accent-default bg-accent-soft text-accent-text' : 'border-border-subtle bg-bg-surface hover:bg-bg-hover'}`}>{n}</button>)}
      </div>}
      {preparing && job.kind === 'voice' && connected && (voices?.length ? (
        <label className="flex items-center gap-2">Voce
          <select className="h-9 min-w-0 flex-1 rounded-md bg-bg-surface px-2 text-text-primary"
            aria-label="Voce Higgsfield" value={voice} onChange={(event) => setVoice(event.target.value)} disabled={busy}>
            <option value="">Alege o voce</option>
            {voices.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
          </select>
        </label>
      ) : <Button variant="secondary" disabled={busy} onClick={() => void loadVoices()}>Încarcă vocile disponibile</Button>)}
      {preparing && <p>Prin generare permiți trimiterea promptului{job.references.length ? ' și a materialelor enumerate' : ''} la Higgsfield. Dacă prețul depășește totalul afișat, ne oprim.</p>}
      {data?.account && (preparing || quoted) && <p>Higgsfield · {data.account} · {data.workspace}</p>}
      {job.price_changed && quoted && <p role="status" className="text-status-working">Prețul s-a schimbat. Generarea nu a pornit.</p>}
      {(preparing || quoted) && price !== undefined && <p className="t-body-strong text-text-primary">
        {quoted ? 'Total reverificat' : 'Total estimat'} · {priceLabel(price)}{count > 1 && ' pentru ' + count + ' imagini'}
      </p>}
      {canEstimate && !error && price === undefined && <p role="status">Se estimează costul fără fișiere…</p>}
      {job.status === 'pricing' && <p>Verificăm prețul exact. Dacă verificarea a fost întreruptă, cere o propunere nouă.</p>}
      {job.status === 'claimed' && <p>Trimitere neconfirmată. Verifică operațiunile din Higgsfield înainte de orice altă cerere.</p>}
      {running && <p role="status">Generare în curs. Rezultatul apare automat aici.</p>}
      {job.failure === 'quote' && <p>Preț indisponibil. Generarea nu a pornit.</p>}
      {job.failure === 'skipped' && <p>Generarea nu a fost trimisă.</p>}
      {waiting && <p role="status">{waiting}</p>}
      {error && <p role="alert" className="text-status-error">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {(preparing || quoted || running) && !connected && <Link className="self-center text-accent-text hover:underline" to="/conexiuni">Conectează Higgsfield</Link>}
        {canEstimate && error && <Button variant="secondary" disabled={busy} onClick={() => setRetry(retry + 1)}>Reîncarcă estimarea</Button>}
        {connected && (preparing || quoted) && <Button disabled={busy || price === undefined} onClick={() => void generate()}>
          {image ? `Generează ${count === 1 ? 'o imagine' : count + ' imagini'}` : job.kind === 'voice' ? 'Generează vocea' : 'Generează clipul'}
        </Button>}
        {(preparing || quoted || job.status === 'pricing') && <Button variant="secondary" disabled={busy}
          onClick={() => void ws.decide(job.id, 'decline')}>Refuză</Button>}
      </div>
    </div>
  );
}
