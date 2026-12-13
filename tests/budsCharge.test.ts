import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BUDS_CHARGE_BREAKPOINT_PX,
  budsChargeTone,
  budsGlyphTone,
  formatBudsCharge,
  formatBudsDetail,
} from '../src/utils/budsCharge';

const LABELS = { left: 'L', right: 'R', case: 'Case' };

describe('formatBudsCharge', () => {
  it('prints both buds, spelled out and compact', () => {
    expect(formatBudsCharge({ left: 100, right: 87, caseBattery: 93 }, LABELS)).toMatchObject({
      full: 'L 100% · R 87%',
      short: 'L100·R87',
      tone: 'high',
    });
  });

  it('keeps a dash for the bud that did not report', () => {
    expect(formatBudsCharge({ left: 80, right: null, caseBattery: null }, LABELS)).toMatchObject({
      full: 'L 80% · R —',
      short: 'L80·R—',
      tone: 'high',
    });
    expect(formatBudsCharge({ left: null, right: 5, caseBattery: null }, LABELS)).toMatchObject({
      full: 'L — · R 5%',
      short: 'L—·R5',
      tone: 'low',
    });
  });

  it('falls back to the case only when neither earbud reports', () => {
    expect(formatBudsCharge({ left: null, right: null, caseBattery: 93 }, LABELS)).toMatchObject({
      full: 'Case 93%',
      short: 'Case 93%',
      tone: 'high',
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
    expect(formatBudsCharge({ left: 140, right: -3, caseBattery: null }, LABELS)).toMatchObject({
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

  it('tones the number by the weakest bud: green only at full, then yellow, amber, red', () => {
    const tone = (left: number | null, right: number | null) =>
      formatBudsCharge({ left, right, caseBattery: null }, LABELS)?.tone;
    expect(tone(100, 100)).toBe('full');
    // One step down is already out of green.
    expect(tone(99, 100)).toBe('high');
    expect(tone(60, 100)).toBe('high');
    expect(tone(59, 100)).toBe('mid');
    expect(tone(25, 100)).toBe('mid');
    expect(tone(24, 100)).toBe('low');
    // A bud that did not report cannot set the tone.
    expect(tone(80, null)).toBe('high');
    expect(tone(10, null)).toBe('low');
    // The case only stands in when neither bud reports, and tones the same way.
    expect(formatBudsCharge({ left: null, right: null, caseBattery: 20 }, LABELS)?.tone).toBe('low');
  });

  it('tones each number on its own and keeps the labels apart', () => {
    const charge = formatBudsCharge({ left: 100, right: 66, caseBattery: null }, LABELS);
    expect(charge?.parts).toEqual([
      { label: 'L', fullValue: '100%', shortValue: '100', tone: 'full' },
      { label: 'R', fullValue: '66%', shortValue: '66', tone: 'high' },
    ]);
    expect(charge?.caseOnly).toBe(false);

    // One bud drains: only its own number turns amber, the other stays green.
    const uneven = formatBudsCharge({ left: 100, right: 40, caseBattery: null }, LABELS);
    expect(uneven?.parts.map((part) => part.tone)).toEqual(['full', 'mid']);
    expect(uneven?.tone).toBe('mid');

    // The case, when it stands in, is a single labelled value.
    const onlyCase = formatBudsCharge({ left: null, right: null, caseBattery: 20 }, LABELS);
    expect(onlyCase?.parts).toEqual([
      { label: 'Case', fullValue: '20%', shortValue: '20%', tone: 'low' },
    ]);
    expect(onlyCase?.caseOnly).toBe(true);
  });

  it('gives the OLED glyph the same cuts as the plate', () => {
    // The panel has three glyphs, so the two middle tones share the medium one.
    expect(budsGlyphTone('full')).toBe('full');
    expect(budsGlyphTone('high')).toBe('medium');
    expect(budsGlyphTone('mid')).toBe('medium');
    expect(budsGlyphTone('low')).toBe('low');
    // 66% is yellow on the plate, so the glyph must not read as full either.
    expect(budsGlyphTone(budsChargeTone(66))).toBe('medium');
    expect(budsGlyphTone(budsChargeTone(100))).toBe('full');
    expect(budsGlyphTone(budsChargeTone(24))).toBe('low');
  });
});
