package com.monolith.hifi;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Bridge between the web player and the Android MediaSession.
 *
 * The web layer keeps owning playback: this plugin only publishes what is
 * playing to the system and forwards the transport commands back as the
 * `mediaAction` event, so the lock screen, the Bluetooth buttons and the voice
 * assistant drive the same handlers as the keyboard and the on-screen deck.
 */
@CapacitorPlugin(name = "NativeMediaSession")
public class MediaSessionPlugin extends Plugin {

  @Override
  public void load() {
    MediaPlaybackService.setActionListener(
        (action, seekMs) -> {
          JSObject data = new JSObject();
          data.put("action", action);
          if (seekMs >= 0) {
            data.put("seekTime", seekMs / 1000.0);
          }
          notifyListeners("mediaAction", data);
        });
  }

  @Override
  protected void handleOnDestroy() {
    MediaPlaybackService.setActionListener(null);
    super.handleOnDestroy();
  }

  @PluginMethod
  public void update(PluginCall call) {
    String title = call.getString("title", "");
    String artist = call.getString("artist", "");
    String album = call.getString("album", "");
    boolean playing = Boolean.TRUE.equals(call.getBoolean("playing", false));
    long positionMs = secondsToMillis(call.getDouble("position", 0.0));
    long durationMs = secondsToMillis(call.getDouble("duration", 0.0));
    String artwork = call.getString("artwork", null);

    MediaPlaybackService.update(
        getContext(), title, artist, album, playing, positionMs, durationMs, artwork);
    call.resolve();
  }

  @PluginMethod
  public void clear(PluginCall call) {
    MediaPlaybackService.clear(getContext());
    call.resolve();
  }

  private static long secondsToMillis(Double seconds) {
    if (seconds == null || seconds.isNaN() || seconds.isInfinite() || seconds <= 0) {
      return 0L;
    }
    return Math.round(seconds * 1000.0);
  }
}
