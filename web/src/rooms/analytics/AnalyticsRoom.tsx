import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import {
  analyticsExample,
  compare,
  completionRate,
  formatCount,
  parseCount,
  platformName,
  rateDetail,
  reading,
  suggestion,
  type Comparison,
  type Post,
} from '../../data/analytics';
import { projectTitle } from '../../lib/project';
import { useEditingSession } from '../editing/useEditingSession';
import { requestText } from './analytics';
import { chatHandoff, putInChat } from './handoff';
import { useAnalytics } from './useAnalytics';

/** The first post is drawn in grey and the second in the accent colour, in the list and on its bar. */
const postTones = ['bg-text-secondary', 'bg-accent-default'];
const postLetters = ['A', 'B'];

/** A labelled box to type in, as in the frame: the label sits inside the box, above the value. */
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex h-[54px] min-w-0 flex-col justify-center gap-0.5 rounded-md bg-bg-raised px-3 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent-text">
      <span className="t-label text-text-muted">{label}</span>
      {children}
    </label>
  );
}

const fieldInput = 'w-full min-w-0 bg-transparent t-body text-text-primary outline-none';

function CountField({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  return (
    <Field label={label}>
      <input
        inputMode="numeric"
        value={formatCount(value)}
        onChange={(event) => onChange(parseCount(event.target.value))}
        className={fieldInput}
      />
    </Field>
  );
}

/** One post: its percent, its bar and the figures the percent comes from. */
function RateRow({ post, tone }: { post: Post; tone: string }) {
  const rate = completionRate(post);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex h-7 items-center justify-between gap-3">
        <span className="min-w-0 truncate t-body-strong text-text-primary">{post.title.trim() || 'Fără titlu'}</span>
        {rate.kind === 'rate' ? (
          <span className="shrink-0 t-display text-text-primary">{rate.pct}%</span>
        ) : (
          <span className="shrink-0 t-display text-text-muted">Date insuficiente</span>
        )}
      </div>
      {/* The number beside the title says the same, so the bar is decoration for a screen reader. */}
      <div aria-hidden className="h-2.5 overflow-hidden rounded-full bg-bg-raised">
        {rate.kind === 'rate' && <div className={`h-full rounded-full ${tone}`} style={{ width: `${rate.pct}%` }} />}
      </div>
      <p className="t-label text-text-muted">{rateDetail(post)}</p>
    </div>
  );
}

/** Why there is no request to send, in the words of the frame for a post without views. */
function noRequestLine(comparison: Comparison): string {
  if (comparison.kind === 'equal') return 'Postările au aceeași rată de finalizare, așa că nu avem ce test să propunem.';
  if (comparison.kind === 'insufficient' && comparison.missing.every((item) => item.reason === 'more-completions')) {
    return 'Testul propus apare după ce finalizările nu mai depășesc vizualizările.';
  }
  return 'Testul propus apare după ce ambele postări au vizualizări.';
}

/**
 * Analytics. Two posts on one platform, compared from figures the creator
 * types (contract/examples/analytics.json to start from). The room computes
 * the completion rate of each, the difference in percentage points and one
 * request to test, which the creator may rewrite and put in the Editing Room
 * chat as unsent text. No account is connected, nothing is read from a
 * platform and nothing is sent from here.
 */
