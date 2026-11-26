import { useCallback, useRef, useState } from 'react';
import type { HiFiAudioEngine } from '../audio/hifiEngine';
import { EQ_PRESETS } from '../data/tracks';

export type DspProfile = 'standard' | 'warmth' | 'direct';

export interface EqSettings {
  eqGains: number[];
  activePresetId: string;
  pureDirect: boolean;
  analogWarmth: boolean;
  changeEqBand: (index: number, db: number) => void;
  selectEqPreset: (presetId: string) => void;
  resetEq: () => void;
  togglePureDirect: () => void;
  toggleAnalogWarmth: () => void;
  selectDspProfile: (profile: DspProfile) => void;
  toggleBiometricMode: () => void;
}

/**
 * Owns the 10-band equaliser and the two bypass stages. Every mutation keeps
 * the audio engine in sync, so the UI can never drift from what is audible.
 *
 * The engine is a side effect, so it is driven from the event handlers and
 * never from inside a `setState` updater: React may invoke updaters more than
 * once (StrictMode, re-renders), and they must stay pure. Each state value has
 * a ref mirror so consecutive calls in the same tick still read the latest
 * value instead of a stale render snapshot.
 */
export function useEqSettings(
  getEngine: () => HiFiAudioEngine | null | undefined,
  initialPresetId = 'hifi'
): EqSettings {
  const initialPreset = EQ_PRESETS.find((preset) => preset.id === initialPresetId) ?? EQ_PRESETS[0];
  // Start on the subtle Hi-Fi Harman curve.
  const [eqGains, setEqGainsState] = useState<number[]>(() => [...initialPreset.gains]);
  const [activePresetId, setActivePresetId] = useState<string>(initialPreset.id);
  const [pureDirect, setPureDirectState] = useState<boolean>(false);
  const [analogWarmth, setAnalogWarmthState] = useState<boolean>(false);

  const eqGainsRef = useRef<number[]>(eqGains);
  const pureDirectRef = useRef<boolean>(pureDirect);
  const analogWarmthRef = useRef<boolean>(analogWarmth);

  const applyEqGains = useCallback(
    (gains: number[]) => {
      eqGainsRef.current = gains;
      setEqGainsState(gains);
      getEngine()?.setEqGains(gains);
    },
    [getEngine]
  );

  const applyPureDirect = useCallback(
    (enabled: boolean) => {
      pureDirectRef.current = enabled;
      setPureDirectState(enabled);
      getEngine()?.setPureDirect(enabled);
    },
    [getEngine]
  );

  const applyAnalogWarmth = useCallback(
    (enabled: boolean) => {
      analogWarmthRef.current = enabled;
      setAnalogWarmthState(enabled);
      getEngine()?.setAnalogWarmth(enabled);
    },
    [getEngine]
  );

  const changeEqBand = useCallback(
    (index: number, db: number) => {
      const next = [...eqGainsRef.current];
      next[index] = db;
      applyEqGains(next);
      setActivePresetId('custom');
    },
    [applyEqGains]
  );

  const selectEqPreset = useCallback(
    (presetId: string) => {
      const found = EQ_PRESETS.find((preset) => preset.id === presetId);
      if (!found) return;
      setActivePresetId(found.id);
      // Order kept from the original implementation: bypass first, then gains.
      applyPureDirect(false);
      applyEqGains([...found.gains]);
    },
    [applyEqGains, applyPureDirect]
  );

  const resetEq = useCallback(() => {
    selectEqPreset('flat');
  }, [selectEqPreset]);

  const togglePureDirect = useCallback(() => {
    applyPureDirect(!pureDirectRef.current);
  }, [applyPureDirect]);

  const toggleAnalogWarmth = useCallback(() => {
    applyAnalogWarmth(!analogWarmthRef.current);
  }, [applyAnalogWarmth]);

  const selectDspProfile = useCallback(
    (profile: DspProfile) => {
      applyPureDirect(profile === 'direct');
      applyAnalogWarmth(profile === 'warmth');
    },
    [applyAnalogWarmth, applyPureDirect]
  );

  // Cycles the "biometric" DSP key: standard → warmth → direct → standard.
  const toggleBiometricMode = useCallback(() => {
    if (!pureDirectRef.current && !analogWarmthRef.current) {
      selectDspProfile('warmth');
    } else if (analogWarmthRef.current && !pureDirectRef.current) {
      selectDspProfile('direct');
    } else {
      selectDspProfile('standard');
    }
  }, [selectDspProfile]);

  return {
    eqGains,
    activePresetId,
    pureDirect,
    analogWarmth,
    changeEqBand,
    selectEqPreset,
    resetEq,
    togglePureDirect,
    toggleAnalogWarmth,
    selectDspProfile,
    toggleBiometricMode,
  };
}
