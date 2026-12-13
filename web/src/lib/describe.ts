// D26: contract v1 has no title, summary or chat reply per version.
// The site derives them from the edit itself and from the difference
// between two versions. Nothing here calls a model or the engine.

import type { Caption, CaptionPosition, Edit, Zoom } from '../data/contract';
import { editDuration, secondsLabel, scale } from './format';
import { captionPosition } from './timeline';

export interface VersionSummary {
  /** Short name for the version list and the revision card. */
  title: string;
  /** One line per change, prefixed with −, + or ~, then one "=" line for what stayed. */
  changes: string[];
  /** The assistant message shown in the chat. */
  reply: string;
}

export interface CompareSummary {
  /** Label under the left and the right player. */
  left: string;
  right: string;
  /** One sentence on what differs and what is identical. */
  note: string;
}

function count(n: number, one: string, many: string): string {
  return n === 1 ? `1 ${one}` : `${n} ${many}`;
}

function list(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} și ${items[items.length - 1]}`;
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const sameZoom = (a: Zoom, b: Zoom) => a.at === b.at && a.scale === b.scale && a.duration === b.duration;
/** The same words at the same time. The place is compared apart: a move is its own kind of change (D32). */
const sameCaption = (a: Caption, b: Caption) =>
  a.start === b.start && a.end === b.end && a.text === b.text && a.emphasis === b.emphasis;

const placeWord: Record<CaptionPosition, string> = { top: 'sus', center: 'la centru', bottom: 'jos' };

/** A caption that kept its time and sits somewhere else. */
interface Move {
  caption: Caption;
  from: CaptionPosition;
  to: CaptionPosition;
}

/**
 * Captions are paired by their time, so a cut, which shifts every caption,
 * is not read as a move. An absent `position` counts as the style's place:
 * writing out the place a caption already had moves nothing.
 */
function movedCaptions(previous: Edit, next: Edit): Move[] {
  const moves: Move[] = [];
  for (const caption of next.captions) {
    const before = previous.captions.find((p) => p.start === caption.start && p.end === caption.end);
    if (!before) continue;
    const from = captionPosition(previous, before);
    const to = captionPosition(next, caption);
    if (from !== to) moves.push({ caption, from, to });
  }
  return moves;
}

/** " sus" when every move ends in the same place, otherwise nothing. */
function sharedPlace(moves: Move[], end: 'from' | 'to'): string {
  return moves.length > 0 && moves.every((move) => move[end] === moves[0][end]) ? ` ${placeWord[moves[0][end]]}` : '';
}

function sameList<T>(a: T[], b: T[], same: (x: T, y: T) => boolean): boolean {
  return a.length === b.length && a.every((item, index) => same(item, b[index]));
}

interface Difference {
  removedZooms: Zoom[];
  addedZooms: Zoom[];
  /** Words, times or the number of captions differ. A move alone does not count here. */
  captionsChanged: boolean;
  moves: Move[];
  cutsChanged: boolean;
  speedChanged: boolean;
  gradeChanged: boolean;
  effectsChanged: boolean;
  endCardChanged: boolean;
  insertsChanged: boolean;
  musicChanged: boolean;
  /** What stayed the same: [indefinite form, definite form]. */
  kept: [string, string][];
}

function difference(previous: Edit, next: Edit): Difference {
  const removedZooms = previous.zooms.filter((z) => !next.zooms.some((n) => sameZoom(z, n)));
  const addedZooms = next.zooms.filter((z) => !previous.zooms.some((p) => sameZoom(z, p)));
  const captionsChanged = !sameList(previous.captions, next.captions, sameCaption);
  const moves = movedCaptions(previous, next);
  const cutsChanged = !sameList(
    previous.segments,
    next.segments,
    (a, b) => a.src === b.src && a.in === b.in && a.out === b.out,
  );
  const speedChanged = (previous.segments.some((s) => (s.speed ?? 1) !== 1)
    || next.segments.some((s) => (s.speed ?? 1) !== 1))
    && !sameList(previous.segments, next.segments, (a, b) => (a.speed ?? 1) === (b.speed ?? 1));
  const gradeChanged = (['brightness', 'saturation', 'contrast', 'warmth'] as const)
    .some((key) => previous.grade?.[key] !== next.grade?.[key]);
  const effectsChanged = !sameList(previous.effects ?? [], next.effects ?? [],
    (a, b) => a.kind === b.kind && a.at === b.at && a.duration === b.duration);
  const endCardChanged = JSON.stringify(previous.end_card) !== JSON.stringify(next.end_card);

  const insertsChanged = !sameList(previous.broll, next.broll, (a, b) =>
    a.src === b.src && a.at === b.at && a.duration === b.duration && (a.in ?? 0) === (b.in ?? 0)
    && (a.position ?? 'full') === (b.position ?? 'full'),
  );
  const a = previous.music;
  const b = next.music;
  const musicChanged = a?.src !== b?.src || a?.volume_db !== b?.volume_db || (a?.at ?? 0) !== (b?.at ?? 0)
    || (a?.in ?? 0) !== (b?.in ?? 0) || a?.duration !== b?.duration;

  const kept: [string, string][] = [];
  if (!cutsChanged) kept.push(['tăieturi', 'tăieturile']);
  if (!cutsChanged && !speedChanged && !musicChanged) kept.push(['sunet', 'sunetul']);
  if (!captionsChanged) kept.push(moves.length === 0 ? ['subtitrări', 'subtitrările'] : ['text', 'textul subtitrărilor']);
  if (removedZooms.length === 0 && addedZooms.length === 0 && previous.zooms.length > 0) {
    kept.push(['zoomuri', 'zoomurile']);
  }
  return { removedZooms, addedZooms, captionsChanged, moves, cutsChanged, endCardChanged, insertsChanged, musicChanged, speedChanged, gradeChanged, effectsChanged, kept };
}

/** Summary of the first version of a project, made from a style. */
export function describeFirst(edit: Edit, styleName: string): VersionSummary {
  const parts = [
    count(edit.segments.length, 'segment', 'segmente'),
    count(edit.captions.length, 'subtitrare', 'subtitrări'),
  ];
  if (edit.zooms.length === 1) parts.push(`un zoom la ${secondsLabel(edit.zooms[0].at)}`);
  else if (edit.zooms.length > 1) parts.push(`${edit.zooms.length} zoomuri`);
  const extras: string[] = [];
  if (edit.broll.length) extras.push(count(edit.broll.length, 'inserție', 'inserții'));
  if (edit.music) extras.push('pistă audio adăugată');
  const speeds = [...new Set(edit.segments.map((s) => s.speed ?? 1))];
  if (speeds.some((speed) => speed !== 1)) extras.push('viteză ' + speeds.map(scale).join(' / '));
  if (Object.keys(edit.grade ?? {}).length) extras.push('culoare ajustată');
  if (edit.effects?.length) extras.push(count(edit.effects.length, 'efect', 'efecte'));
  parts.push(...extras);
  const replyParts = edit.end_card ? [...parts, 'cartonul final'] : parts;

  const zoomLine =
    edit.zooms.length === 1
      ? `1 zoom la ${secondsLabel(edit.zooms[0].at)}`
      : count(edit.zooms.length, 'zoom', 'zoomuri');
  const first = [parts[0], parts[1], zoomLine].join(' · ');
  const second = edit.end_card
    ? `Carton final „${edit.end_card.text}” · ${secondsLabel(editDuration(edit))}`
    : `Durată ${secondsLabel(editDuration(edit))}`;

  return {
    title: 'Primul montaj',
    changes: [first, ...(extras.length ? [extras.join(' · ')] : []), second],
    reply: `Am montat clipul în stilul „${styleName}”: ${list(replyParts)}.`,
  };
}

/** Summary of what changed from `previous` to `next`. */
export function describeChange(previous: Edit, next: Edit): VersionSummary {
  const { removedZooms, addedZooms, captionsChanged, moves, cutsChanged, endCardChanged, insertsChanged, musicChanged, speedChanged, gradeChanged, effectsChanged, kept } = difference(
    previous,
    next,
  );

  const changes: string[] = [];
  const sentences: string[] = [];
  const titles: string[] = [];

  if (removedZooms.length > 0) {
    for (const zoom of removedZooms) changes.push(`− Zoom la ${secondsLabel(zoom.at)}`);
    titles.push(removedZooms.length === 1 ? 'Zoom eliminat' : 'Zoomuri eliminate');
    sentences.push(
      removedZooms.length === 1
        ? `Am scos zoomul de la ${secondsLabel(removedZooms[0].at)}.`
        : `Am scos ${removedZooms.length} zoomuri.`,
    );
  }
  if (addedZooms.length > 0) {
    for (const zoom of addedZooms) changes.push(`+ Zoom la ${secondsLabel(zoom.at)}`);
    titles.push(addedZooms.length === 1 ? 'Zoom adăugat' : 'Zoomuri adăugate');
    sentences.push(
      addedZooms.length === 1
        ? `Am adăugat un zoom la ${secondsLabel(addedZooms[0].at)}.`
        : `Am adăugat ${addedZooms.length} zoomuri.`,
    );
  }
  if (captionsChanged) {
    const length = Math.max(previous.captions.length, next.captions.length);
    for (let i = 0; i < length; i += 1) {
      const before = previous.captions[i];
      const after = next.captions[i];
      if (before && after && sameCaption(before, after)) continue;
      if (before && after) changes.push(`~ Subtitrare „${before.text}” → „${after.text}”`);
      else if (after) changes.push(`+ Subtitrare „${after.text}”`);
      else if (before) changes.push(`− Subtitrare „${before.text}”`);
    }
    titles.push('Subtitrări modificate');
    sentences.push('Am modificat subtitrările.');
  }
  if (moves.length > 0) {
    for (const move of moves) changes.push(`~ Text „${move.caption.text}” mutat ${placeWord[move.to]}`);
    const place = sharedPlace(moves, 'to');
    titles.push(`Text mutat${place}`);
    sentences.push(
      moves.length === 1
        ? `Am mutat textul „${moves[0].caption.text}”${place}.`
        : `Am mutat ${moves.length} texte${place}.`,
    );
  }
  if (cutsChanged) {
    changes.push('~ Tăieturi modificate');
    titles.push('Tăieturi modificate');
    sentences.push('Am modificat tăieturile.');
  }
  if (endCardChanged) {
    changes.push('~ Carton final modificat');
    titles.push('Carton final modificat');
    sentences.push('Am modificat cartonul final.');
  }

  if (insertsChanged) {
    const title = next.broll.length ? 'Inserții vizuale modificate' : 'Inserții vizuale eliminate';
    changes.push(`~ ${title}`);
    titles.push(title);
    sentences.push(`${title}.`);
  }
  if (musicChanged) {
    const title = next.music ? 'Pistă audio modificată' : 'Pistă audio eliminată';
    changes.push(`~ ${title}`);
    titles.push(title);
    sentences.push(`${title}.`);
  }
  for (const [changed, title] of [
    [speedChanged, 'Viteză modificată'],
    [gradeChanged, Object.keys(next.grade ?? {}).length ? 'Culoare ajustată' : 'Ajustări de culoare eliminate'],
    [effectsChanged, next.effects?.length ? 'Efecte modificate' : 'Efecte eliminate'],
  ] as const) {
    if (!changed) continue;
    changes.push('~ ' + title);
    titles.push(title);
    sentences.push(title + '.');
  }
  if (changes.length === 0) {
    return {
      title: 'Copie fără schimbări',
      changes: ['= Montaj identic cu versiunea anterioară'],
      reply: `v${next.version} este o copie a montajului din v${previous.version}.`,
    };
  }

  if (kept.length > 0) {
    changes.push(`= ${capitalize(list(kept.map(([plain]) => plain)))} neschimbate`);
    sentences.push(`${capitalize(list(kept.map(([, definite]) => definite)))} au rămas la fel.`);
  }

  return {
    title: titles.length === 1 ? titles[0] : 'Mai multe schimbări',
    changes,
    reply: sentences.join(' '),
  };
}

/** Labels for two versions shown side by side. */
export function describeCompare(left: Edit, right: Edit): CompareSummary {
  const { removedZooms, addedZooms, captionsChanged, moves, cutsChanged, endCardChanged, insertsChanged, musicChanged, speedChanged, gradeChanged, effectsChanged, kept } = difference(
    left,
    right,
  );
  const zoomsDiffer = removedZooms.length > 0 || addedZooms.length > 0;
  // With the zooms alike, the place of the text names each side, when one place fits all the moved captions.
  const places = { from: sharedPlace(moves, 'from'), to: sharedPlace(moves, 'to') };

  const side = (edit: Edit) => {
    if (!zoomsDiffer && places.from && places.to) return `Text${edit === left ? places.from : places.to}`;
    if (!zoomsDiffer) return `Versiunea ${edit.version}`;
    if (edit.zooms.length === 0) return 'Fără zoom';
    if (edit.zooms.length === 1) return `Cu zoom la ${secondsLabel(edit.zooms[0].at)}`;
    return `${edit.zooms.length} zoomuri`;
  };

  const parts: string[] = [];
  if (removedZooms.length + addedZooms.length === 1) {
    parts.push(`zoomul de la ${secondsLabel((removedZooms[0] ?? addedZooms[0]).at)}`);
  } else if (zoomsDiffer) {
    parts.push('zoomurile');
  }
  if (captionsChanged) parts.push('subtitrările');
  if (moves.length > 0) parts.push('poziția textului');
  if (cutsChanged) parts.push('tăieturile');
  if (speedChanged) parts.push('viteza');
  if (gradeChanged) parts.push('culoarea');
  if (effectsChanged) parts.push('efectele');
  if (endCardChanged) parts.push('cartonul final');
  if (insertsChanged) parts.push('inserțiile vizuale');
  if (musicChanged) parts.push('pista audio');

  if (parts.length === 0) {
    return { left: side(left), right: side(right), note: 'Cele două versiuni au același montaj.' };
  }
  const lead = parts.length === 1 ? `Singura diferență: ${parts[0]}.` : `Diferențe: ${list(parts)}.`;
  const same = kept.length > 0 ? ` ${capitalize(list(kept.map(([, definite]) => definite)))} sunt identice.` : '';
  return { left: side(left), right: side(right), note: `${lead}${same}` };
}

/** Summary of a version that brings back the edit of an older one. */
export function describeRestore(previous: Edit, next: Edit, source: number): VersionSummary {
  const against = describeChange(previous, next);
  const moved = against.changes.filter((line) => !line.startsWith('='));
  return {
    title: `Revenire la v${source}`,
    changes: [`= Montaj identic cu v${source}`, ...(against.title === 'Copie fără schimbări' ? [] : moved)],
    reply: `Am readus montajul din v${source} ca v${next.version}. Aprobarea nu se mută: aprobă v${next.version} înainte de export.`,
  };
}
