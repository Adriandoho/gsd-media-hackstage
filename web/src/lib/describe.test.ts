import { describe, expect, it } from 'vitest';
import type { Edit } from '../data/contract';
import { exampleEditV1, exampleEditV2, exampleRevisePosition, exampleStyle } from '../data/examples';
import { describeChange, describeCompare, describeFirst, describeRestore } from './describe';

describe('D26: text derived from the edits', () => {
  it('describes the first version from its content', () => {
    expect(describeFirst(exampleEditV1, exampleStyle.name)).toEqual({
      title: 'Primul montaj',
      changes: ['2 segmente · 3 subtitrări · 1 zoom la 1,20 s', 'Carton final „Link în bio” · 7,55 s'],
      reply: `Am montat clipul în stilul „${exampleStyle.name}”: 2 segmente, 3 subtitrări, un zoom la 1,20 s și cartonul final.`,
    });
  });

  it('describes v1 → v2 as one removed zoom and nothing else', () => {
    expect(describeChange(exampleEditV1, exampleEditV2)).toEqual({
      title: 'Zoom eliminat',
      changes: ['− Zoom la 1,20 s', '= Tăieturi, sunet și subtitrări neschimbate'],
      reply: 'Am scos zoomul de la 1,20 s. Tăieturile, sunetul și subtitrările au rămas la fel.',
    });
  });

  it('labels the two sides of the comparison', () => {
    expect(describeCompare(exampleEditV1, exampleEditV2)).toEqual({
      left: 'Cu zoom la 1,20 s',
      right: 'Fără zoom',
      note: 'Singura diferență: zoomul de la 1,20 s. Tăieturile, sunetul și subtitrările sunt identice.',
    });
  });

  it('calls a restored version a copy', () => {
    const v3: Edit = { ...exampleEditV1, id: 'edit_003', version: 3 };
    expect(describeChange(exampleEditV1, v3).title).toBe('Copie fără schimbări');
    expect(describeCompare(exampleEditV1, v3).note).toBe('Cele două versiuni au același montaj.');
  });

  it('names a changed caption and keeps the rest', () => {
    const next: Edit = {
      ...exampleEditV2,
      id: 'edit_003',
      version: 3,
      captions: exampleEditV2.captions.map((c, i) => (i === 2 ? { ...c, text: 'nou.' } : c)),
    };
    const summary = describeChange(exampleEditV2, next);
    expect(summary.title).toBe('Subtitrări modificate');
    expect(summary.changes).toEqual(['~ Subtitrare „meu.” → „nou.”', '= Tăieturi și sunet neschimbate']);
  });

  it('uses a general title for several kinds of change', () => {
    const next: Edit = { ...exampleEditV2, id: 'edit_003', version: 3, end_card: null };
    expect(describeChange(exampleEditV1, next).title).toBe('Mai multe schimbări');
  });

  it('describes a restore by its source and by what comes back', () => {
    const v3: Edit = { ...exampleEditV1, id: 'edit_003', version: 3 };
    expect(describeRestore(exampleEditV2, v3, 1)).toEqual({
      title: 'Revenire la v1',
      changes: ['= Montaj identic cu v1', '+ Zoom la 1,20 s'],
      reply: 'Am readus montajul din v1 ca v3. Aprobarea nu se mută: aprobă v3 înainte de export.',
    });
  });

  it('D32: names a caption that only changed its place', () => {
    const v3: Edit = { ...exampleEditV2, id: 'edit_003', version: 3, captions: exampleRevisePosition.changes.captions };
    expect(describeChange(exampleEditV2, v3)).toEqual({
      title: 'Text mutat sus',
      changes: ['~ Text „Ăsta” mutat sus', '= Tăieturi, sunet și text neschimbate'],
      reply: 'Am mutat textul „Ăsta” sus. Tăieturile, sunetul și textul subtitrărilor au rămas la fel.',
    });
    expect(describeCompare(exampleEditV2, v3)).toEqual({
      left: 'Text la centru',
      right: 'Text sus',
      note: 'Singura diferență: poziția textului. Tăieturile, sunetul și textul subtitrărilor sunt identice.',
    });
  });

  it('D32: a place written out that is the place of the style moves nothing', () => {
    const centred: Edit = {
      ...exampleEditV2,
      id: 'edit_003',
      version: 3,
      captions: exampleEditV2.captions.map((c) => ({ ...c, position: 'center' as const })),
    };
    expect(describeChange(exampleEditV2, centred).title).toBe('Copie fără schimbări');

    // The "original" look keeps its captions at the bottom.
    const original: Edit = { ...exampleEditV2, look: 'original' };
    const bottom: Edit = {
      ...original,
      id: 'edit_003',
      version: 3,
      captions: original.captions.map((c) => ({ ...c, position: 'bottom' as const })),
    };
    expect(describeCompare(original, bottom).note).toBe('Cele două versiuni au același montaj.');
    expect(describeChange(original, centred).title).toBe('Text mutat la centru');
  });

  it('D32: names a corrected text and its move apart, and a move that a restore brings back', () => {
    const moved: Edit = { ...exampleEditV2, id: 'edit_003', version: 3, captions: exampleRevisePosition.changes.captions };
    const both: Edit = {
      ...moved,
      id: 'edit_004',
      version: 4,
      captions: moved.captions.map((c, i) => (i === 2 ? { ...c, text: 'nou.', position: 'bottom' as const } : c)),
    };
    const summary = describeChange(moved, both);
    expect(summary.title).toBe('Mai multe schimbări');
    expect(summary.changes).toEqual([
      '~ Subtitrare „meu.” → „nou.”',
      '~ Text „nou.” mutat jos',
      '= Tăieturi și sunet neschimbate',
    ]);

    const back: Edit = { ...exampleEditV2, id: 'edit_004', version: 4 };
    expect(describeRestore(moved, back, 2).changes).toEqual(['= Montaj identic cu v2', '~ Text „Ăsta” mutat la centru']);
  });
});

