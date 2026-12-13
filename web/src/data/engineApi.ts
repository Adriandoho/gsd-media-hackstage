// Engine mode. Relative /api routes, exactly as in contract v1. Locally the
// Vite dev server forwards them to the engine on 127.0.0.1:8000.

import { ApiError, type Api } from './api';
import type { ApiErrorBody, Edit, Job, Project, Style, Upload } from './contract';

export async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new ApiError(0, {
      code: 'NETWORK',
      message: 'Motorul nu răspunde. Verifică dacă rulează pe acest calculator.',
      retryable: true,
    });
  }
  if (!response.ok) {
    let body: ApiErrorBody | undefined;
    try {
      body = ((await response.json()) as { error?: ApiErrorBody }).error;
    } catch {
      // Not JSON, for example a proxy error page.
    }
    throw new ApiError(
      response.status,
      body ?? {
        code: `HTTP_${response.status}`,
        message: `Motorul a răspuns cu ${response.status}.`,
        retryable: response.status >= 500,
      },
    );
  }
  return (await response.json()) as T;
}

export const post = <T>(path: string, body: unknown) =>
  call<T>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

const id = encodeURIComponent;

export const engineApi: Api = {
  mode: 'engine',
  listStyles: () => call<Style[]>('/api/styles'),
  upload(file) {
    if (!file) {
      return Promise.reject(
        new ApiError(422, { code: 'INVALID_INPUT', message: 'Alege un clip MP4 pentru montaj.', retryable: false }),
      );
    }
    const form = new FormData();
    form.append('file', file);
    return call<Upload>('/api/upload', { method: 'POST', body: form });
  },
  createEdit: (input) => post<Edit>('/api/edit', input),
  getWorkspace: (projectId) => call(`/api/projects/${id(projectId)}/workspace`),
  getProject: (projectId) => call<Project>(`/api/projects/${id(projectId)}`),
  getEdit: (projectId, version) => call<Edit>(`/api/projects/${id(projectId)}/edits/${version}`),
  // The contract keeps /api/chat as an alias of revise. The site calls one route per message.
  revise: (input) => post<Edit>('/api/edit/revise', input),
  restore: (input) => post<Edit>('/api/edit/restore', input),
  approve: (input) => post<Project>('/api/approve', input),
  render: (input) => post<Job>('/api/render', input),
  getJob: (jobId) => call<Job>(`/api/jobs/${id(jobId)}`),
};
