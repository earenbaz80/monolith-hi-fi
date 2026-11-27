import { describe, expect, it } from 'vitest';
import {
  createEqualPowerFadeInCurve,
  createEqualPowerFadeOutCurve,
  scheduleFadeCurve,
} from '../src/audio/hifiEngine';

interface ScheduledEvent {
  time: number;
  duration?: number;
}

/**
 * Mirrors the rule that bit the crossfade: a curve cannot share its time range
 * with another automation event, and Chrome answers that with a
 * `NotSupportedError` that aborts the whole fade.
 */
class FakeAudioParam {
  value = 1;
  events: ScheduledEvent[] = [];

  cancelScheduledValues(time: number): void {
    this.events = this.events.filter((event) => event.time < time);
  }

  setValueAtTime(_value: number, time: number): void {
    this.events.push({ time });
  }

  setValueCurveAtTime(curve: Float32Array, time: number, duration: number): void {
    const overlaps = this.events.some(
      (event) => event.time >= time && event.time <= time + duration
    );
    if (overlaps) {
      throw new DOMException(
        'setValueCurveAtTime overlaps setValueAtTime',
        'NotSupportedError'
      );
    }
    if (curve.length < 2) throw new RangeError('curve too short');
    this.events.push({ time, duration });
  }
}

const asParam = (param: FakeAudioParam) => param as unknown as AudioParam;

describe('scheduleFadeCurve', () => {
  it('reproduces the exception the old pattern caused', () => {
    const param = new FakeAudioParam();
    expect(() => {
      param.cancelScheduledValues(0);
      param.setValueAtTime(1, 0);
      param.setValueCurveAtTime(createEqualPowerFadeInCurve(), 0, 2);
    }).toThrow(DOMException);
  });

  it('schedules the fade without a value event competing with the curve', () => {
    const param = new FakeAudioParam();
    expect(() =>
      scheduleFadeCurve(asParam(param), createEqualPowerFadeInCurve(), 0, 2)
    ).not.toThrow();
    expect(param.events).toEqual([{ time: 0, duration: 2 }]);
  });

  it('replaces a fade that is still running when a new track starts', () => {
    const param = new FakeAudioParam();
    scheduleFadeCurve(asParam(param), createEqualPowerFadeOutCurve(1), 0, 2);
    expect(() =>
      scheduleFadeCurve(asParam(param), createEqualPowerFadeOutCurve(0.4), 0.5, 2)
    ).not.toThrow();
  });
});

describe('equal-power fade curves', () => {
  it('fades in from silence to unity', () => {
    const curve = createEqualPowerFadeInCurve();
    expect(curve[0]).toBeCloseTo(0, 5);
    expect(curve[curve.length - 1]).toBeCloseTo(1, 5);
  });

  it('fades out from the current level to silence', () => {
    const curve = createEqualPowerFadeOutCurve(0.6);
    expect(curve[0]).toBeCloseTo(0.6, 5);
    expect(curve[curve.length - 1]).toBeCloseTo(0, 5);
  });

  it('never jumps on the way, so the fade stays smooth', () => {
    const curve = createEqualPowerFadeOutCurve(1);
    const steps = curve.slice(1).map((value, index) => curve[index] - value);
    for (const step of steps) {
      expect(step).toBeGreaterThanOrEqual(-1e-6);
    }
    // Equal power: the loudest step is the first one, none of them is a cliff.
    expect(Math.max(...steps)).toBeLessThan(0.1);
  });
});
