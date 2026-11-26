import { describe, expect, it } from 'vitest';
import { compareSemver } from '../src/services/updateChecker';

describe('compareSemver', () => {
  it('treats equal versions as equal', () => {
    expect(compareSemver('1.4.0', '1.4.0')).toBe(0);
  });

  it('ignores a leading v prefix', () => {
    expect(compareSemver('v2.0.0', '1.9.9')).toBeGreaterThan(0);
  });

  it('orders by major, minor and patch', () => {
    expect(compareSemver('1.10.0', '1.9.0')).toBeGreaterThan(0);
    expect(compareSemver('1.4.1', '1.4.10')).toBeLessThan(0);
  });

  it('pads missing segments with zero', () => {
    expect(compareSemver('1.4', '1.4.0')).toBe(0);
  });

  it('ignores pre-release suffixes', () => {
    expect(compareSemver('1.4.0-beta.2', '1.4.0')).toBe(0);
  });
});
