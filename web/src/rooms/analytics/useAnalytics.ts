import { useSyncExternalStore } from 'react';
import { analyticsExample } from '../../data/analytics';
import { createAnalytics } from './analytics';

// One store for the whole app, so the typed figures and the rewritten request
// are still there after a visit to another room. Nothing is stored across a reload.
const analytics = createAnalytics(analyticsExample);

export function useAnalytics() {
  const state = useSyncExternalStore(analytics.subscribe, analytics.getState);
  return { state, analytics };
}
