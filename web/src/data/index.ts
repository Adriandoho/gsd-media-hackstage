import type { Api } from './api';
import { engineApi } from './engineApi';
import { createMockApi } from './mockApi';

// Examples mode is the default. Set VITE_DATA_MODE=engine in web/.env.local
// to talk to the local engine. This switch is the only place that decides.
export const api: Api = import.meta.env.VITE_DATA_MODE === 'engine' ? engineApi : createMockApi();

export { ApiError } from './api';
export type { Api, ReviseInput } from './api';