export function AnalyticsRoom() {
  const { state: editing, session } = useEditingSession();
  const { state, analytics } = useAnalytics();
  const navigate = useNavigate();

  const title = projectTitle(editing.source);
  const comparison = compare(state.posts);
  const read = reading(comparison);
  const proposed = suggestion(state.posts, analyticsExample);
  const request = requestText(state, analyticsExample);
  const handoff = chatHandoff(editing, proposed === null ? '' : request);

  function sendToChat() {
    if (putInChat(session, request)) navigate('/editing');
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border-subtle px-6">
        <span className="shrink-0 t-label text-text-muted">Analytics</span>
        <span aria-hidden className="t-label text-text-muted">
          /
        </span>
        <h1 className="min-w-0 truncate t-heading text-text-primary">{title}</h1>
        {analyticsExample.mode === 'example' && <Badge tone="working">Simulare · date de exemplu</Badge>}
        <span className="flex-1" />
        <span className="shrink-0 t-label text-text-muted">Cifre introduse de mână · nicio platformă conectată</span>
      </header>

      <div className="flex min-h-0 flex-1 gap-6 px-6 py-5">
        <aside
          aria-label="Postări comparate"
          className="flex w-[280px] shrink-0 flex-col gap-4 overflow-y-auto rounded-lg border border-border-subtle bg-bg-surface p-4"
        >
          <h2 className="t-overline text-text-muted">Postări comparate</h2>
          <div className="flex h-10 shrink-0 items-center justify-between gap-2 rounded-md bg-bg-raised px-3">
            <span className="t-body-strong text-text-primary">{platformName(analyticsExample.platform)}</span>
            <span className="t-label text-text-muted">ambele postări</span>
          </div>
          {state.posts.map((post, index) => (
            <fieldset
              key={post.id}
              className="flex shrink-0 flex-col gap-2 rounded-md border border-border-subtle p-3"
            >
              <legend className="sr-only">Postarea {postLetters[index]}</legend>
              <div aria-hidden className="flex h-4 items-center gap-2">
                <span className={`size-2 rounded-full ${postTones[index]}`} />
                <span className="t-label text-text-secondary">Postarea {postLetters[index]}</span>
              </div>
              <Field label="Titlu">
                <input
                  value={post.title}
                  onChange={(event) => analytics.setTitle(post.id, event.target.value)}
                  placeholder="Fără titlu"
                  maxLength={80}
                  className={fieldInput}
                />
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <CountField label="Vizualizări" value={post.views} onChange={(value) => analytics.setViews(post.id, value)} />
                <CountField
                  label="Finalizări"
                  value={post.completions}
                  onChange={(value) => analytics.setCompletions(post.id, value)}
                />
              </div>
            </fieldset>
          ))}
          <p className="t-label text-text-muted">Cifrele le introduci tu. Nimic nu se citește din contul tău.</p>
          <span className="flex-1" />
          <p className="t-label text-text-muted">
            TikTok și Instagram sunt planificate. Nicio conectare nu funcționează încă.
          </p>
        </aside>

        <section aria-label="Comparația" className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto">
          <div className="flex shrink-0 flex-col gap-5 rounded-lg border border-border-subtle bg-bg-surface p-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="t-overline text-text-muted">Rata de finalizare</h2>
              <span className="t-label text-text-muted">finalizări împărțite la vizualizări</span>
            </div>
            {state.posts.map((post, index) => (
              <RateRow key={post.id} post={post} tone={postTones[index] ?? postTones[0]!} />
            ))}
          </div>

          {/* The result changes as the figures are typed, so it is announced. */}
          <div
            aria-live="polite"
            className="flex shrink-0 flex-col gap-2.5 rounded-lg border border-border-subtle bg-bg-surface p-5"
          >
            <div className="flex min-h-7 flex-wrap items-center gap-x-2.5 gap-y-1">
              <h2 className={`t-display ${comparison.kind === 'insufficient' ? 'text-text-muted' : 'text-text-primary'}`}>
                {read.heading}
              </h2>
              {comparison.kind !== 'insufficient' && <Badge>Calculat din cifrele tale</Badge>}
            </div>
            <p className="t-body text-text-secondary">{read.line}</p>
            {comparison.kind === 'ahead' && (
              // Regular weight: at the label's medium weight this sentence is 2 px wider than the card in the frame.
              <p className="t-label font-normal text-text-muted">
                Diferența arată o legătură, nu o cauză. Cele două postări pot diferi și prin altceva decât introducerea.
              </p>
            )}
          </div>
        </section>

        <aside
          aria-label="Test propus"
          className="flex w-[360px] shrink-0 flex-col gap-3 overflow-y-auto rounded-lg border border-border-subtle bg-bg-surface p-4"
        >
          <h2 className="t-overline text-text-muted">Test propus</h2>
          <p className="t-body text-text-secondary">
            {proposed === null
              ? noRequestLine(comparison)
              : 'Pornind de la diferență, îți propunem un test pe proiectul deschis.'}
          </p>
          <textarea
            aria-label="Cererea pentru chatul din Editing Room"
            value={proposed === null ? '' : request}
            onChange={(event) => analytics.setRequest(event.target.value)}
            disabled={proposed === null}
            placeholder={proposed === null ? 'Nicio sugestie încă' : 'Scrie cererea'}
            maxLength={500}
            className="h-24 shrink-0 resize-none rounded-md border border-border-default bg-bg-raised p-3 t-body text-text-primary placeholder:text-text-muted disabled:border-border-subtle"
          />
          {proposed !== null && <p className="t-label text-text-muted">Poți schimba textul înainte să îl trimiți.</p>}
          <Button disabled={!handoff.ready} onClick={sendToChat} className="w-full">
            Pune în chatul din Editing Room
          </Button>
          {proposed !== null && (
            <div className="flex flex-col gap-1 t-label text-text-muted">
              {handoff.blocked === 'no-edit' ? (
                <p>
                  Chatul din Editing Room se deschide după primul montaj.{' '}
                  <Link to="/editing" className="rounded-sm text-accent-text hover:underline">
                    Deschide Editing Room
                  </Link>
                </p>
              ) : handoff.blocked === 'nothing' ? (
                <p>Scrie cererea înainte să o pui în chat.</p>
              ) : (
                <p>
                  Textul ajunge ca ciornă în chatul proiectului „{title}”. Se trimite doar când apeși tu pe Trimite,
                  acolo.
                </p>
              )}
              {handoff.replaces && (
                <p className="text-status-working">În chat este deja un text netrimis. Va fi înlocuit cu acesta.</p>
              )}
            </div>
          )}
          <hr className="shrink-0 border-border-subtle" />
          <h2 className="t-overline text-text-muted">Cum citim cifrele</h2>
          <ul className="flex flex-col gap-3 t-label text-text-secondary">
            <li>Rata de finalizare = finalizări ÷ vizualizări.</li>
            <li>Comparăm doar două postări de pe aceeași platformă.</li>
            <li>Fără vizualizări, o postare arată „Date insuficiente”.</li>
          </ul>
        </aside>
      </div>
    </div>
  );
}