describe('Project media layers', () => {
  const withVisual: Edit = { ...exampleEditV1, broll: [{ src: 'file', at: 1, duration: 2, position: 'center' }] };
  const mixed: Edit = { ...withVisual, music: { src: 'tone', at: 0.5, duration: 1, volume_db: -12 } };
  it('distinguishes a new visual, a position change and a removed insert', () => {
    expect(describeFirst(withVisual, 'Original').changes).toContain('1 inserție');
    expect(describeChange(exampleEditV1, withVisual).title).toContain('Inserții');
    expect(describeCompare(withVisual, { ...withVisual, broll: [{ ...withVisual.broll[0], position: 'full' }] }).note)
      .toContain('inserțiile vizuale');
    expect(describeChange(withVisual, exampleEditV1).title).toContain('eliminate');
  });
  it('does not describe changed sound as identical', () => {
    const diff = describeCompare(withVisual, mixed).note;
    expect(diff).toContain('pista audio');
    expect(diff).not.toContain('sunetul');
    expect(describeChange(mixed, { ...mixed, music: { ...mixed.music!, volume_db: -18 } }).title).toContain('audio');
  });
});

it('distinguishes grade, retiming and transitions even with identical source intervals', () => {
  const changed: Edit = { ...exampleEditV1,
    segments: exampleEditV1.segments.map((s) => ({ ...s, speed: 2 })),
    grade: { brightness: -0.08 }, effects: [{ kind: 'fade-in', at: 0, duration: 0.2 }] };
  expect(describeChange(exampleEditV1, changed).title).toBe('Mai multe schimbări');
  const note = describeCompare(exampleEditV1, changed).note;
  expect(note).toContain('viteza, culoarea și efectele');
  expect(note).not.toContain('sunetul');
  expect(describeFirst(changed, 'Original').reply).toContain('2,00×');
});
