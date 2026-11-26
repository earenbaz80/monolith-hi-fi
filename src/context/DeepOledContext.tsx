import React, { createContext, useContext } from 'react';

export type DeepOledPreference = 'auto' | 'on' | 'off';
export type DeepOledReason = 'manual' | 'battery' | 'idle' | 'hidden' | 'off' | null;

export interface DeepOledState {
  active: boolean;
  preference: DeepOledPreference;
  reason: DeepOledReason;
  batteryLevel: number | null;
  batteryCharging: boolean | null;
  setPreference?: (pref: DeepOledPreference) => void;
  cyclePreference?: () => void;
}

const DEFAULT_DEEP_OLED_STATE: DeepOledState = {
  active: false,
  preference: 'auto',
  reason: null,
  batteryLevel: null,
  batteryCharging: null,
};

export const DeepOledContext = createContext<DeepOledState>(DEFAULT_DEEP_OLED_STATE);

export const DeepOledProvider: React.FC<{
  value: DeepOledState;
  children: React.ReactNode;
}> = ({ value, children }) => {
  return <DeepOledContext.Provider value={value}>{children}</DeepOledContext.Provider>;
};

export function useDeepOled(): DeepOledState {
  return useContext(DeepOledContext);
}
