import { describe, expect, it } from 'vitest';
import {
  analyticsExample,
  betterId,
  compare,
  completionRate,
  formatCount,
  parseCount,
  platformName,
  pointsLabel,
  rateDetail,
  reading,
  suggestion,
  viewsLabel,
  type Post,
} from './analytics';

const post = (id: string, title: string, views: number, completions: number): Post => ({ id, title, views, completions });
const [long, short] = analyticsExample.posts as [Post, Post];

describe('the example from the contract', () => {
  it('is an example on one platform, with two posts', () => {
    expect(analyticsExample.mode).toBe('example');
    expect(platformName(analyticsExample.platform)).toBe('YouTube');
    expect(analyticsExample.posts).toHaveLength(2);
  });

  it('gives the percents and the difference the contract expects', () => {
    const rates = analyticsExample.posts.map((item) => completionRate(item));
    expect(rates).toEqual(analyticsExample.expected.completion_pct.map((pct) => ({ kind: 'rate', pct })));
    const comparison = compare(analyticsExample.posts);
    expect(comparison).toMatchObject({ kind: 'ahead', deltaPp: analyticsExample.expected.delta_pp });
  });

  it('proposes the request the contract gives', () => {
    expect(suggestion(analyticsExample.posts)).toBe(analyticsExample.expected.suggested_request);
  });

  it('reads the difference in favour of the post that is ahead, named', () => {
    expect(reading(compare(analyticsExample.posts))).toEqual({
      heading: '+12 puncte procentuale',
      line: '„Intro scurt” a fost văzut până la capăt mai des decât „Intro lung”: 50% față de 38%.',
    });
    expect(analyticsExample.posts.map(rateDetail)).toEqual(['380 din 1.000 de vizualizări', '400 din 800 de vizualizări']);
  });
});

describe('completion rate', () => {
  it('is completions divided by views, as a whole percent', () => {
    expect(completionRate(post('a', 'A', 1000, 380))).toEqual({ kind: 'rate', pct: 38 });
    expect(completionRate(post('a', 'A', 3, 1))).toEqual({ kind: 'rate', pct: 33 });
    expect(completionRate(post('a', 'A', 3, 2))).toEqual({ kind: 'rate', pct: 67 });
    expect(completionRate(post('a', 'A', 50, 0))).toEqual({ kind: 'rate', pct: 0 });
    expect(completionRate(post('a', 'A', 50, 50))).toEqual({ kind: 'rate', pct: 100 });
  });

  it('has no rate without views', () => {
    expect(completionRate(post('a', 'A', 0, 0))).toEqual({ kind: 'insufficient', reason: 'no-views' });
    expect(completionRate(post('a', 'A', 0, 5))).toEqual({ kind: 'insufficient', reason: 'no-views' });
    expect(rateDetail(post('a', 'A', 0, 0))).toBe('0 vizualizări · rata nu se poate calcula');
  });

  it('has no rate when completions are more than views, and says why', () => {
    const wrong = post('a', 'A', 100, 120);
    expect(completionRate(wrong)).toEqual({ kind: 'insufficient', reason: 'more-completions' });
    expect(rateDetail(wrong)).toBe('120 finalizări la 100 de vizualizări · mai multe finalizări decât vizualizări');
  });
});

