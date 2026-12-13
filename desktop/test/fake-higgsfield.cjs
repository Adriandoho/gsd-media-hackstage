// Offline CLI peer. A desktop test can exercise billing decisions without an account or provider.
const { appendFileSync, existsSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const path = (name) => join(__dirname, name);
const flag = (name) => existsSync(path(name));
const [group, action, ...args] = process.argv.slice(2);
const method = group + ' ' + action;
appendFileSync(path('provider-calls'), JSON.stringify({ method, args }) + '\n');
const output = (value) => process.stdout.write(JSON.stringify(value) + '\n');
switch (method) {
  case 'auth login':
    writeFileSync(path('provider-login'), 'synthetic');
    break;
  case 'account status':
    if (flag('provider-out') && !flag('provider-login')) process.exit(1);
    output({ email: 'creator@example.invalid', credits: 50 });
    break;
  case 'workspace status':
    process.stdout.write('No workspace selected.\n');
    break;
  case 'upload create':
    if (!existsSync(args[0])) process.exit(1);
    output({ id: '01234567-1234-4123-a234-123456789012' });
    break;
  case 'voices list':
    output({ items: [{ id: 'voice-one', voice_type: 'preset', name: 'Voce sintetică', status: 'completed' }] });
    break;
  case 'generate cost':
    output({ credits: flag('price-changed') ? 4 : 2 });
    break;
  case 'generate create':
    if (flag('lost')) process.exit(1);
    output([require('node:crypto').randomUUID()]);
    break;
  case 'generate get':
    output({ id: args[0], job_type: 'nano_banana_3', status: flag('failed') ? 'failed' : 'running' });
    break;
  default:
    process.exit(1);
}
