import { describe, expect, it } from 'vitest';
import { heardVersion } from './compareSound';

describe('the sound of a compared pair', () => {
  const pair = { left: 2, right: 3 };

  it('is the newer version until the creator picks', () => {
    expect(heardVersion(pair, null)).toBe(3);
  });

  it('is the version the creator picked, either side', () => {
    expect(heardVersion(pair, { ...pair, version: 2 })).toBe(2);
    expect(heardVersion(pair, { ...pair, version: 3 })).toBe(3);
  });

  it('goes back to the newer version when the pair changes', () => {
    // v2 was picked while comparing v2 with v3. Then v4 arrives and the pair is v3 with v4.
    expect(heardVersion({ left: 3, right: 4 }, { ...pair, version: 2 })).toBe(4);
    // The newer side of the old pair is the older side of the new one: it is not kept either.
    expect(heardVersion({ left: 3, right: 4 }, { ...pair, version: 3 })).toBe(4);
    // The same newer version against another older one.
    expect(heardVersion({ left: 1, right: 3 }, { ...pair, version: 2 })).toBe(3);
  });

  it('ignores a pick that names a version outside the pair', () => {
    expect(heardVersion(pair, { ...pair, version: 7 })).toBe(3);
  });
});
