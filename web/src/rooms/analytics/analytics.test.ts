import { describe, expect, it } from 'vitest';
import { analyticsExample } from '../../data/analytics';
import { createAnalytics, requestText } from './analytics';

const SUGGESTED = analyticsExample.expected.suggested_request;
const [LONG, SHORT] = analyticsExample.posts.map((post) => post.id) as [string, string];
const open = () => createAnalytics(analyticsExample);
const text = (analytics: ReturnType<typeof open>) => requestText(analytics.getState(), analyticsExample);

describe('the Analytics store', () => {
  it('starts from the example and leaves the fixture untouched', () => {
    const analytics = open();
    expect(analytics.getState().posts).toEqual(analyticsExample.posts);
    analytics.setViews(SHORT, 0);
    expect(analyticsExample.posts[1]?.views).toBe(800);
    expect(open().getState().posts[1]?.views).toBe(800);
  });

  it('shows the proposed request until the creator rewrites it', () => {
    const analytics = open();
    expect(text(analytics)).toBe(SUGGESTED);
    analytics.setRequest('Scurtează introducerea la 2 secunde.');
    expect(text(analytics)).toBe('Scurtează introducerea la 2 secunde.');
  });

  it('follows the figures while the creator has not rewritten the request', () => {
    const analytics = open();
    analytics.setCompletions(SHORT, 480);
    expect(text(analytics)).toBe('Testează abordarea din „Intro scurt” și păstrează restul montajului.');
    analytics.setCompletions(SHORT, 400);
    expect(text(analytics)).toBe(SUGGESTED);
  });

  it('keeps what the creator wrote while the same post stays ahead', () => {
    const analytics = open();
    analytics.setRequest('Textul meu.');
    analytics.setCompletions(SHORT, 480);
    analytics.setTitle(SHORT, 'Cârlig scurt');
    analytics.setViews(LONG, 2000);
    expect(text(analytics)).toBe('Textul meu.');
  });

  it('drops what the creator wrote when the other post gets ahead', () => {
    const analytics = open();
    analytics.setRequest('Textul meu.');
    analytics.setCompletions(LONG, 900);
    expect(text(analytics)).toBe('Testează abordarea din „Intro lung” și păstrează restul montajului.');
  });

  it('has no request when a post loses its views, and proposes afresh when they come back', () => {
    const analytics = open();
    analytics.setRequest('Textul meu.');
    analytics.setViews(SHORT, 0);
    expect(text(analytics)).toBe('');
    analytics.setRequest('scris fără sugestie');
    expect(text(analytics)).toBe('');
    analytics.setViews(SHORT, 800);
    expect(text(analytics)).toBe(SUGGESTED);
  });

  it('lets the creator empty the box, and counts the proposed text typed again as not rewritten', () => {
    const analytics = open();
    analytics.setRequest('');
    expect(text(analytics)).toBe('');
    expect(analytics.getState().edited).toBe('');
    analytics.setRequest(SUGGESTED);
    expect(analytics.getState().edited).toBeNull();
  });

  it('tells its listeners about every change', () => {
    const analytics = open();
    let calls = 0;
    const stop = analytics.subscribe(() => {
      calls += 1;
    });
    analytics.setTitle(LONG, 'Altul');
    analytics.setRequest('x');
    stop();
    analytics.setTitle(LONG, 'Încă unul');
    expect(calls).toBe(2);
  });
});
