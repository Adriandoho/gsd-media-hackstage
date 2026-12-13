// Analytics: two posts on one platform, compared from figures the creator
// types. The example comes from contract/examples/analytics.json and is
// imported, never copied. Everything here is arithmetic on those figures:
// no account is connected and nothing is read from a platform.

import analyticsJson from '@contract/analytics.json';

export interface Post {
  id: string;
  title: string;
  views: number;
  completions: number;
}

export interface AnalyticsExample {
  mode: string;
  platform: string;
  posts: Post[];
  expected: { completion_pct: number[]; delta_pp: number; suggested_request: string };
}

export const analyticsExample = analyticsJson as AnalyticsExample;

const platformNames: Record<string, string> = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram' };

export function platformName(platform: string): string {
  return platformNames[platform] ?? platform;
}

// ---- Figures as the creator types them.

/** "1.000" or " 1000 " -> 1000. Anything that is not a digit is dropped. An empty field is zero. */
export function parseCount(text: string): number {
  const digits = text.replace(/\D/g, '').slice(0, 12);
  return digits === '' ? 0 : Number(digits);
}

/** 1000 -> "1.000", the Romanian grouping. */
export function formatCount(value: number): string {
  return String(Math.max(0, Math.round(value))).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** True when Romanian puts "de" between the number and the noun: 20, 100, 1.000, but not 19 or 101. */
function takesDe(value: number): boolean {
  const rest = value % 100;
  return value >= 20 && (rest === 0 || rest >= 20);
}

/** 1 -> "1 vizualizare", 12 -> "12 vizualizări", 1000 -> "1.000 de vizualizări". */
export function viewsLabel(views: number): string {
  if (views === 1) return '1 vizualizare';
  return `${formatCount(views)}${takesDe(views) ? ' de' : ''} vizualizări`;
}

/** 12 -> "12 puncte procentuale", 1 -> "1 punct procentual", 20 -> "20 de puncte procentuale". */
export function pointsLabel(points: number): string {
  if (points === 1) return '1 punct procentual';
  return `${points}${takesDe(points) ? ' de' : ''} puncte procentuale`;
}

// ---- The completion rate of one post.

export type Rate =
  | { kind: 'rate'; pct: number }
  /** No rate can be shown: the post has no views, or more completions than views. */
  | { kind: 'insufficient'; reason: 'no-views' | 'more-completions' };

/** Completions divided by views, as a whole percent. */
export function completionRate(post: Post): Rate {
  if (!(post.views > 0)) return { kind: 'insufficient', reason: 'no-views' };
  if (post.completions > post.views) return { kind: 'insufficient', reason: 'more-completions' };
  return { kind: 'rate', pct: Math.round((Math.max(0, post.completions) / post.views) * 100) };
}

/** The line under the bar of one post. */
export function rateDetail(post: Post): string {
  const rate = completionRate(post);
  if (rate.kind === 'rate') return `${formatCount(post.completions)} din ${viewsLabel(post.views)}`;
  return rate.reason === 'no-views'
    ? '0 vizualizări · rata nu se poate calcula'
    : `${formatCount(post.completions)} finalizări la ${viewsLabel(post.views)} · mai multe finalizări decât vizualizări`;
}

// ---- The two posts side by side.

export type Comparison =
  /** At least one post has no rate. `missing` lists them, with the reason. */
  | { kind: 'insufficient'; missing: { post: Post; reason: 'no-views' | 'more-completions' }[] }
  /** Both posts show the same percent. */
  | { kind: 'equal'; pct: number }
  /**
   * One post was watched to the end more often. `deltaPp` is the difference
   * between the two percents as shown, in percentage points, always positive.
   */
  | { kind: 'ahead'; better: Post; other: Post; betterPct: number; otherPct: number; deltaPp: number };

export function compare(posts: Post[]): Comparison {
  const [first, second] = posts;
  if (!first || !second) return { kind: 'insufficient', missing: [] };
  const rates = [first, second].map((post) => ({ post, rate: completionRate(post) }));
  const missing = rates.flatMap(({ post, rate }) => (rate.kind === 'insufficient' ? [{ post, reason: rate.reason }] : []));
  if (missing.length > 0) return { kind: 'insufficient', missing };
  const [a, b] = rates.map(({ post, rate }) => ({ post, pct: rate.kind === 'rate' ? rate.pct : 0 }));
  if (a!.pct === b!.pct) return { kind: 'equal', pct: a!.pct };
  const [better, other] = a!.pct > b!.pct ? [a!, b!] : [b!, a!];
  return {
    kind: 'ahead',
    better: better.post,
    other: other.post,
    betterPct: better.pct,
    otherPct: other.pct,
    deltaPp: better.pct - other.pct,
  };
}

/** The post that is ahead, by id, or null when no post is. The suggestion is written for this post. */
export function betterId(posts: Post[]): string | null {
  const comparison = compare(posts);
  return comparison.kind === 'ahead' ? comparison.better.id : null;
}

const quoted = (title: string) => `„${title.trim() || 'fără titlu'}”`;

/** What the card under the rates says, as a heading and one sentence. */
export function reading(comparison: Comparison): { heading: string; line: string } {
  if (comparison.kind === 'ahead') {
    return {
      heading: `+${pointsLabel(comparison.deltaPp)}`,
      line: `${quoted(comparison.better.title)} a fost văzut până la capăt mai des decât ${quoted(comparison.other.title)}: ${comparison.betterPct}% față de ${comparison.otherPct}%.`,
    };
  }
  if (comparison.kind === 'equal') {
    return {
      heading: 'Aceeași rată',
      line: `Cele două postări au fost văzute până la capăt la fel de des: ${comparison.pct}%.`,
    };
  }
  const noViews = comparison.missing.filter((item) => item.reason === 'no-views').map((item) => quoted(item.post.title));
  const tooMany = comparison.missing
    .filter((item) => item.reason === 'more-completions')
    .map((item) => quoted(item.post.title));
  const lines: string[] = [];
  if (noViews.length > 0) {
    lines.push(`Adaugă vizualizările pentru ${noViews.join(' și ')} ca să vezi diferența dintre cele două postări.`);
  }
  if (tooMany.length > 0) {
    lines.push(`Corectează cifrele pentru ${tooMany.join(' și ')}: finalizările nu pot depăși vizualizările.`);
  }
  return { heading: 'Date insuficiente', line: lines.join(' ') };
}

// ---- The test proposed from the difference.

/** True while the posts are the ones in the example, figure for figure. */
function isExample(posts: Post[], example: AnalyticsExample): boolean {
  return (
    posts.length === example.posts.length &&
    posts.every((post, index) => {
      const given = example.posts[index];
      return (
        given !== undefined &&
        post.id === given.id &&
        post.title === given.title &&
        post.views === given.views &&
        post.completions === given.completions
      );
    })
  );
}

/**
 * The request proposed for the chat in Editing Room, or null when there is
 * nothing to propose: a post without a rate, or two equal rates. For the
 * example posts it is the sentence the contract gives. For any other figures
 * it names the post that is ahead and promises nothing about why.
 */
export function suggestion(posts: Post[], example: AnalyticsExample = analyticsExample): string | null {
  const comparison = compare(posts);
  if (comparison.kind !== 'ahead') return null;
  if (isExample(posts, example)) return example.expected.suggested_request;
  return `Testează abordarea din ${quoted(comparison.better.title)} și păstrează restul montajului.`;
}
