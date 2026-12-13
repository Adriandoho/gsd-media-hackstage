import { MemoryRouter } from 'react-router';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Generation, Workspace } from '../../data/workspace';
import { Production } from './Production';

const stage = { id: 's1', title: 'Portret', asset_ids: [], approved_asset_id: null, feedback: null };
const job: Generation = {
  id: 'g1', stage_id: stage.id, message_id: 'm1', kind: 'character', prompt: 'Aceeași persoană, profil',
  estimated_credits: 5, references: [{ role: 'identity', asset_id: 'portrait' }],
  model: 'nano_banana_3', status: 'permission',
};

function panel(change: Partial<Generation>, desktop = false) {
  const data: Workspace = {
    project_id: 'p1', revision: 1, primary_asset_id: null, stages: [stage], steps: [stage.title], messages: [],
    generations: [{ ...job, ...change }],
    assets: [{ id: 'portrait', role: 'reference', kind: 'image', alias: '@Image1', name: 'portrait.png', duration_s: null }],
  };
  const decide = vi.fn();
  const renderStudy = vi.fn();
  const higgsfield = vi.fn();
  const html = renderToStaticMarkup(<MemoryRouter>
    <Production stage={stage} ws={{ data, busy: false, decide, renderStudy, higgsfield, codex: { desktop } }} />
  </MemoryRouter>);
  expect(higgsfield).not.toHaveBeenCalled();
  expect(decide).not.toHaveBeenCalled();
  expect(renderStudy).not.toHaveBeenCalled();
  return html;
}

describe('Production approval boundaries', () => {
  it('distinguishes portrait, flat lay and 4K identity sheet with a single quantity selector', () => {
    const native = { connector: 'higgsfield', estimated_credits: undefined } as const;
    const portrait = panel({ ...native, kind: 'portrait', model: 'text2image_soul_v2', references: [],
      resolution: '2k', aspect: '3:4' }, true);
    expect(portrait).toContain('Soul 2.0 · 3:4 · 2K');
    expect(portrait).toContain('Câte portrete?');
    const outfit = panel({ ...native, kind: 'outfit', suggested_count: 3, resolution: '2k', aspect: '3:4' }, true);
    expect(outfit).toContain('Ținută și accesorii');
    expect(outfit).toContain('Nano Banana 3 · 3:4 · 2K');
    expect(outfit.match(/aria-pressed="true"/g)).toHaveLength(1);
    const sheet = panel({ ...native, resolution: '4k', aspect: '16:9' }, true);
    expect(sheet).toContain('Nano Banana 3 · 16:9 · 4K');
    expect(sheet.match(/Câte imagini/g)).toHaveLength(1);
    expect(sheet).toContain('Vezi promptul');
    expect(sheet).not.toContain('Permit transferul');
  });

  it('only offers direct local rendering on Mac for an authorized study', () => {
    const local: Partial<Generation> = { kind: 'previs', model: 'blender', estimated_credits: 0, references: [] };
    expect(panel({ ...local, status: 'quoted' }, true)).not.toContain('Randează cu Blender');
    const approved = panel({ ...local, status: 'approved' }, true);
    expect(approved).toContain('Randează cu Blender');
    expect(approved).not.toContain('Copiază');
    expect(panel({ ...local, status: 'approved' })).toContain('Copiază');
    expect(panel({ status: 'approved' }, true)).not.toContain('Randează cu Blender');
  });

  it('separates native quotes and job receipts from the optional MCP path', () => {
    const native = { connector: 'higgsfield' } as const;
    const pending = panel({ ...native, estimated_credits: undefined }, true);
    expect(pending).toContain('Conectează Higgsfield');
    expect(pending).toContain('materialelor enumerate');
    expect(pending).not.toContain('Copiază');
    const changed = panel({ ...native, status: 'quoted', price_changed: true }, true);
    expect(changed).toContain('Prețul s-a schimbat.');
    expect(changed).toContain('5 credite');
    expect(changed).not.toContain('Aprobă și generează');
    const lost = panel({ ...native, status: 'claimed' }, true);
    expect(lost).toContain('Trimitere neconfirmată');
    expect(lost).not.toContain('Copiază');
    expect(lost).not.toContain('Aprobă');
  });

  it('discloses each input, separates permission from cost and limits the action to the correct stage', () => {
    const permission = panel({});
    expect(permission).toContain('@Image1 · identitate');
    expect(permission).toContain('Permit transferul');
    expect(permission).not.toContain('Aprobă costul');
    const quoted = panel({ status: 'quoted' });
    expect(quoted).toContain('5 credite');
    expect(quoted).toContain('Aprobă costul');
    expect(quoted).not.toContain('Permit transferul');
    expect(panel({ stage_id: 's2' })).toBe('');
  });

  it('offers the handoff only after approval and turns it into a status check after claim', () => {
    expect(panel({ status: 'approved' })).toContain('Copiază pentru AI și continuă');
    const running = panel({ status: 'running', provider_job_id: 'synthetic-job' });
    expect(running).toContain('synthetic-job');
    expect(running).toContain('Copiază pentru verificarea rezultatului');
    expect(running).not.toContain('Aprobă costul');
    expect(panel({ status: 'superseded' })).not.toContain('Copiază');
  });
});
