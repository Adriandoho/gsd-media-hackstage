// The one data adapter of the site. Screens talk to `Api` only.
// Two implementations follow contract v1 route by route:
//   - mockApi:   contract/examples, in memory, no network ("Simulare")
//   - engineApi: the local engine through /api

import type { Workspace } from './workspace';
import type { ApiErrorBody, Caption, Edit, Job, Project, RenderQuality, Style, Upload, Zoom } from './contract';

/** An error in the shape of contract/examples/error.json, with its HTTP status. */
export class ApiError extends Error {
  readonly status: number;
  readonly body: ApiErrorBody;

  constructor(status: number, body: ApiErrorBody) {
    super(body.message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

/** Exactly one of `request` (free text) and `changes` (manual, no model). */
export type ReviseInput =
  | { project_id: string; base_version: number; request: string }
  | { project_id: string; base_version: number; changes: { zooms?: Zoom[]; captions?: Caption[] } };

export interface Api {
  readonly mode: 'examples' | 'engine';
  /** GET /api/styles */
  listStyles(): Promise<Style[]>;
  /** POST /api/upload. `null` is accepted in examples mode only, for a run without a clip. */
  upload(file: File | null): Promise<Upload>;
  /** POST /api/edit. First version of a project, once. */
  createEdit(input: { project_id: string; asset_id: string; style_id: string }): Promise<Edit>;
  getWorkspace?(projectId: string): Promise<Workspace>;
  /** GET /api/projects/:id */
  getProject(projectId: string): Promise<Project>;
  /** GET /api/projects/:id/edits/:version */
  getEdit(projectId: string, version: number): Promise<Edit>;
  /** POST /api/edit/revise */
  revise(input: ReviseInput): Promise<Edit>;
  /** POST /api/edit/restore. Copies `source_version` into a new version. */
  restore(input: { project_id: string; base_version: number; source_version: number }): Promise<Edit>;
  /** POST /api/approve. Approves or declines the current head version. */
  approve(input: { project_id: string; base_version: number; approved: boolean; comment: string }): Promise<Project>;
  /** POST /api/render. `final` only for the approved version. */
  render(input: { project_id: string; version: number; quality: RenderQuality }): Promise<Job>;
  /** GET /api/jobs/:id */
  getJob(jobId: string): Promise<Job>;
  /** Examples mode only: triggers for states the engine would cause on its own. */
  readonly simulate?: {
    /** A revision saved from outside the site, as the MCP tool `revise_edit` would. */
    externalRevision(): Promise<Edit>;
    /** The first caption moved to the top from outside, as `revise_edit` with a `position` would (D32). */
    externalMove(): Promise<Edit>;
    /** Makes the next render job end as failed. */
    failNextRender(): void;
    /** Saves a version from outside right before the next change, so that change gets a 409. */
    conflictNext(): void;
  };
}
