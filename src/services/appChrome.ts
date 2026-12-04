import { Capacitor, registerPlugin } from '@capacitor/core';

/**
 * The phone's own status bar over the app.
 *
 * The deck fills the screen like a piece of hardware, and the system's clock,
 * battery and notification icons sat on top of it. Android hides them on
 * request, so the only thing the page needs is a switch and a place to
 * remember it: the preference lives natively so the bar is already gone when
 * the first frame is drawn.
 */
export interface StatusBarState {
  visible: boolean;
  /** Height the drawn bar takes at the top, in CSS pixels; 0 while hidden. */
  insetTop: number;
}

interface AppChromePlugin {
  setStatusBarVisible(options: { visible: boolean }): Promise<StatusBarState>;
  getStatusBarVisible(): Promise<StatusBarState>;
  getSystemInsets(): Promise<SystemInsets>;
}

/** The strips the system draws over the page, in CSS pixels. */
export interface SystemInsets {
  top: number;
  bottom: number;
  /**
   * The strip at the bottom whose taps belong to the system: the navigation
   * bar with three buttons, 0 with gestures. `env(safe-area-inset-bottom)`
   * reports the gesture handle (16px) even when the buttons are drawn, so this
   * is the number the chassis reserves space for.
   */
  tappableBottom: number;
  left: number;
  right: number;
}

const AppChrome = registerPlugin<AppChromePlugin>('AppChrome');

export function appChromeAvailable(): boolean {
  return Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('AppChrome');
}

/**
 * Shows or hides the system status bar, and reports the space it takes.
 *
 * The WebView is edge to edge, so the app has to reserve that strip itself:
 * the bar would otherwise be drawn over the top of the deck.
 */
export async function setStatusBarVisible(visible: boolean): Promise<StatusBarState | null> {
  if (!appChromeAvailable()) return null;
  try {
    const answer = await AppChrome.setStatusBarVisible({ visible });
    return { visible: Boolean(answer?.visible), insetTop: Number(answer?.insetTop) || 0 };
  } catch {
    // The activity is gone: the preference is already stored natively.
    return null;
  }
}

/** The window's insets, or null off Android (the browser, the desktop shell). */
export async function getSystemInsets(): Promise<SystemInsets | null> {
  if (!appChromeAvailable()) return null;
  try {
    const answer = await AppChrome.getSystemInsets();
    const read = (value: unknown) => {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : 0;
    };
    return {
      top: read(answer?.top),
      bottom: read(answer?.bottom),
      tappableBottom: read(answer?.tappableBottom),
      left: read(answer?.left),
      right: read(answer?.right),
    };
  } catch {
    return null;
  }
}

/** The stored preference, or null when the platform has no status bar to ask about. */
export async function getStatusBarVisible(): Promise<StatusBarState | null> {
  if (!appChromeAvailable()) return null;
  try {
    const answer = await AppChrome.getStatusBarVisible();
    return { visible: Boolean(answer?.visible), insetTop: Number(answer?.insetTop) || 0 };
  } catch {
    return null;
  }
}
