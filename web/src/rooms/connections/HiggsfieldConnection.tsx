import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { useHiggsfield } from '../shared/useHiggsfield';

const labels = {
  missing: 'CLI indisponibil',
  off: 'Deconectat',
  linked: 'Conectare salvată',
  ready: 'Higgsfield conectat',
};

export function HiggsfieldConnection() {
  const { data, connected, pending, error, refresh } = useHiggsfield();
  const waiting = pending === 'login' ? 'Continuă în browser…' : 'Se verifică sesiunea…';
  return (
    <>
      <section aria-label="Higgsfield" className="flex shrink-0 flex-col gap-3 rounded-lg border border-border-subtle bg-bg-surface p-5">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="t-display text-text-primary">Higgsfield</h2>
          <Badge tone={pending ? 'working' : data?.state === 'ready' ? 'approved' : 'neutral'}>
            {pending ? waiting : data ? labels[data.state] : 'Se verifică instalarea…'}
          </Badge>
        </div>
        <p className="t-body text-text-secondary">
          Generează imagini, video și voce direct în AI Studio cu creditele tale Higgsfield.
          Alege între una și patru imagini, o voce sau un clip. Când apeși „Generează”, autorizezi
          trimiterea promptului și a referințelor în limita bugetului afișat. Rezultatele apar automat în Brief.
        </p>
        {data?.account && <p className="t-label text-text-primary">{data.account} · Spațiu de facturare · {data.workspace}</p>}
        {data?.state === 'missing' && <p className="t-label text-status-error">Instalează Higgsfield CLI pe acest Mac și redeschide GSD Media.</p>}
        {error && <p role="alert" className="t-label text-status-error">{error}</p>}
        <div className="flex flex-wrap gap-2">
          {data?.state !== 'missing' && <Button disabled={!!pending} onClick={() => void refresh('connect')}>
            {connected ? 'Verifică sesiunea Higgsfield' : 'Conectează Higgsfield'}
          </Button>}
          {connected ? (
            <Button variant="secondary" disabled={!!pending} onClick={() => void refresh('disconnect')}>Deconectează Higgsfield din GSD</Button>
          ) : data?.state === 'off' && (error || pending === 'login') && (
            <Button variant="secondary" disabled={!!pending} onClick={() => void refresh('login')}>Autentifică-te cu Higgsfield</Button>
          )}
        </div>
        <p className="t-label text-text-muted">
          GSD folosește sesiunea Higgsfield CLI de pe Mac. Deconectarea păstrează sesiunea CLI și generările deja pornite.
        </p>
      </section>
      {data && <section aria-label="Blender" className="flex shrink-0 flex-wrap items-center gap-3 rounded-lg border border-border-subtle bg-bg-surface p-5">
        <h2 className="t-display text-text-primary">Blender</h2>
        <Badge tone={data.blender ? 'approved' : 'neutral'}>{data.blender ? 'Disponibil local' : 'Indisponibil'}</Badge>
        <p className="t-label text-text-muted">Studii de mișcare pe Mac, fără credite.</p>
      </section>}
    </>
  );
}
