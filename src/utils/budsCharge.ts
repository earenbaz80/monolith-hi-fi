import type { BudsBattery } from '../services/budsProtocol';

/**
 * Where the deck row swaps the spelled-out charge for the compact pair.
 *
 * The cut itself lives in the row's class names (`max-[460px]:hidden` for the
 * full readout, `min-[460px]:inline` for the pair) because Tailwind needs the
 * value as a literal; this constant is what the tests and the comments agree on.
 */
export const BUDS_CHARGE_BREAKPOINT_PX = 460;

/** Column labels, passed in so this module never touches the i18n context. */
export interface BudsChargeLabels {
  left: string;
  right: string;
  case: string;
}

/**
 * Cut-offs for the colour of the number. Green is only a full bud; from there
 * the number drops through yellow and amber, and the red starts where the OLED
 * glyph also says low (25).
 */
export const BUDS_CHARGE_HIGH_PCT = 60;
export const BUDS_CHARGE_LOW_PCT = 25;

/** `full` prints green, `high` yellow, `mid` amber, `low` red. */
export type BudsChargeTone = 'full' | 'high' | 'mid' | 'low';

/** The one place the four plate tones are cut from. */
export function budsChargeTone(percent: number): BudsChargeTone {
  if (percent >= 100) return 'full';
  if (percent >= BUDS_CHARGE_HIGH_PCT) return 'high';
  if (percent >= BUDS_CHARGE_LOW_PCT) return 'mid';
  return 'low';
}

/**
 * The OLED has three glyphs, not four tones: it reads the same cut-offs, so a
 * bud the plate paints yellow can never show a full battery there.
 */
export function budsGlyphTone(tone: BudsChargeTone): 'full' | 'medium' | 'low' {
  return tone === 'full' ? 'full' : tone === 'low' ? 'low' : 'medium';
}

/**
 * One label and its number, split so the row can colour the number alone and
 * leave the letter in the plain ink.
 */
export interface BudsChargeValue {
  label: string;
  /** `100%`: the wide readout. */
  fullValue: string;
  /** `100`: the compact pair, where the percent signs do not fit. */
  shortValue: string;
  tone: BudsChargeTone;
}

export interface BudsCharge {
  /** `L 100% · R 100%`: what the wide deck prints beside the glyph. */
  full: string;
  /** `L100·R100`: what fits in the row on the cover screen. Keeps the letters
   *  and the dot: a bare `100·100` read as two numbers with no meaning. */
  short: string;
  /** Tone of the weakest number: one bud at 15% is what needs the warning. */
  tone: BudsChargeTone;
  /** The same reading split label/value; the row colours these itself. */
  parts: BudsChargeValue[];
  /** True when a single case value stands in for the pair. */
  caseOnly: boolean;
}

const clamp = (value: number) => Math.round(Math.max(0, Math.min(100, value)));

const percent = (value: number | null) => (value === null ? '—%' : `${clamp(value)}%`);

/**
 * Both buds print, because a single number never says which one is the low one.
 * The case stands in only when neither earbud reports, and a bud that reports
 * nothing prints an em dash in its place instead of disappearing.
 */
export function formatBudsCharge(
  battery: BudsBattery | null | undefined,
  labels: BudsChargeLabels
): BudsCharge | null {
  if (!battery) return null;
  const { left, right, caseBattery } = battery;
  const hasLeft = typeof left === 'number';
  const hasRight = typeof right === 'number';

  if (!hasLeft && !hasRight) {
    if (typeof caseBattery !== 'number') return null;
    // The case is rare (both buds inside it) and there is room for its name:
    // a lone number would be as unreadable as the pair without letters.
    const level = clamp(caseBattery);
    const text = `${labels.case} ${level}%`;
    return {
      full: text,
      short: text,
      tone: budsChargeTone(level),
      parts: [{ label: labels.case, fullValue: `${level}%`, shortValue: `${level}%`, tone: budsChargeTone(level) }],
      caseOnly: true,
    };
  }

  const leftValue = hasLeft ? clamp(left as number) : null;
  const rightValue = hasRight ? clamp(right as number) : null;
  const weakest = Math.min(...[leftValue, rightValue].filter((value): value is number => value !== null));
  return {
    full: `${labels.left} ${leftValue === null ? '—' : `${leftValue}%`} · ${labels.right} ${
      rightValue === null ? '—' : `${rightValue}%`
    }`,
    short: `${labels.left}${leftValue === null ? '—' : leftValue}·${labels.right}${
      rightValue === null ? '—' : rightValue
    }`,
    tone: budsChargeTone(weakest),
    parts: [
      {
        label: labels.left,
        fullValue: leftValue === null ? '—' : `${leftValue}%`,
        shortValue: leftValue === null ? '—' : `${leftValue}`,
        tone: leftValue === null ? budsChargeTone(weakest) : budsChargeTone(leftValue),
      },
      {
        label: labels.right,
        fullValue: rightValue === null ? '—' : `${rightValue}%`,
        shortValue: rightValue === null ? '—' : `${rightValue}`,
        tone: rightValue === null ? budsChargeTone(weakest) : budsChargeTone(rightValue),
      },
    ],
    caseOnly: false,
  };
}

/**
 * The long readout behind the glyph's `aria-label` and `title`. Unlike the row it
 * always spells the case out, even when the buds answer: it is the place where
 * all three numbers live. A slot that did not report keeps its dash.
 */
export function formatBudsDetail(
  battery: BudsBattery | null | undefined,
  labels: BudsChargeLabels,
  fallback: string
): string {
  if (!battery) return fallback;
  return [
    `${labels.left} ${percent(battery.left)}`,
    `${labels.right} ${percent(battery.right)}`,
    `${labels.case} ${percent(battery.caseBattery)}`,
  ].join(' · ');
}
