package com.monolith.hifi;

import android.content.ContentValues;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;
import android.webkit.JavascriptInterface;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;

/**
 * Writes a file built by the web layer into the phone's Downloads folder.
 *
 * The WebView cannot download a blob: DownloadListener never sees its contents
 * (they live inside the page) and DownloadManager only accepts a remote
 * address. That is why the library export did nothing on Android. The page
 * pushes the bytes here instead, in base64 chunks, because a
 * JavascriptInterface can only pass primitives and a library backup is tens of
 * megabytes: one string would be several copies of that in memory. Chunks are
 * appended to the same stream in call order, which is the order the JavaBridge
 * dispatches them in.
 *
 * API 29 and later write through MediaStore, so the file shows up in the
 * Downloads app. API 24-28 would need the storage permission for the public
 * folder, so there the file goes to the app's own external Downloads directory
 * and the caller reports the path it gets back.
 *
 * It says nothing on screen and in no language: every failure is a code
 * (`E_CREATE`, `E_WRITE`, …) and the web panel is what turns it into a sentence
 * in the language the app is running in. Codes instead of text so nothing in
 * the APK ends up written in one language.
 */
public class DownloadBridge {

  /** Name the web layer looks the bridge up under: window.MonolithDownloads. */
  public static final String JS_NAME = "MonolithDownloads";

  private static final String TAG = "DownloadBridge";
  private static final String DEFAULT_MIME = "application/octet-stream";
  /** Keeps a name inside the folder and inside what the filesystem accepts. */
  private static final int MAX_NAME = 120;

  // Failure codes, mapped to a message by the web layer.
  private static final String E_NAME = "E_NAME";
  private static final String E_CREATE = "E_CREATE";
  private static final String E_OPEN = "E_OPEN";
  private static final String E_STORAGE = "E_STORAGE";
  private static final String E_DIR = "E_DIR";
  private static final String E_WRITE = "E_WRITE";
  private static final String E_NOT_OPEN = "E_NOT_OPEN";
  private static final String E_DATA = "E_DATA";
  private static final String E_CLOSE = "E_CLOSE";
  private static final String E_PUBLISH = "E_PUBLISH";

  private final Context context;
  private final Object lock = new Object();

  private OutputStream stream;
  /** MediaStore entry while it is still IS_PENDING; null otherwise. */
  private Uri pendingUri;
  private String target;

  public DownloadBridge(Context context) {
    this.context = context.getApplicationContext();
  }

  /**
   * Opens the destination. Empty string means go ahead; anything else is a
   * failure code.
   */
  @JavascriptInterface
  public String begin(String name, String mimeType) {
    synchronized (lock) {
      closeQuietly();
      String safeName = sanitize(name);
      if (safeName.isEmpty()) return E_NAME;
      String mime = mimeType == null || mimeType.isEmpty() ? DEFAULT_MIME : mimeType;

      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          ContentValues values = new ContentValues();
          values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
          values.put(MediaStore.Downloads.MIME_TYPE, mime);
          values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
          values.put(MediaStore.Downloads.IS_PENDING, 1);
          Uri uri =
              context
                  .getContentResolver()
                  .insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
          if (uri == null) return E_CREATE;
          OutputStream opened = context.getContentResolver().openOutputStream(uri);
          if (opened == null) {
            context.getContentResolver().delete(uri, null, null);
            return E_OPEN;
          }
          stream = opened;
          pendingUri = uri;
          target = Environment.DIRECTORY_DOWNLOADS + "/" + safeName;
          return "";
        }

        File dir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (dir == null) return E_STORAGE;
        if (!dir.exists() && !dir.mkdirs()) return E_DIR;
        File file = new File(dir, safeName);
        stream = new FileOutputStream(file);
        target = file.getAbsolutePath();
        return "";
      } catch (IOException | RuntimeException error) {
        Log.w(TAG, "cannot open " + safeName, error);
        closeQuietly();
        return E_OPEN;
      }
    }
  }

  /** Appends one base64 chunk. Empty string means it was written. */
  @JavascriptInterface
  public String append(String base64) {
    synchronized (lock) {
      if (stream == null) return E_NOT_OPEN;
      if (base64 == null) return E_DATA;
      try {
        stream.write(Base64.decode(base64, Base64.NO_WRAP));
        return "";
      } catch (IllegalArgumentException | IOException error) {
        Log.w(TAG, "cannot write a chunk", error);
        return E_WRITE;
      }
    }
  }

  /**
   * Closes the file and publishes it: `ok|` and the path it landed on, or
   * `error|` and a failure code. Publishing is what makes the file visible in
   * Downloads.
   */
  @JavascriptInterface
  public String finish() {
    synchronized (lock) {
      if (stream == null) return "error|" + E_NOT_OPEN;
      String path = target;
      try {
        stream.flush();
        stream.close();
      } catch (IOException error) {
        Log.w(TAG, "cannot close the file", error);
        discard();
        return "error|" + E_CLOSE;
      }
      stream = null;

      if (pendingUri != null) {
        try {
          ContentValues values = new ContentValues();
          values.put(MediaStore.Downloads.IS_PENDING, 0);
          context.getContentResolver().update(pendingUri, values, null, null);
        } catch (RuntimeException error) {
          Log.w(TAG, "cannot publish the entry", error);
          discard();
          return "error|" + E_PUBLISH;
        }
        pendingUri = null;
      }

      target = null;
      return "ok|" + path;
    }
  }

  /** Abandons the download and removes whatever was written. */
  @JavascriptInterface
  public String cancel() {
    synchronized (lock) {
      closeQuietly();
      return "ok|cancelled";
    }
  }

  /** Closes the stream and deletes the destination, entry and bytes both. */
  private void discard() {
    if (pendingUri != null) {
      try {
        context.getContentResolver().delete(pendingUri, null, null);
      } catch (RuntimeException error) {
        Log.w(TAG, "cannot delete the entry", error);
      }
      pendingUri = null;
    } else if (target != null) {
      File file = new File(target);
      if (file.exists() && !file.delete()) {
        Log.w(TAG, "cannot delete " + target);
      }
    }
    target = null;
  }

  private void closeQuietly() {
    if (stream != null) {
      try {
        stream.close();
      } catch (IOException ignored) {
        // Nothing left to do: the destination is dropped either way.
      }
      stream = null;
    }
    discard();
  }

  /** A display name is not a path: separators and control characters go. */
  private static String sanitize(String name) {
    if (name == null) return "";
    String cleaned = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
    if (cleaned.length() > MAX_NAME) {
      int dot = cleaned.lastIndexOf('.');
      String extension = dot > 0 && cleaned.length() - dot <= 10 ? cleaned.substring(dot) : "";
      cleaned = cleaned.substring(0, MAX_NAME - extension.length()) + extension;
    }
    return cleaned;
  }
}
