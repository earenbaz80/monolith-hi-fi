import { describe, expect, it, vi } from 'vitest';
import {
  handleBackGesture,
  type BackGestureActions,
  type BackGestureLayers,
} from '../src/utils/backGesture';

function layers(overrides: Partial<BackGestureLayers> = {}): BackGestureLayers {
  return {
    isSettingsOpen: false,
    isQueueOpen: false,
    activeTab: 'player',
    isBackfillingTrackNumbers: false,
    ...overrides,
  };
}

function actions(): BackGestureActions {
  return { closeSettings: vi.fn(), closeQueue: vi.fn(), showPlayer: vi.fn() };
}

/** The gesture as the native side sends it: a cancelable event on the window. */
function backEvent(): Event {
  return new Event('monolith:back', { cancelable: true });
}

describe('handleBackGesture with the Settings panel open', () => {
  it('does not close the panel while the number pass is running', () => {
    const event = backEvent();
    const handlers = actions();

    handleBackGesture(
      event,
      layers({ isSettingsOpen: true, isBackfillingTrackNumbers: true }),
      handlers
    );

    expect(handlers.closeSettings).not.toHaveBeenCalled();
    // Consumed all the same: the native side must not act on a gesture the
    // panel swallowed while its pass keeps running.
    expect(event.defaultPrevented).toBe(true);
  });

  it('closes the panel once the pass is not running', () => {
    const event = backEvent();
    const handlers = actions();

    handleBackGesture(event, layers({ isSettingsOpen: true }), handlers);

    expect(handlers.closeSettings).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });
});

describe('handleBackGesture on the other layers', () => {
  it('closes the queue before anything else', () => {
    const event = backEvent();
    const handlers = actions();

    handleBackGesture(event, layers({ isQueueOpen: true, activeTab: 'library' }), handlers);

    expect(handlers.closeQueue).toHaveBeenCalledTimes(1);
    expect(handlers.showPlayer).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
  });

  it('returns to the deck from another tab', () => {
    const event = backEvent();
    const handlers = actions();

    handleBackGesture(event, layers({ activeTab: 'library' }), handlers);

    expect(handlers.showPlayer).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it('leaves the gesture to the deck when nothing is open', () => {
    const event = backEvent();
    const handlers = actions();

    handleBackGesture(event, layers(), handlers);

    // Not prevented: the native side gets to swallow the swipe on the deck.
    expect(event.defaultPrevented).toBe(false);
    expect(handlers.closeSettings).not.toHaveBeenCalled();
    expect(handlers.closeQueue).not.toHaveBeenCalled();
    expect(handlers.showPlayer).not.toHaveBeenCalled();
  });
});
