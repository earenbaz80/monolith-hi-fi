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
 * Cut-offs for the colour of the number. They are the ones the OLED already
 * uses to pick its glyph (65 and 25), so the two readouts agree.
 */
export const BUDS_CHARGE_MID_PCT = 65;
export const BUDS_CHARGE_LOW_PCT = 25;

/** `ok` keeps the plain ink, `mid` goes amber, `low` takes the signal colour. */
export type BudsChargeTone = 'ok' | 'mid' | 'low';

const toneOf = (percent: number): BudsChargeTone =>
  percent >= BUDS_CHARGE_MID_PCT ? 'ok' : percent >= BUDS_CHARGE_LOW_PCT ? 'mid' : 'low';

export interface BudsCharge {
  /** `L 100% · R 100%`: what the wide deck prints beside the glyph. */
  full: string;
  /** `L100·R100`: what fits in the row on the cover screen. Keeps the letters
   *  and the dot: a bare `100·100` read as two numbers with no meaning. */
  short: string;
  /** Tone of the weakest number: one bud at 15% is what needs the warning. */
  tone: BudsChargeTone;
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
    const text = `${labels.case} ${clamp(caseBattery)}%`;
    return { full: text, short: text, tone: toneOf(clamp(caseBattery)) };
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
    tone: toneOf(weakest),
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
