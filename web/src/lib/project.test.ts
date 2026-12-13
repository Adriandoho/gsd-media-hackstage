import { describe, expect, it } from 'vitest';
import { projectTitle } from './project';

describe('projectTitle', () => {
  it('says there is no project yet', () => {
    expect(projectTitle(null)).toBe('Proiect nou');
  });

  it('is the name of the picked file, without the extension', () => {
    expect(projectTitle({ name: '01-valusis.mp4', url: 'blob:x' })).toBe('01-valusis');
    expect(projectTitle({ name: 'ceas.final.MP4', url: 'blob:x' })).toBe('ceas.final');
  });

  it('names the example opened without a clip', () => {
    expect(projectTitle({ name: 'Fără clip', url: null })).toBe('Proiect de exemplu');
  });
});
