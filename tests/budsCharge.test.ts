import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BUDS_CHARGE_BREAKPOINT_PX, formatBudsCharge } from '../src/utils/budsCharge';

const LABELS = { left: 'L', right: 'R', case: 'Case' };

describe('formatBudsCharge', () => {
  it('prints both buds, spelled out and compact', () => {
    expect(formatBudsCharge({ left: 100, right: 87, caseBattery: 93 }, LABELS)).toEqual({
      full: 'L 100% · R 87%',
      short: 'L100·R87',
    });
  });

  it('keeps a dash for the bud that did not report', () => {
    expect(formatBudsCharge({ left: 80, right: null, caseBattery: null }, LABELS)).toEqual({
      full: 'L 80% · R —',
      short: 'L80·R—',
    });
    expect(formatBudsCharge({ left: null, right: 5, caseBattery: null }, LABELS)).toEqual({
      full: 'L — · R 5%',
      short: 'L—·R5',
    });
  });

  it('falls back to the case only when neither earbud reports', () => {
    expect(formatBudsCharge({ left: null, right: null, caseBattery: 93 }, LABELS)).toEqual({
      full: 'Case 93%',
      short: 'Case 93%',
    });
    expect(formatBudsCharge({ left: 42, right: null, caseBattery: 93 }, LABELS)?.full).toBe(
      'L 42% · R —'
    );
  });

  it('prints nothing without a battery or without a single number', () => {
    expect(formatBudsCharge(null, LABELS)).toBeNull();
    expect(formatBudsCharge(undefined, LABELS)).toBeNull();
    expect(formatBudsCharge({ left: null, right: null, caseBattery: null }, LABELS)).toBeNull();
  });

  it('clamps a byte that overshoots and rounds a fraction', () => {
    expect(formatBudsCharge({ left: 140, right: -3, caseBattery: null }, LABELS)).toEqual({
      full: 'L 100% · R 0%',
      short: 'L100·R0',
    });
    expect(formatBudsCharge({ left: 47.6, right: 47.4, caseBattery: null }, LABELS)?.short).toBe(
      'L48·R47'
    );
    expect(formatBudsCharge({ left: null, right: null, caseBattery: 99.5 }, LABELS)?.short).toBe(
      'Case 100%'
    );
  });

  it('uses the labels it is handed instead of hard-coded letters', () => {
    expect(
      formatBudsCharge({ left: 12, right: 12, caseBattery: null }, { left: 'I', right: 'D', case: 'Ladecase' })
        ?.full
    ).toBe('I 12% · D 12%');
    expect(
      formatBudsCharge({ left: null, right: null, caseBattery: 60 }, { left: 'I', right: 'D', case: 'Ladecase' })
        ?.full
    ).toBe('Ladecase 60%');
  });

  it('has the deck row cutting at the breakpoint this module declares', () => {
    const source = readFileSync(new URL('../src/components/HardwareDeck.tsx', import.meta.url), 'utf8');
    const px = BUDS_CHARGE_BREAKPOINT_PX;
    expect(source).toContain(`min-[${px}px]:inline`);
    expect(source).toContain(`max-[${px}px]:hidden`);
  });
});
