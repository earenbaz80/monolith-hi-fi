package com.monolith.hifi;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.drawable.Icon;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.IBinder;
import android.util.Base64;

/**
 * Foreground media session for the packaged Android app.
 *
 * A WebView never publishes a MediaSession to the system on its own, so the lock
 * screen, the Bluetooth (AVRCP) buttons and the voice assistant cannot see this
 * player. This service owns the platform MediaSession and the playback
 * notification: the Capacitor plugin feeds it metadata and state, and every
 * transport command it receives is forwarded back to the web layer, which stays
 * the single owner of playback (engine, queue, seek).
 */
public class MediaPlaybackService extends Service {

  /** Receives the transport commands coming from the system. */
  public interface ActionListener {
    void onMediaAction(String action, long seekMs);
  }

  private static final String CHANNEL_ID = "monolith-playback";
  private static final int NOTIFICATION_ID = 0x4D48; // "MH"
  private static final long NO_SEEK = -1L;
  /** The web layer sends a 320px thumbnail; this only guards a bigger payload. */
  private static final int ARTWORK_MAX_PX = 512;

  static final String ACTION_UPDATE = "com.monolith.hifi.media.UPDATE";
  static final String ACTION_TOGGLE = "com.monolith.hifi.media.TOGGLE";
  static final String ACTION_NEXT = "com.monolith.hifi.media.NEXT";
  static final String ACTION_PREV = "com.monolith.hifi.media.PREV";

  private static final String EXTRA_TITLE = "title";
  private static final String EXTRA_ARTIST = "artist";
  private static final String EXTRA_ALBUM = "album";
  private static final String EXTRA_PLAYING = "playing";
  private static final String EXTRA_POSITION = "position";
  private static final String EXTRA_DURATION = "duration";
  private static final String EXTRA_ARTWORK = "artwork";

  private static volatile ActionListener actionListener;

  private MediaSession session;
  private AudioManager audioManager;
  private AudioFocusRequest focusRequest;
  private boolean hasFocus;
  private String title = "";
  private String artist = "";
  private String album = "";
  private boolean playing;
  private long positionMs;
  private long durationMs;
  private Bitmap artwork;

  /**
   * A call or a short prompt paused the music and will hand the sound back:
   * the focus request stays registered, so the system can send the gain this
   * player is waiting for.
   */
  private boolean waitingForFocusReturn;

  /**
   * Another app took the sound (a call, a video, a game): the web layer pauses,
   * so the two players never mix. A duck request counts as a loss because the
   * focus request asks the system to pause instead of lowering the volume.
   *
   * The two losses are not the same: a transient one (a call, a prompt) comes
   * back with a gain, and the pause this listener caused is undone then. A
   * permanent one (a video, another player) does not: that sound is not coming
   * back on its own, so nothing resumes when it ends.
   */
  private final AudioManager.OnAudioFocusChangeListener focusListener =
      focusChange -> {
        if (focusChange == AudioManager.AUDIOFOCUS_LOSS) {
          hasFocus = false;
          waitingForFocusReturn = false;
          emit("pause", NO_SEEK);
        } else if (focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT
            || focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) {
          // Only a pause this loss caused is worth undoing: if the deck was
          // already stopped, the gain comes back to a player the user paused.
          waitingForFocusReturn = playing;
          hasFocus = false;
          emit("pause", NO_SEEK);
        } else if (focusChange == AudioManager.AUDIOFOCUS_GAIN && waitingForFocusReturn) {
          waitingForFocusReturn = false;
          hasFocus = true;
          emit("play", NO_SEEK);
        }
      };

  /** The plugin installs its listener here; a null listener just drops commands. */
  public static void setActionListener(ActionListener listener) {
    actionListener = listener;
  }

