import type { ActiveTab } from '../types/audio';

/** What the shell has open when the gesture arrives. */
export interface BackGestureLayers {
  isSettingsOpen: boolean;
  isQueueOpen: boolean;
  activeTab: ActiveTab;
  /**
   * True while the disc-number pass runs. Its progress line and its summary are
   * printed in the Settings panel, so that panel may not close under it.
   */
  isBackfillingTrackNumbers: boolean;
}

/** What the gesture changed, applied by the caller on its own state. */
export interface BackGestureActions {
  closeSettings: () => void;
  closeQueue: () => void;
  showPlayer: () => void;
}

/**
 * Android's back gesture, decided in one place so it can be tested without the
 * deck: it closes whatever is on top and consumes the event, and on the deck it
 * is left alone for the native side to swallow.
 *
 * The pass is the one exception. It is long, its only report lives in the
 * Settings panel, and a stray edge swipe used to take both away mid-run, so
 * while it runs the gesture is consumed but nothing closes.
 */
export function handleBackGesture(
  event: Pick<Event, 'preventDefault'>,
  layers: BackGestureLayers,
  actions: BackGestureActions
): void {
  if (layers.isSettingsOpen) {
    event.preventDefault();
    if (!layers.isBackfillingTrackNumbers) actions.closeSettings();
    return;
  }
  if (layers.isQueueOpen) {
    event.preventDefault();
    actions.closeQueue();
    return;
  }
  if (layers.activeTab !== 'player') {
    event.preventDefault();
    actions.showPlayer();
  }
}
