import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BUDS_CHARGE_BREAKPOINT_PX,
  formatBudsCharge,
  formatBudsDetail,
} from '../src/utils/budsCharge';

const LABELS = { left: 'L', right: 'R', case: 'Case' };

describe('formatBudsCharge', () => {
  it('prints both buds, spelled out and compact', () => {
    expect(formatBudsCharge({ left: 100, right: 87, caseBattery: 93 }, LABELS)).toEqual({
      full: 'L 100% · R 87%',
      short: 'L100·R87',
      tone: 'ok',
    });
  });

  it('keeps a dash for the bud that did not report', () => {
    expect(formatBudsCharge({ left: 80, right: null, caseBattery: null }, LABELS)).toEqual({
      full: 'L 80% · R —',
      short: 'L80·R—',
      tone: 'ok',
    });
    expect(formatBudsCharge({ left: null, right: 5, caseBattery: null }, LABELS)).toEqual({
      full: 'L — · R 5%',
      short: 'L—·R5',
      tone: 'low',
    });
  });

  it('falls back to the case only when neither earbud reports', () => {
    expect(formatBudsCharge({ left: null, right: null, caseBattery: 93 }, LABELS)).toEqual({
      full: 'Case 93%',
      short: 'Case 93%',
      tone: 'ok',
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
      tone: 'low',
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

describe('formatBudsDetail', () => {
  it('spells out both buds and the case', () => {
    expect(formatBudsDetail({ left: 100, right: 87, caseBattery: 93 }, LABELS, 'Earbuds')).toBe(
      'L 100% · R 87% · Case 93%'
    );
  });

  it('keeps the slot and the dash when something did not report', () => {
    expect(formatBudsDetail({ left: 80, right: null, caseBattery: null }, LABELS, 'Earbuds')).toBe(
      'L 80% · R —% · Case —%'
    );
  });

  it('names the pair when no battery arrived at all', () => {
    expect(formatBudsDetail(null, LABELS, 'Earbuds')).toBe('Earbuds');
    expect(formatBudsDetail(undefined, LABELS, 'Earbuds')).toBe('Earbuds');
  });

  it('clamps like the row does, so both readouts agree', () => {
    expect(formatBudsDetail({ left: 140, right: 47.6, caseBattery: -3 }, LABELS, 'Earbuds')).toBe(
      'L 100% · R 48% · Case 0%'
    );
  });

  it('tones the number by the weakest bud, on the OLED cut-offs', () => {
    const tone = (left: number | null, right: number | null) =>
      formatBudsCharge({ left, right, caseBattery: null }, LABELS)?.tone;
    expect(tone(100, 100)).toBe('ok');
    expect(tone(65, 90)).toBe('ok');
    expect(tone(64, 90)).toBe('mid');
    expect(tone(25, 90)).toBe('mid');
    expect(tone(24, 90)).toBe('low');
    // A bud that did not report cannot set the tone.
    expect(tone(80, null)).toBe('ok');
    expect(tone(10, null)).toBe('low');
    // The case only stands in when neither bud reports, and tones the same way.
    expect(formatBudsCharge({ left: null, right: null, caseBattery: 20 }, LABELS)?.tone).toBe('low');
  });
});