  /** Pushes the current track and state; also brings the service up. */
  public static void update(
      Context context,
      String title,
      String artist,
      String album,
      boolean playing,
      long positionMs,
      long durationMs,
      String artworkDataUrl) {
    Intent intent = new Intent(context, MediaPlaybackService.class);
    intent.setAction(ACTION_UPDATE);
    intent.putExtra(EXTRA_TITLE, title == null ? "" : title);
    intent.putExtra(EXTRA_ARTIST, artist == null ? "" : artist);
    intent.putExtra(EXTRA_ALBUM, album == null ? "" : album);
    intent.putExtra(EXTRA_PLAYING, playing);
    intent.putExtra(EXTRA_POSITION, positionMs);
    intent.putExtra(EXTRA_DURATION, durationMs);
    intent.putExtra(EXTRA_ARTWORK, artworkDataUrl);
    start(context, intent);
  }

  /** Tears the session down and removes the notification. */
  public static void clear(Context context) {
    // Stopping the service is the whole teardown: onDestroy releases the
    // session. Starting it just to tell it to stop would also owe Android a
    // foreground notification within five seconds.
    context.stopService(new Intent(context, MediaPlaybackService.class));
  }

  private static void start(Context context, Intent intent) {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        context.startForegroundService(intent);
      } else {
        context.startService(intent);
      }
    } catch (RuntimeException refused) {
      // Recent Android refuses to start a foreground service from the
      // background. The session keeps whatever state it already had.
      try {
        context.startService(intent);
      } catch (RuntimeException ignored) {
        // Nothing to recover: playback itself lives in the web layer.
      }
    }
  }

  private void emit(String action, long seekMs) {
    ActionListener listener = actionListener;
    if (listener != null) {
      listener.onMediaAction(action, seekMs);
    }
  }

  @Override
  public void onCreate() {
    super.onCreate();
    audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
    createChannel();
    session = new MediaSession(this, "MonolithHiFi");
    session.setFlags(
        MediaSession.FLAG_HANDLES_MEDIA_BUTTONS | MediaSession.FLAG_HANDLES_TRANSPORT_CONTROLS);
    session.setCallback(
        new MediaSession.Callback() {
          @Override
          public void onPlay() {
            emit("play", NO_SEEK);
          }

          @Override
          public void onPause() {
            emit("pause", NO_SEEK);
          }

          @Override
          public void onStop() {
            emit("stop", NO_SEEK);
          }

          @Override
          public void onSkipToNext() {
            emit("next", NO_SEEK);
          }

          @Override
          public void onSkipToPrevious() {
            emit("prev", NO_SEEK);
          }

          @Override
          public void onSeekTo(long pos) {
            emit("seek", pos);
          }
        });
    session.setActive(true);
  }

  @Override
  public int onStartCommand(Intent intent, int flags, int startId) {
    if (intent == null) {
      // The system restarted the service without state: nothing to show.
      shutdown();
      return START_NOT_STICKY;
    }

    String action = intent.getAction();
    if (ACTION_TOGGLE.equals(action)) {
      emit(playing ? "pause" : "play", NO_SEEK);
    } else if (ACTION_NEXT.equals(action)) {
      emit("next", NO_SEEK);
    } else if (ACTION_PREV.equals(action)) {
      emit("prev", NO_SEEK);
    } else if (ACTION_UPDATE.equals(action)) {
      title = valueOrEmpty(intent.getStringExtra(EXTRA_TITLE));
      artist = valueOrEmpty(intent.getStringExtra(EXTRA_ARTIST));
      album = valueOrEmpty(intent.getStringExtra(EXTRA_ALBUM));
      playing = intent.getBooleanExtra(EXTRA_PLAYING, false);
      // A play from the user ends the wait: their own focus request decides from
      // here, and a stale gain must not start the deck behind their back.
      if (playing) waitingForFocusReturn = false;
      positionMs = Math.max(0L, intent.getLongExtra(EXTRA_POSITION, 0L));
      durationMs = Math.max(0L, intent.getLongExtra(EXTRA_DURATION, 0L));
      artwork = decodeArtwork(intent.getStringExtra(EXTRA_ARTWORK));
      applyState();
    }

    // Every start ends in a foreground notification: the service is started
    // through startForegroundService, which must be answered in time or the
    // system kills the process.
    startForegroundCompat(buildNotification());
    return START_NOT_STICKY;
  }

  /**
   * Asks the system for the music focus while this player runs. Other players
   * that honour it pause, which is what keeps two songs from playing at once.
   */
  private void requestAudioFocus() {
    if (audioManager == null || hasFocus) return;
    int result;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      if (focusRequest == null) {
        focusRequest =
            new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(
                    new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                        .build())
                .setOnAudioFocusChangeListener(focusListener)
                .setWillPauseWhenDucked(true)
                .build();
      }
      result = audioManager.requestAudioFocus(focusRequest);
    } else {
      result =
          audioManager.requestAudioFocus(
              focusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN);
    }
    hasFocus = result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
  }

  private void abandonAudioFocus() {
    if (audioManager == null || !hasFocus) return;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      if (focusRequest != null) audioManager.abandonAudioFocusRequest(focusRequest);
    } else {
      audioManager.abandonAudioFocus(focusListener);
    }
    hasFocus = false;
  }

  private void applyState() {
    if (playing) {
      requestAudioFocus();
    } else if (!waitingForFocusReturn) {
      // Dropping the request here would also drop the gain that ends a call and
      // hands the sound back, so a pause caused by the loss keeps it alive.
      abandonAudioFocus();
    }

    MediaMetadata.Builder metadata =
        new MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
            .putString(MediaMetadata.METADATA_KEY_ALBUM, album)
            .putLong(MediaMetadata.METADATA_KEY_DURATION, durationMs);
    if (artwork != null) {
      // The lock screen reads ART for the current image and ALBUM_ART for the
      // players that fall back to the album's own cover.
      metadata.putBitmap(MediaMetadata.METADATA_KEY_ART, artwork);
      metadata.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, artwork);
    }
    session.setMetadata(metadata.build());

    long actions =
        PlaybackState.ACTION_PLAY
            | PlaybackState.ACTION_PAUSE
            | PlaybackState.ACTION_PLAY_PAUSE
            | PlaybackState.ACTION_SKIP_TO_NEXT
            | PlaybackState.ACTION_SKIP_TO_PREVIOUS
            | PlaybackState.ACTION_STOP
            | PlaybackState.ACTION_SEEK_TO;
    session.setPlaybackState(
        new PlaybackState.Builder()
            .setActions(actions)
            .setState(
                playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED,
                positionMs,
                playing ? 1f : 0f)
            .build());
  }

  private Notification buildNotification() {
    // The fallback keeps the notification valid before the web layer has sent
    // its first track, so the foreground call has something to show.
    String notificationTitle = title.isEmpty() ? getString(R.string.app_name) : title;

    Notification.Builder builder =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(this, CHANNEL_ID)
            : new Notification.Builder(this);

    builder
        .setSmallIcon(R.drawable.ic_stat_monolith)
        .setContentTitle(notificationTitle)
        .setContentText(artist)
        .setSubText(album)
        .setContentIntent(openPlayerIntent())
        .setVisibility(Notification.VISIBILITY_PUBLIC)
        .setOnlyAlertOnce(true)
        .setOngoing(playing)
        .addAction(
            action(
                android.R.drawable.ic_media_previous,
                0,
                ACTION_PREV,
                getString(R.string.media_action_previous)))
        .addAction(
            action(
                playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play,
                1,
                ACTION_TOGGLE,
                getString(playing ? R.string.media_action_pause : R.string.media_action_play)))
        .addAction(
            action(
                android.R.drawable.ic_media_next,
                2,
                ACTION_NEXT,
                getString(R.string.media_action_next)));

    if (artwork != null) {
      builder.setLargeIcon(artwork);
    }
    builder.setStyle(
        new Notification.MediaStyle()
            .setMediaSession(session.getSessionToken())
            .setShowActionsInCompactView(0, 1, 2));
    return builder.build();
  }

  private Notification.Action action(int iconRes, int requestCode, String action, String label) {
    Intent intent = new Intent(this, MediaPlaybackService.class).setAction(action);
    PendingIntent pending = PendingIntent.getService(this, requestCode, intent, pendingFlags());
    return new Notification.Action.Builder(Icon.createWithResource(this, iconRes), label, pending)
        .build();
  }

  private PendingIntent openPlayerIntent() {
    Intent launch = new Intent(this, MainActivity.class);
    launch.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
    return PendingIntent.getActivity(this, 3, launch, pendingFlags());
  }

  private static int pendingFlags() {
    return PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
  }

  private void createChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      return;
    }
    NotificationManager manager = getSystemService(NotificationManager.class);
    if (manager == null) {
      return;
    }
    NotificationChannel channel =
        new NotificationChannel(
            CHANNEL_ID,
            getString(R.string.media_channel_name),
            NotificationManager.IMPORTANCE_LOW);
    channel.setDescription(getString(R.string.media_channel_description));
    channel.setShowBadge(false);
    manager.createNotificationChannel(channel);
  }

  private void startForegroundCompat(Notification notification) {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        startForeground(
            NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
      } else {
        startForeground(NOTIFICATION_ID, notification);
      }
    } catch (RuntimeException error) {
      // An OEM build without the foreground-service permission still accepts a
      // plain foreground notification; the session itself is unaffected.
      try {
        startForeground(NOTIFICATION_ID, notification);
      } catch (RuntimeException ignored) {
        // Keep the session alive even without a notification.
      }
    }
  }

  private void shutdown() {
    abandonAudioFocus();
    if (session != null) {
      session.setActive(false);
      session.release();
      session = null;
    }
    stopForeground(STOP_FOREGROUND_REMOVE);
    stopSelf();
  }

  @Override
  public void onDestroy() {
    abandonAudioFocus();
    if (session != null) {
      session.setActive(false);
      session.release();
      session = null;
    }
    super.onDestroy();
  }

  @Override
  public void onTaskRemoved(Intent rootIntent) {
    // The WebView goes away with the task, so there is nothing left to control.
    shutdown();
    super.onTaskRemoved(rootIntent);
  }

  @Override
  public IBinder onBind(Intent intent) {
    return null;
  }

  /**
   * Decodes the JPEG thumbnail the web layer produced.
   *
   * A data URL is the only way a `blob:` cover can cross the bridge (Java cannot
   * resolve one) and it is already downscaled there, so this only guards against
   * a bigger image or a corrupt payload.
   */
  private static Bitmap decodeArtwork(String dataUrl) {
    if (dataUrl == null || dataUrl.isEmpty()) {
      return null;
    }
    int comma = dataUrl.indexOf(',');
    if (comma < 0) {
      return null;
    }
    try {
      byte[] bytes = Base64.decode(dataUrl.substring(comma + 1), Base64.DEFAULT);
      BitmapFactory.Options bounds = new BitmapFactory.Options();
      bounds.inJustDecodeBounds = true;
      BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
      BitmapFactory.Options options = new BitmapFactory.Options();
      options.inSampleSize = sampleSizeFor(bounds.outWidth, bounds.outHeight);
      return BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
    } catch (IllegalArgumentException malformed) {
      return null;
    }
  }

  /** Largest power-of-two subsample that keeps the image within the cap. */
  private static int sampleSizeFor(int width, int height) {
    int largest = Math.max(width, height);
    int sample = 1;
    while (largest > 0 && largest / sample > ARTWORK_MAX_PX) {
      sample *= 2;
    }
    return sample;
  }

  private static String valueOrEmpty(String value) {
    return value == null ? "" : value;
  }
}
