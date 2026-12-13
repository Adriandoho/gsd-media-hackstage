import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { connectionLabel, useCodex } from '../shared/useCodex';

export function CodexConnection() {
  const codex = useCodex();
  if (!codex.desktop) return null;
  const { state, ready, action, busy, active } = codex;
  const waiting = state === 'checking' || state === 'login';
  return (
    <section aria-label="Codex" className="flex shrink-0 flex-col gap-3 rounded-lg border border-border-subtle bg-bg-surface p-5">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="t-display text-text-primary">Codex</h2>
        <Badge tone={ready ? 'approved' : waiting ? 'working' : 'neutral'}>{connectionLabel[state]}</Badge>
      </div>
      <p className="t-body text-text-secondary">
        Discută direct în Brief, în AI Studio și Editing Room. Fiecare proiect are propria conversație.
        Codex poate pregăti etape, variante și versiuni de montaj. Tu alegi sursa, aprobi și exporți.
        Pentru imagini, video și voce, conectează și Higgsfield.
      </p>
      <p className="t-label text-text-muted">
        Mesajul ales, etapele, datele de montaj, identificatorii și duratele materialelor ajung la OpenAI.
        Pentru cadre, sunet, transcrieri și analiza referințelor îți cerem acordul în Brief.
        Răspunsurile folosesc limita sau creditele contului tău ChatGPT.
      </p>
      {state === 'offline' && <p className="t-label text-status-error">Verifică instalarea Codex CLI, profilul și conexiunea, apoi reconectează.</p>}
      {state === 'unsupported' && <p className="t-label text-text-secondary">Alege autentificarea cu ChatGPT în Codex CLI. GSD nu folosește chei API.</p>}
      {state === 'changed' && <p className="t-label text-text-secondary">Reconectează-te pentru a folosi contul actual. Conversațiile Codex sunt separate pe cont.</p>}
      {codex.error && <p role="alert" className="t-label text-status-error">{codex.error}</p>}
      <div className="flex flex-wrap items-center gap-3">
        {ready && <label className="flex items-center gap-2 t-label text-text-secondary">
          Model
          <select aria-label="Model Codex" value={codex.model ?? ''} disabled={busy || active}
            className="h-9 max-w-56 rounded-md border border-border-default bg-bg-raised px-2 text-text-primary"
            onChange={(event) => void action('model', { model: event.target.value })}>
            {codex.models.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>}
        {!ready && !waiting && <Button disabled={busy} onClick={() => void action(state === 'signedOut' ? 'login' : 'connect')}>
          {state === 'signedOut' ? 'Autentifică-te cu ChatGPT' : state === 'off' ? 'Conectează Codex' : 'Reconectează Codex'}
        </Button>}
        {state !== 'off' && <Button variant="secondary" disabled={busy || active} onClick={() => void action('disconnect')}>
          {ready ? 'Deconectează din GSD' : 'Renunță'}
        </Button>}
      </div>
      <p className="t-label text-text-muted">{ready
        ? 'Deconectarea din GSD păstrează sesiunea din Codex CLI.'
        : 'GSD verifică sesiunea Codex CLI de pe acest Mac. Dacă e nevoie, te poți autentifica în browser.'}</p>
    </section>
  );
}