describe('comparison', () => {
  it('is insufficient when a post has no views, and names that post', () => {
    const comparison = compare([long, { ...short, views: 0, completions: 0 }]);
    expect(comparison.kind).toBe('insufficient');
    expect(reading(comparison)).toEqual({
      heading: 'Date insuficiente',
      line: 'Adaugă vizualizările pentru „Intro scurt” ca să vezi diferența dintre cele două postări.',
    });
    expect(suggestion([long, { ...short, views: 0, completions: 0 }])).toBeNull();
  });

  it('names both posts when neither has views', () => {
    const empty = [
      { ...long, views: 0 },
      { ...short, views: 0 },
    ];
    expect(reading(compare(empty)).line).toBe(
      'Adaugă vizualizările pentru „Intro lung” și „Intro scurt” ca să vezi diferența dintre cele două postări.',
    );
  });

  it('is insufficient when completions are more than views, with the reason', () => {
    const posts = [long, { ...short, completions: 900 }];
    expect(reading(compare(posts))).toEqual({
      heading: 'Date insuficiente',
      line: 'Corectează cifrele pentru „Intro scurt”: finalizările nu pot depăși vizualizările.',
    });
    expect(suggestion(posts)).toBeNull();
  });

  it('proposes no test for two equal rates', () => {
    const posts = [post('a', 'Unu', 200, 100), post('b', 'Doi', 800, 400)];
    expect(compare(posts)).toEqual({ kind: 'equal', pct: 50 });
    expect(reading(compare(posts)).heading).toBe('Aceeași rată');
    expect(suggestion(posts)).toBeNull();
    expect(betterId(posts)).toBeNull();
  });

  it('shows the difference between the percents as shown, never a finer one', () => {
    // 33,3% and 33,4% both show 33%: the posts read as equal.
    expect(compare([post('a', 'A', 1000, 333), post('b', 'B', 1000, 334)])).toEqual({ kind: 'equal', pct: 33 });
    // 37,5% shows 38% and 49,6% shows 50%: the difference is 12, as the two numbers on screen say.
    const comparison = compare([post('a', 'A', 1000, 375), post('b', 'B', 1000, 496)]);
    expect(comparison).toMatchObject({ kind: 'ahead', betterPct: 50, otherPct: 38, deltaPp: 12 });
  });

  it('puts the first post ahead when it is the better one', () => {
    const posts = [post('a', 'Primul', 100, 60), post('b', 'Al doilea', 100, 59)];
    expect(betterId(posts)).toBe('a');
    expect(reading(compare(posts))).toEqual({
      heading: '+1 punct procentual',
      line: '„Primul” a fost văzut până la capăt mai des decât „Al doilea”: 60% față de 59%.',
    });
  });
});

describe('suggestion', () => {
  it('names the post that is ahead once the figures are not the example', () => {
    expect(suggestion([long, { ...short, completions: 480 }])).toBe(
      'Testează abordarea din „Intro scurt” și păstrează restul montajului.',
    );
    expect(suggestion([{ ...long, completions: 900 }, short])).toBe(
      'Testează abordarea din „Intro lung” și păstrează restul montajului.',
    );
  });

  it('follows a changed title, and still reads with an empty one', () => {
    expect(suggestion([long, { ...short, title: 'Cârlig în 2 secunde' }])).toBe(
      'Testează abordarea din „Cârlig în 2 secunde” și păstrează restul montajului.',
    );
    expect(suggestion([long, { ...short, title: '  ' }])).toBe(
      'Testează abordarea din „fără titlu” și păstrează restul montajului.',
    );
  });
});

describe('figures typed by hand', () => {
  it('reads digits and drops the rest', () => {
    expect(parseCount('1.000')).toBe(1000);
    expect(parseCount(' 12 500 ')).toBe(12500);
    expect(parseCount('')).toBe(0);
    expect(parseCount('abc')).toBe(0);
    expect(parseCount('-5')).toBe(5);
  });

  it('writes numbers with the Romanian grouping', () => {
    expect(formatCount(0)).toBe('0');
    expect(formatCount(800)).toBe('800');
    expect(formatCount(1000)).toBe('1.000');
    expect(formatCount(1234567)).toBe('1.234.567');
  });

  it('puts "de" where Romanian asks for it', () => {
    expect(viewsLabel(1)).toBe('1 vizualizare');
    expect(viewsLabel(19)).toBe('19 vizualizări');
    expect(viewsLabel(20)).toBe('20 de vizualizări');
    expect(viewsLabel(101)).toBe('101 vizualizări');
    expect(viewsLabel(800)).toBe('800 de vizualizări');
    expect(pointsLabel(12)).toBe('12 puncte procentuale');
    expect(pointsLabel(20)).toBe('20 de puncte procentuale');
  });
});
