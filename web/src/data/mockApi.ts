// Examples mode. An in-memory stand-in for the engine that follows contract v1
// and answers with the fixtures from contract/examples. Nothing here renders
// video or calls a model. Screens must label its results as "Simulare".

import { ApiError, type Api, type ReviseInput } from './api';
import type { ApiErrorBody, Edit, Job, Project, RenderQuality } from './contract';
import { exampleEditV1, exampleJobs, exampleStyle, exampleUpload } from './examples';

interface MockOptions {
  /** Artificial latency per call in ms. Tests use 0. */
  delay?: number;
}

interface StoredJob {
  job: Job;
  polls: number;
  fails: boolean;
}

const clone = <T>(value: T): T => structuredClone(value);
const pad = (n: number) => String(n).padStart(3, '0');

function plain(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

function error(status: number, body: ApiErrorBody): ApiError {
  return new ApiError(status, body);
}

export function createMockApi(options: MockOptions = {}): Api & { simulate: NonNullable<Api['simulate']> } {
  const delay = options.delay ?? 250;
  let project: Project | null = null;
  let edits = new Map<number, Edit>();
  let jobs = new Map<string, StoredJob>();
  let jobCounter = 0;
  let failNext = false;
  let conflictNext = false;

  const wait = () => (delay > 0 ? new Promise<void>((resolve) => setTimeout(resolve, delay)) : Promise.resolve());

  function requireProject(projectId: string): Project {
    if (!project || project.project_id !== projectId) {
      throw error(404, { code: 'NOT_FOUND', message: 'Proiectul nu există.', retryable: false });
    }
    return project;
  }

  function requireHead(current: Project, baseVersion: number): Edit {
    if (current.head_version === null) {
      throw error(404, { code: 'NOT_FOUND', message: 'Proiectul nu are încă un montaj.', retryable: false });
    }
    // Armed from the simulations: someone else saves a version first, so this base is stale.
    if (conflictNext) {
      conflictNext = false;
      saveExternal(current);
    }
    const head = current.head_version;
    // The engine checks base_version == head_version atomically. A stale base is a 409.
    if (baseVersion !== head) {
      throw error(409, {
        code: 'VERSION_CONFLICT',
        message: `Există deja o versiune mai nouă. Verifică v${head} înainte de a reaplica schimbarea.`,
        retryable: false,
        current_version: head,
      });
    }
    return edits.get(head)!;
  }

  function saveNext(current: Project, next: Omit<Edit, 'id' | 'version'>): Edit {
    const version = (current.head_version ?? 0) + 1;
    const edit: Edit = { ...clone(next), id: `edit_${pad(version)}`, version };
    edits.set(version, edit);
    current.head_version = version;
    current.versions = [...current.versions, version];
    return clone(edit);
  }

  function withoutIdentity(edit: Edit): Omit<Edit, 'id' | 'version'> {
    const { id: _id, version: _version, ...rest } = edit;
    return rest;
  }

  /** A version saved from outside the site, as the MCP tool would: one small, visible change. */
  function saveExternal(current: Project): Edit {
    const next = withoutIdentity(edits.get(current.head_version!)!);
    if (next.zooms.length > 0) next.zooms = [];
    else if (next.end_card) {
      // Alternates, so that every outside version differs from the one before it.
      const text = next.end_card.text === 'Link în descriere' ? 'Link în bio' : 'Link în descriere';
      next.end_card = { ...next.end_card, text };
    } else {
      next.end_card = { text: 'Link în bio', duration: 1.5 };
    }
    return saveNext(current, next);
  }

  /**
   * D32 from outside: the first caption goes to the top and nothing else changes,
   * which on the example's v2 is exactly contract/examples/revise-position.json.
   */
  function saveExternalMove(current: Project): Edit {
    const next = withoutIdentity(edits.get(current.head_version!)!);
    const first = next.captions[0];
    if (!first || first.position === 'top') {
      throw error(422, {
        code: 'INVALID_INPUT',
        message: first ? `Textul „${first.text}” este deja sus.` : 'Versiunea curentă nu are niciun text de mutat.',
        retryable: false,
      });
    }
    next.captions = [{ ...first, position: 'top' }, ...next.captions.slice(1)];
    return saveNext(current, next);
  }

  function reviseFromRequest(head: Edit, request: string): Omit<Edit, 'id' | 'version'> {
    const text = plain(request);
    const aboutZoom = text.includes('zoom');
    const removes = ['scoate', 'elimina', 'fara', 'sterge', 'renunta'].some((word) => text.includes(word));
    if (aboutZoom && removes) {
      if (head.zooms.length === 0) {
        throw error(422, {
          code: 'INVALID_INPUT',
          message: 'Versiunea curentă nu are niciun zoom de scos.',
          retryable: false,
        });
      }
      return { ...withoutIdentity(head), zooms: [] };
    }
    // Free-form requests need the model behind the engine.
    throw error(503, {
      code: 'PROVIDER_UNAVAILABLE',
      message: 'Simularea înțelege doar cererea de scoatere a zoomului. Cererile libere au nevoie de motor.',
      retryable: false,
    });
  }

  return {
    mode: 'examples',

    async listStyles() {
      await wait();
      return [clone(exampleStyle)];
    },

    async upload() {
      await wait();
      const upload = clone(exampleUpload);
      // One new project per main upload.
      project = { project_id: upload.project_id, head_version: null, approved_version: null, versions: [] };
      edits = new Map();
      jobs = new Map();
      jobCounter = 0;
      failNext = false;
      conflictNext = false;
      return upload;
    },

    async createEdit(input) {
      await wait();
      const current = requireProject(input.project_id);
      if (current.head_version !== null) {
        throw error(409, {
          code: 'VERSION_CONFLICT',
          message: `Proiectul are deja un montaj. Verifică v${current.head_version}.`,
          retryable: false,
          current_version: current.head_version,
        });
      }
      return saveNext(current, { ...withoutIdentity(exampleEditV1), style: input.style_id });
    },

    async getProject(projectId) {
      await wait();
      return clone(requireProject(projectId));
    },

    async getEdit(projectId, version) {
      await wait();
      requireProject(projectId);
      const edit = edits.get(version);
      if (!edit) throw error(404, { code: 'NOT_FOUND', message: `Versiunea v${version} nu există.`, retryable: false });
      return clone(edit);
    },

    async revise(input: ReviseInput) {
      await wait();
      const current = requireProject(input.project_id);
      const head = requireHead(current, input.base_version);
      if ('request' in input) return saveNext(current, reviseFromRequest(head, input.request));
      // Manual change: the lists that were sent replace the old ones whole.
      const next = withoutIdentity(head);
      if (input.changes.zooms) next.zooms = clone(input.changes.zooms);
      if (input.changes.captions) next.captions = clone(input.changes.captions);
      return saveNext(current, next);
    },

    async restore(input) {
      await wait();
      const current = requireProject(input.project_id);
      requireHead(current, input.base_version);
      const source = edits.get(input.source_version);
      if (!source) {
        throw error(404, { code: 'NOT_FOUND', message: `Versiunea v${input.source_version} nu există.`, retryable: false });
      }
      // A restore is a new version. The approval stays where it was.
      return saveNext(current, withoutIdentity(source));
    },

    async approve(input) {
      await wait();
      const current = requireProject(input.project_id);
      const head = requireHead(current, input.base_version);
      if (input.approved) current.approved_version = head.version;
      return clone(current);
    },

    async render(input: { project_id: string; version: number; quality: RenderQuality }) {
      await wait();
      const current = requireProject(input.project_id);
      if (!edits.has(input.version)) {
        throw error(404, { code: 'NOT_FOUND', message: `Versiunea v${input.version} nu există.`, retryable: false });
      }
      if (input.quality === 'final' && current.approved_version !== input.version) {
        throw error(409, {
          code: 'NOT_APPROVED',
          message: 'Se exportă numai versiunea aprobată.',
          retryable: false,
        });
      }
      const job: Job = {
        id: `job_${pad(jobCounter)}`,
        project_id: current.project_id,
        version: input.version,
        quality: input.quality,
        status: 'queued',
        progress: 0,
        result_url: null,
        error: null,
      };
      jobCounter += 1;
      jobs.set(job.id, { job, polls: 0, fails: failNext });
      failNext = false;
      return clone(job);
    },

    async getJob(jobId) {
      await wait();
      const stored = jobs.get(jobId);
      if (!stored) throw error(404, { code: 'NOT_FOUND', message: 'Jobul nu există.', retryable: false });
      // Same steps as contract/examples/jobs.json: queued, running at 45, then the end state.
      stored.polls += 1;
      const { job } = stored;
      if (job.status === 'queued') {
        job.status = 'running';
        job.progress = 45;
      } else if (job.status === 'running') {
        if (stored.fails) {
          job.status = 'failed';
          job.error = clone(exampleJobs.failed.error);
        } else {
          job.status = 'succeeded';
          job.progress = 100;
          job.result_url = `/api/media/${job.quality === 'final' ? 'final' : 'preview'}_${pad(job.version)}`;
        }
      }
      return clone(job);
    },

    simulate: {
      async externalRevision() {
        await wait();
        if (!project || project.head_version === null) {
          throw error(404, { code: 'NOT_FOUND', message: 'Nu există un montaj de modificat.', retryable: false });
        }
        return saveExternal(project);
      },
      async externalMove() {
        await wait();
        if (!project || project.head_version === null) {
          throw error(404, { code: 'NOT_FOUND', message: 'Nu există un montaj de modificat.', retryable: false });
        }
        return saveExternalMove(project);
      },
      failNextRender() {
        failNext = true;
      },
      conflictNext() {
        conflictNext = true;
      },
    },
  };
}
