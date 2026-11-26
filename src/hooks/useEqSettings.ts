import { useCallback, useState } from 'react';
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
 */
export function useEqSettings(
  getEngine: () => HiFiAudioEngine | null | undefined,
  initialPresetId = 'hifi'
): EqSettings {
  const initialPreset = EQ_PRESETS.find((preset) => preset.id === initialPresetId) ?? EQ_PRESETS[0];
  // Start on the subtle Hi-Fi Harman curve.
  const [eqGains, setEqGains] = useState<number[]>(() => [...initialPreset.gains]);
  const [activePresetId, setActivePresetId] = useState<string>(initialPreset.id);
  const [pureDirect, setPureDirect] = useState<boolean>(false);
  const [analogWarmth, setAnalogWarmth] = useState<boolean>(false);

  const changeEqBand = useCallback(
    (index: number, db: number) => {
      setEqGains((prev) => {
        const next = [...prev];
        next[index] = db;
        getEngine()?.setEqGains(next);
        return next;
      });
      setActivePresetId('custom');
    },
    [getEngine]
  );

  const selectEqPreset = useCallback(
    (presetId: string) => {
      const found = EQ_PRESETS.find((preset) => preset.id === presetId);
      if (!found) return;
      setActivePresetId(found.id);
      setEqGains([...found.gains]);
      setPureDirect(false);
      const engine = getEngine();
      engine?.setPureDirect(false);
      engine?.setEqGains(found.gains);
    },
    [getEngine]
  );

  const resetEq = useCallback(() => {
    selectEqPreset('flat');
  }, [selectEqPreset]);

  const togglePureDirect = useCallback(() => {
    setPureDirect((prev) => {
      const next = !prev;
      getEngine()?.setPureDirect(next);
      return next;
    });
  }, [getEngine]);

  const toggleAnalogWarmth = useCallback(() => {
    setAnalogWarmth((prev) => {
      const next = !prev;
      getEngine()?.setAnalogWarmth(next);
      return next;
    });
  }, [getEngine]);

  const selectDspProfile = useCallback(
    (profile: DspProfile) => {
      const direct = profile === 'direct';
      const warmth = profile === 'warmth';
      setPureDirect(direct);
      setAnalogWarmth(warmth);
      const engine = getEngine();
      engine?.setPureDirect(direct);
      engine?.setAnalogWarmth(warmth);
    },
    [getEngine]
  );

  // Cycles the "biometric" DSP key: standard → warmth → direct → standard.
  const toggleBiometricMode = useCallback(() => {
    if (!pureDirect && !analogWarmth) {
      selectDspProfile('warmth');
    } else if (analogWarmth && !pureDirect) {
      selectDspProfile('direct');
    } else {
      selectDspProfile('standard');
    }
  }, [analogWarmth, pureDirect, selectDspProfile]);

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
