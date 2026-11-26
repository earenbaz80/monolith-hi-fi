import { useCallback, useEffect, useRef, useState } from 'react';
import type { HiFiAudioEngine } from '../audio/hifiEngine';
import { EQ_PRESETS } from '../data/tracks';

export type DspProfile = 'standard' | 'warmth' | 'direct';

interface EqSnapshot {
  eqGains: number[];
  activePresetId: string;
  pureDirect: boolean;
  analogWarmth: boolean;
}

export interface EqSettings extends EqSnapshot {
  changeEqBand: (index: number, db: number) => void;
  selectEqPreset: (presetId: string) => void;
  resetEq: () => void;
  togglePureDirect: () => void;
  toggleAnalogWarmth: () => void;
  selectDspProfile: (profile: DspProfile) => void;
  toggleBiometricMode: () => void;
}

const EQ_STORAGE_KEY = 'monolith-eq-v1';

// Start on the subtle Hi-Fi Harman curve.
const INITIAL_PRESET = EQ_PRESETS.find((preset) => preset.id === 'hifi') ?? EQ_PRESETS[0];

function defaultSnapshot(): EqSnapshot {
  return {
    eqGains: [...INITIAL_PRESET.gains],
    activePresetId: INITIAL_PRESET.id,
    pureDirect: false,
    analogWarmth: false,
  };
}

/**
 * Restores the saved curve, rejecting anything that does not match the shape of
 * the current band layout (a saved 8-band curve must not reach a 10-band EQ).
 */
function loadInitialSnapshot(): EqSnapshot {
  const fallback = defaultSnapshot();
  try {
    const raw = localStorage.getItem(EQ_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<EqSnapshot>;
    const bandCount = fallback.eqGains.length;
    const gains = Array.isArray(parsed.eqGains) ? parsed.eqGains : null;
    if (
      !gains ||
      gains.length !== bandCount ||
      !gains.every((gain) => typeof gain === 'number' && Number.isFinite(gain))
    ) {
      return fallback;
    }
    const presetId =
      typeof parsed.activePresetId === 'string' &&
      (parsed.activePresetId === 'custom' || EQ_PRESETS.some((p) => p.id === parsed.activePresetId))
        ? parsed.activePresetId
        : 'custom';
    return {
      eqGains: gains,
      activePresetId: presetId,
      pureDirect: parsed.pureDirect === true,
      analogWarmth: parsed.analogWarmth === true,
    };
  } catch {
    return fallback;
  }
}

/**
 * Owns the 10-band equaliser and the two bypass stages.
 *
 * One gesture = one `commit`: the next snapshot is written to the ref, to React
 * state and to the audio engine together, so the UI, the ref and what is
 * audible cannot drift apart. The ref is what makes two gestures inside the
 * same tick read the latest value instead of a stale render snapshot.
 *
 * The engine is a side effect, so it is never driven from inside a `setState`
 * updater: React may run updaters more than once (StrictMode, re-renders).
 * The snapshot is persisted from an effect, so it survives a reload and reaches
 * a freshly created engine through the state the player already reads.
 */
export function useEqSettings(
  getEngine: () => HiFiAudioEngine | null | undefined
): EqSettings {
  const [state, setState] = useState<EqSnapshot>(loadInitialSnapshot);
  const stateRef = useRef<EqSnapshot>(state);

  useEffect(() => {
    try {
      localStorage.setItem(EQ_STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore storage errors
    }
  }, [state]);

  const commit = useCallback(
    (patch: Partial<EqSnapshot>, applyToEngine: (engine: HiFiAudioEngine) => void) => {
      const next = { ...stateRef.current, ...patch };
      stateRef.current = next;
      setState(next);
      const engine = getEngine();
      if (engine) applyToEngine(engine);
    },
    [getEngine]
  );

  const changeEqBand = useCallback(
    (index: number, db: number) => {
      const eqGains = [...stateRef.current.eqGains];
      eqGains[index] = db;
      commit({ eqGains, activePresetId: 'custom' }, (engine) => engine.setEqGains(eqGains));
    },
    [commit]
  );

  const selectEqPreset = useCallback(
    (presetId: string) => {
      const preset = EQ_PRESETS.find((candidate) => candidate.id === presetId);
      // Unknown id: nothing is written, so state and engine stay aligned.
      if (!preset) return;
      const eqGains = [...preset.gains];
      // Bypass first, then gains: the order the engine has always received.
      commit({ eqGains, activePresetId: preset.id, pureDirect: false }, (engine) => {
        engine.setPureDirect(false);
        engine.setEqGains(eqGains);
      });
    },
    [commit]
  );

  const resetEq = useCallback(() => {
    selectEqPreset('flat');
  }, [selectEqPreset]);

  const togglePureDirect = useCallback(() => {
    const pureDirect = !stateRef.current.pureDirect;
    commit({ pureDirect }, (engine) => engine.setPureDirect(pureDirect));
  }, [commit]);

  const toggleAnalogWarmth = useCallback(() => {
    const analogWarmth = !stateRef.current.analogWarmth;
    commit({ analogWarmth }, (engine) => engine.setAnalogWarmth(analogWarmth));
  }, [commit]);

  const selectDspProfile = useCallback(
    (profile: DspProfile) => {
      const pureDirect = profile === 'direct';
      const analogWarmth = profile === 'warmth';
      commit({ pureDirect, analogWarmth }, (engine) => {
        engine.setPureDirect(pureDirect);
        engine.setAnalogWarmth(analogWarmth);
      });
    },
    [commit]
  );

  // Cycles the "biometric" DSP key: standard → warmth → direct → standard.
  const toggleBiometricMode = useCallback(() => {
    const { pureDirect, analogWarmth } = stateRef.current;
    if (!pureDirect && !analogWarmth) {
      selectDspProfile('warmth');
    } else if (analogWarmth && !pureDirect) {
      selectDspProfile('direct');
    } else {
      selectDspProfile('standard');
    }
  }, [selectDspProfile]);

  return {
    ...state,
    changeEqBand,
    selectEqPreset,
    resetEq,
    togglePureDirect,
    toggleAnalogWarmth,
    selectDspProfile,
    toggleBiometricMode,
  };
}
