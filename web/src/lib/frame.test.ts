import { describe, expect, it } from 'vitest';
import { aspectRatio, engineLabelBottom, exportSizeLabel, ratioLabel } from './frame';

describe('ratioLabel', () => {
  it('names the common shapes', () => {
    expect(ratioLabel(540 / 960)).toBe('9:16');
    expect(ratioLabel(1920 / 1080)).toBe('16:9');
    expect(ratioLabel(1)).toBe('1:1');
  });

  it('writes a wide clip as the contract writes an aspect', () => {
    // The engine's 540p preview of a 2048×858 source, as Chrome reports it.
    expect(ratioLabel(1289 / 540)).toBe('2.39:1');
    expect(ratioLabel(2048 / 858)).toBe('2.39:1');
  });

  it('writes an unusual upright clip from its height', () => {
    expect(ratioLabel(1 / 2)).toBe('1:2.00');
  });

  it('gives nothing for a clip without a size', () => {
    expect(ratioLabel(Number.NaN)).toBe('');
    expect(ratioLabel(0)).toBe('');
  });
});

describe('engineLabelBottom', () => {
  it('matches the label measured on the upright preview', () => {
    // render.py drew it from y 32 to 65 of 960.
    expect(engineLabelBottom(540, 960) * 960).toBeCloseTo(65, 0);
  });

  it('follows the larger label of a wide preview', () => {
    // 1288×540: text at y 22, 18 px, box 8 px. Ends near y 52.
    const bottom = engineLabelBottom(1288, 540) * 540;
    expect(bottom).toBeGreaterThan(48);
    expect(bottom).toBeLessThan(56);
  });
});

describe('exportSizeLabel', () => {
  it('keeps the upright size as pixels', () => {
    expect(exportSizeLabel('9:16')).toBe('1080×1920');
    expect(exportSizeLabel(undefined)).toBe('1080×1920');
  });

  it('names any other shape instead of claiming an upright size', () => {
    expect(exportSizeLabel('2.39:1')).toBe('1080p · 2.39:1');
    expect(exportSizeLabel('16:9')).toBe('1080p · 16:9');
  });
});

describe('aspectRatio', () => {
  it('reads the shapes the studio catalogue uses', () => {
    expect(aspectRatio('9:16')).toBeCloseTo(0.5625, 4);
    expect(aspectRatio('2.39:1')).toBeCloseTo(2.39, 4);
  });

  it('agrees with ratioLabel', () => {
    expect(ratioLabel(aspectRatio('2.39:1')!)).toBe('2.39:1');
    expect(ratioLabel(aspectRatio('16:9')!)).toBe('16:9');
  });

  it('gives null for a text that is not a shape', () => {
    expect(aspectRatio('')).toBeNull();
    expect(aspectRatio('original')).toBeNull();
    expect(aspectRatio('0:16')).toBeNull();
  });
});
