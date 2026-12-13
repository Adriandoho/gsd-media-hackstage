import { randomUUID } from 'node:crypto';
import { workerJson } from './protocol.mjs';

const proposals = new Set(['reply_brief', 'propose_stage', 'propose_generation']);
const result = (text, success = false) => ({ success, contentItems: [{ type: 'inputText', text }] });
const unavailable = () => result('Unavailable for this request. Do not retry.');
// Only these engine errors have fixed, creator-facing copy. Never expose raw validation or CLI details.
const proposalErrors = new Set(['STAGE_KIND', 'STAGE_TARGET', 'STAGE_APPROVED', 'STAGE_RUNNING', 'STAGE_SKIPPED',
  'VIDEO_REQUESTED', 'VIDEO_DURATION', 'REFERENCE_MISMATCH', 'IDENTITY_REQUIRED', 'SOURCE_SELECTED']);

// One instance per turn. The model never chooses the project, revision, message,
// permission, provider quote or destination of a write.
export class BriefTools {
  constructor(socketPath, run, catalog) {
    this.socketPath = socketPath;
    this.base = '/internal/projects/' + run.project;
    this.context = { revision: run.revision, reply_to: run.message };
    this.names = new Set(catalog.map((tool) => tool.name));
    this.calls = new Set();
    this.open = true;
    // A server request can arrive just before the turn/start response. Serialize
    // calls from the same turn so a parallel call cannot race a creator decision.
    const { promise, resolve } = Promise.withResolvers();
    this.queue = promise;
    this.ready = (turnId) => {
      this.turnId = turnId;
      resolve();
    };
  }

  close() {
    this.open = false;
    this.ready(null);
    this.resolve?.(false);
    this.resolve = null;
    this.permission = null;
    this.activity = null;
  }

  decide({ id, allow }) {
    if (!this.open || !this.permission || this.permission.id !== id || typeof allow !== 'boolean') return false;
    this.permission = null;
    this.resolve(allow);
    this.resolve = null;
    return true;
  }

  call(params) {
    const output = this.queue.then(async () => {
      if (!this.open || !this.turnId || params.turnId !== this.turnId || params.namespace != null ||
          !this.names.has(params.tool) || typeof params.callId !== 'string' || !params.callId ||
          this.calls.has(params.callId) || this.calls.size >= 80) return unavailable();
      this.calls.add(params.callId);
      this.activity = params.tool;
      try {
        const response = await this.execute({ tool: params.tool, arguments: params.arguments });
        return this.open ? response : unavailable();
      } catch (error) {
        if (proposals.has(params.tool) && proposalErrors.has(error.problem?.code)) {
          this.reason = error.problem.message;
          return result(this.reason + ' Do not retry or claim success.');
        }
        if (error.status === 409) this.conflict = true;
        if (proposals.has(params.tool) && error.status === 404) this.reason = 'Etapa sau materialul lipsește din proiect.';
        if (proposals.has(params.tool) && error.status === 422) {
          this.reason = params.tool === 'reply_brief' ? 'Verifică etapele și tipurile din plan sau datele montajului.'
            : 'Verifică tipul cerut, formatul și referințele din proiect.';
        }
        if (this.reason) return result(this.reason + ' Do not retry or claim success.');
        return result('Tool failed or input rejected. Do not retry or claim success.');
      } finally {
        this.activity = null;
      }
    });
    this.queue = output.then(() => undefined);
    return output;
  }

  async execute(call) {
    if (this.conflict || this.proposal || this.rejected) return unavailable();
    const proposal = proposals.has(call.tool);
    if (proposal) this.rejected = true;
    const body = { ...this.context, call, quote: this.quote };
    const read = () => workerJson(this.socketPath, this.base + '/codex-tool', body, 120_000);
    let response = await read();
    if (!this.open) return unavailable();
    if (response.permission) {
      const { kind } = response.permission;
      if (kind === 'quote' && this.quoted) return unavailable();
      if (kind === 'quote') this.quoted = true;
      let allow = kind === 'media' ? this.media : undefined;
      if (allow === undefined) {
        this.permission = { ...response.permission, id: randomUUID() };
        allow = await new Promise((resolve) => { this.resolve = resolve; });
        if (kind === 'media') this.media = allow;
      }
      if (!allow || !this.open) return result('Creator declined. Do not ask again. Explain the limitation.');
      body.permission = kind;
      response = await read();
      if (!this.open || response.permission) return unavailable();
    }
    if (proposal && response.staged) {
      this.proposal = call;
      this.rejected = false;
      return result('Validated. Finish with one short final answer. GSD commits both together. No more calls.', true);
    }
    if (call.tool === 'quote_higgsfield') this.quote = response.data;
    if (response.contentItems) return { success: true, contentItems: response.contentItems };
    return result(JSON.stringify(response.data), true);
  }

  commit(text) {
    return workerJson(this.socketPath, this.base + '/codex-reply', {
      ...this.context, text, proposal: this.proposal, quote: this.quote,
    });
  }
}
