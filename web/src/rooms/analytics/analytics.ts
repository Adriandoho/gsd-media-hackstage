// What the Analytics room holds while the page is open: the two posts as the
// creator typed them and the proposed request, if the creator rewrote it.
// Nothing is stored across a reload and nothing is sent anywhere.

import { betterId, suggestion, type AnalyticsExample, type Post } from '../../data/analytics';

export interface AnalyticsState {
  posts: Post[];
  /**
   * The request as the creator rewrote it, or null while the box shows the
   * proposed one. It is dropped only when another post gets ahead, because
   * then the text is about the wrong post.
   */
  edited: string | null;
}

/** The text in the box: what the creator wrote, else the proposed request, else nothing. */
export function requestText(state: AnalyticsState, example: AnalyticsExample): string {
  return state.edited ?? suggestion(state.posts, example) ?? '';
}

export function createAnalytics(example: AnalyticsExample) {
  let state: AnalyticsState = { posts: example.posts.map((post) => ({ ...post })), edited: null };
  const listeners = new Set<() => void>();

  function set(next: AnalyticsState) {
    state = next;
    for (const listener of listeners) listener();
  }

  function setPost(id: string, change: Partial<Pick<Post, 'title' | 'views' | 'completions'>>) {
    const posts = state.posts.map((post) => (post.id === id ? { ...post, ...change } : post));
    // The creator's text stays through any change of figures or titles, until another post is ahead.
    const edited = betterId(posts) === betterId(state.posts) ? state.edited : null;
    set({ posts, edited });
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setTitle: (id: string, title: string) => setPost(id, { title }),
    setViews: (id: string, views: number) => setPost(id, { views }),
    setCompletions: (id: string, completions: number) => setPost(id, { completions }),
    /** The creator rewrites the request. Writing the proposed one again counts as not rewritten. */
    setRequest(text: string) {
      if (suggestion(state.posts, example) === null) return;
      set({ ...state, edited: text === suggestion(state.posts, example) ? null : text });
    },
  };
}

export type Analytics = ReturnType<typeof createAnalytics>;
