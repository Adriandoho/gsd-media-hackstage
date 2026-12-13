// Synthetic stdio peer. The Electron tests install it as "codex" in a temporary PATH.
const { createInterface } = require('node:readline');
const { randomUUID } = require('node:crypto');
const { appendFileSync, existsSync } = require('node:fs');
const { join } = require('node:path');
const output = (packet) => process.stdout.write(JSON.stringify(packet) + '\n');
const event = (method, params) => output({ method, params });
const record = (value) => appendFileSync(join(__dirname, 'calls'), JSON.stringify(value) + '\n');
const flag = (name) => existsSync(join(__dirname, name));
let signedIn = !flag('signed-out');
let turnIndex = 0;
const replies = new Map();
function tool(ids, name, args = {}, override = {}) {
  const id = randomUUID();
  return new Promise((resolve) => {
    replies.set(id, (result) => {
      record({ tool: name, success: result.success, types: result.contentItems.map((part) => part.type) });
      resolve(result);
    });
    output({ id, method: 'item/tool/call', params: {
      threadId: ids.threadId, turnId: ids.turnId, callId: id, tool: name, arguments: args, ...override,
    } });
  });
}

async function exercise(ids, request, done) {
  const call = (name, args, override) => tool(ids, name, args, override);
  const data = (result) => JSON.parse(result.contentItems[0].text);
  const workflows = data(await call('list_workflows'));
  if (workflows.workflows.length !== 14) throw new Error('Missing workflows');
  const ws = data(await call('get_brief'));
  if (ws.messages || JSON.stringify(ws).includes('secret-name')) throw new Error('Excess data');
  const editing = ws.request.room === 'editing';
  const name = editing ? 'gsd-editing' : 'gsd-studio';
  if (!data(await call('get_workflow', { name })).instructions) throw new Error('Missing workflow');
  if (editing) await call('get_project');
  if (request === 'Plan flexibil') {
    await call('reply_brief', {
      steps: ['Portret', 'Ținută', 'Fișa personajului', 'Locație', 'Cadrul de început', 'Clip'],
      stage_kinds: ['portrait', 'outfit', 'character', 'location', 'anchor', 'video'],
    });
  } else if (request === 'Propune cadrul inițial' || request.startsWith('Continuăm direct cu video')) {
    const video = request.startsWith('Continuăm');
    const references = ['identity', 'location'].map((role, i) => ({ role, asset_id: ws.stages[i + 2].approved_asset_id }));
    await call('propose_generation', {
      kind: video ? 'video' : 'anchor', stage_id: ws.stages[video ? 5 : 4].id, references,
      aspect: '9:16', prompt: 'One continuous shot at the terrace.', estimated_credits: 0,
      ...(video ? { duration_s: request.endsWith('2 secunde') ? 2 : 5 } : {}),
    });
  } else if (request === 'Da, sună bine') {
    await call('reply_brief', {
      steps: ['Portret', 'Ținută', 'Fișa personajului', 'Locație', 'Cadru de referință', 'Clip'],
      stage_kinds: ['portrait', 'outfit', 'character', 'location', 'anchor', 'video'],
      first_generation: {
        kind: 'portrait', prompt: 'Fictional 24-year-old Italian woman, brown eyes, film grain, sunset',
        aspect: '3:4', estimated_credits: 0,
      },
    });
  } else if (request.startsWith('Pregătește 2 imagini')) {
    await call('propose_generation', {
      stage_id: ws.stages[1].id, kind: 'outfit', prompt: 'White sundress and sandals',
      aspect: '3:4', estimated_credits: 0,
    });
  } else if (request === 'Character sheet @suzi cu @outfit1') {
    await call('propose_generation', {
      stage_id: ws.stages[2].id, kind: 'character', prompt: 'Match the selected hairline and shoes',
      aspect: '16:9', estimated_credits: 0,
    });
  } else if (request === 'Analizează @Image1') {
    await call('inspect_asset', { asset_id: ws.request.asset_ids[0] });
  } else if (request === 'Propune @Video1') {
    await call('propose_stage', { stage_id: ws.stages[0].id, asset_ids: [ws.assets[0].id] });
  } else if (request === 'Previz') {
    await call('propose_generation', {
      stage_id: ws.stages[0].id, kind: 'previs', prompt: 'Studiu de mișcare', estimated_credits: 0,
      scene: {
        duration_s: 1, aspect: '16:9', lens_mm: 45,
        blocks: [
          { shape: 'cylinder', size: [2, 2, 0.3], center: [0, 0, 0.15], colour: [0.07, 0.35, 0.45] },
          { shape: 'sphere', size: [1, 1, 1], center: [0, 0, 0.8], colour: [0.9, 0.25, 0.01] },
          { shape: 'box', size: [0.4, 0.4, 0.6], center: [0.7, 0, 0.6], colour: [0.8, 0.8, 0.8] },
        ],
        camera: [-1.4, 1.4].map((x) => ({ position: [x, -4.5, 1.8], target: [0, 0, 0.65] })),
      },
    });
  } else if (request === 'Character sheet @suzi') {
    const image = ws.assets.find((a) => a.handle === '@suzi');
    if (!image || ws.request.asset_ids[0] !== image.id) throw new Error('Unbound name');
    await call('propose_generation', {
      stage_id: ws.stages[0].id, kind: 'character', estimated_credits: 0, prompt: 'Aceeași persoană, trei unghiuri',
      aspect: '16:9', references: [{ asset_id: image.id, role: 'identity' }],
    });
  } else if (request === 'Imagine @Image1' || request === 'Voce') {
    const voice = request === 'Voce';
    await call('propose_generation', {
      stage_id: ws.stages[0].id, kind: voice ? 'voice' : 'frame', estimated_credits: 0,
      prompt: voice ? 'Bună dimineața' : 'Peisaj imaginar',
      ...(voice ? {} : { aspect: '16:9', references: [{ asset_id: ws.assets[0].id, role: 'style' }] }),
    });
  } else if (request === 'Cost') {
    await call('quote_higgsfield', { model: 'nano_banana_3', aspect: '9:16' });
  } else if (request === 'Scoate efectul alb-negru') {
    await call('reply_brief', { edit: { effects: [] } });
  } else if (request === 'Verifică' || request === 'Montează') {
    const inspected = await call('inspect_media', { start: 0, end: 0.5, fps: 2 });
    if (inspected.success) {
      await call('reply_brief', { edit: { keep: [{ start: 0.25, end: 1.75 }],
        effects: [{ kind: 'monochrome', at: 0, duration: 1.5 }] } });
    }
  } else {
    await call('list_projects');
    await call('start_generation');
    await call('get_brief', { project_id: 'other' });
    await call('reply_brief', { steps: ['Wrong turn'] }, { turnId: 'stale' });
    await call('reply_brief', { steps: ['Wrong thread'] }, { threadId: 'foreign' });
    const planned = await call('reply_brief', { steps: request === 'Plan invalid' ? [] : ['Clip final'] });
    await call('reply_brief', { steps: ['Duplicate'] });
    if (planned.success && request === 'Oprește planul') {
      return event('item/agentMessage/delta', { ...ids, itemId: 'stage', delta: 'Plan validat' });
    }
    if (request === 'Plan eșuat') {
      return event('turn/completed', { threadId: ids.threadId, turn: { id: ids.turnId, status: 'failed' } });
    }
  }
  done();
}
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params, error, result } = JSON.parse(line);
  if (replies.has(id)) {
    replies.get(id)(result);
    replies.delete(id);
    return;
  }
  const reply = (result) => output({ id, result });
  if (error) return record({ refused: id });
  if (method !== 'config/read') record({ method, params });
  switch (method) {
    case 'initialize':
      return reply({ userAgent: 'synthetic' });
    case 'initialized':
      return;
    case 'config/read':
      return reply({ config: {
        model_provider: 'openai', web_search: 'disabled',
        features: { shell_tool: false, hooks: false, apps: false, plugins: false },
        mcp_servers: { external: { enabled: !process.argv.includes('mcp_servers.external.enabled=false') } },
      } });
    case 'account/read':
      return reply({ requiresOpenaiAuth: true, account: !signedIn ? null : flag('api-key')
        ? { type: 'apiKey' } : { type: 'chatgpt', planType: 'plus', email: 'synthetic@example.invalid' } });
    case 'account/login/start':
      reply({ type: 'chatgpt', loginId: 'test', authUrl: flag('bad-url')
        ? 'https://auth.openai.com.invalid/oauth/authorize' : 'https://auth.openai.com/oauth/authorize?synthetic' });
      signedIn = true;
      return setTimeout(() => event('account/login/completed', { loginId: 'test', success: true }), 100);
    case 'model/list':
      return reply({ data: [
        { model: 'test-a', displayName: 'Model A', isDefault: true, defaultReasoningEffort: 'medium',
          supportedReasoningEfforts: [{ reasoningEffort: 'medium' }] },
        { model: 'test-b', displayName: 'Model B', defaultReasoningEffort: 'high',
          supportedReasoningEfforts: [{ reasoningEffort: 'high' }, { reasoningEffort: 'xhigh' }] },
      ] });
    case 'thread/start':
    case 'thread/resume':
      return reply({ thread: { id: params.threadId || randomUUID() }, modelProvider: 'openai',
        approvalPolicy: 'never', sandbox: { type: 'readOnly', networkAccess: false } });
    case 'turn/start': {
      const turnId = 'turn-' + ++turnIndex;
      const eventIds = { threadId: params.threadId, turnId, itemId: 'item' };
      const prompt = params.input[0].text;
      const request = prompt.split('\n\nCreator:\n').at(-1);
      const item = { type: 'agentMessage', id: 'item', text: 'Răspuns pentru ' + request, phase: 'final_answer' };
      const done = () => {
        event('item/completed', { ...eventIds, item });
        event('turn/completed', { threadId: params.threadId, turn: { id: turnId, items: [], status: 'completed' } });
      };
      if (request === 'Întrerupere') return process.exit(0);
      if (['Plan flexibil', 'Propune cadrul inițial', 'Continuăm direct cu video pe baza referințelor', 'Continuăm direct cu video de 2 secunde',
        'Plan', 'Plan invalid', 'Plan eșuat', 'Oprește planul', 'Propune @Video1', 'Verifică', 'Montează', 'Scoate efectul alb-negru', 'Cost', 'Previz',
        'Imagine @Image1', 'Voce', 'Character sheet @suzi', 'Da, sună bine', 'Analizează @Image1',
        'Pregătește 2 imagini pentru etapa curentă.', 'Character sheet @suzi cu @outfit1'].includes(request)) {
        // The first tool request deliberately precedes the turn/start result.
        void exercise(eventIds, request, done);
        return reply({ turn: { id: turnId, items: [], status: 'inProgress' } });
      }
      if (request === 'Rapid') done();
      reply({ turn: { id: turnId, items: [], status: 'inProgress' } });
      if (request === 'Rapid') return;
      output({ id: 501, method: 'item/commandExecution/requestApproval', params: {} });
      event('item/agentMessage/delta', { ...eventIds, turnId: 'other', delta: 'wrong turn' });
      event('item/agentMessage/delta', { ...eventIds, delta: 'Text provizoriu' });
      if (request === 'Oprire' || request === 'Suspendat') return;
      if (request === 'Eșec') {
        event('item/completed', { ...eventIds, item });
        return event('turn/completed', { threadId: params.threadId, turn: { id: turnId, status: 'failed' } });
      }
      return setTimeout(done, request === 'Conflict' ? 1400 : 550);
    }
    case 'turn/interrupt':
      reply({});
      return event('turn/completed', { threadId: params.threadId, turn: { id: params.turnId, status: 'interrupted' } });
    default:
      return output({ id, error: { code: -32601, message: 'Unexpected request' } });
  }
});
