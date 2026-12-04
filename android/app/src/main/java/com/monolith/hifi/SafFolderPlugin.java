package com.monolith.hifi;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.SystemClock;
import android.provider.DocumentsContract;
import android.util.Base64;
import android.util.Log;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.concurrent.atomic.AtomicLong;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Folder access through the Storage Access Framework.
 *
 * The WebView cannot hand a directory to the page: `showDirectoryPicker` is a
 * stub on Android that rejects the same way a cancellation does. This plugin
 * picks a tree with ACTION_OPEN_DOCUMENT_TREE, keeps the granted permission
 * across launches, lists the audio inside it and hands the bytes to the web
 * layer one file at a time.
 */
@CapacitorPlugin(name = "SafFolder")
public class SafFolderPlugin extends Plugin {

  /** Temporary: logcat tag for the page timings of a folder walk. */
  private static final String TAG = "SafFolder";

  /** Extensions the library understands; the folder may hold anything else. */
  private static final String[] AUDIO_EXTENSIONS = {
    "mp3", "flac", "m4a", "aac", "ogg", "oga", "opus", "wav", "aiff", "aif", "wma", "mp4", "m4b", "ape"
  };

  /** Playlists answer audio/* and would otherwise be walked as tracks. */
  private static final String[] PLAYLIST_EXTENSIONS = { "m3u", "m3u8", "pls" };

  private static final int MAX_DEPTH = 12;

  /** Where the copies handed to the page live, inside the app cache. */
  private static final String SAF_CACHE_DIR = "saf";

  /** Ceiling for that folder: a window of recent files, not a mirror. */
  private static final long CACHE_MAX_BYTES = 200L * 1024 * 1024;

  /**
   * A copy this new may still be on its way to the page: the page fetches it
   * right after the call resolves, and the pass parses tags in between.
   */
  private static final long CACHE_GRACE_MS = 10_000;

  /**
   * Bytes copied before readFile trims the cache again. A pass over a big
   * library copies tens of gigabytes; waiting for the end of the scan would fill
   * the phone first.
   */
  private static final long CACHE_PRUNE_EVERY_BYTES = 128L * 1024 * 1024;

  private final AtomicLong copiedSincePrune = new AtomicLong();

  private static final int MAX_BASE64_BYTES = 64 * 1024 * 1024;

  /**
   * Header ceiling for a tag read. An ID3v2 tag carries the cover art, and a
   * 1000 px JPEG fits well inside a mebibyte; the container headers the page
   * parses live in the first 256 KiB.
   */
  private static final int MAX_HEAD_BYTES = 1024 * 1024;

  /** MediaFormat keeps the key private; the track format still holds the value. */
  private static final String KEY_BITS_PER_SAMPLE = "bits-per-sample";
  private static final int DEFAULT_PAGE_SIZE = 300;

  /**
   * One walk per tree, resumed page by page. Holding the whole tree first made
   * the first page wait for every directory: on a real music folder that was a
   * minute of nothing. The walker keeps the stack of directories still to visit
   * and hands out what it has.
   */
  private static final class Walker {
    final Uri tree;
    final ArrayDeque<String[]> pending = new ArrayDeque<>();
    final List<JSObject> ready = new ArrayList<>();
    int emitted = 0;
    boolean done = false;

    Walker(Uri tree) {
      this.tree = tree;
      this.pending.push(new String[] { DocumentsContract.getTreeDocumentId(tree), "" });
    }
  }

  private final Map<String, Walker> walkers = new HashMap<>();

  @PluginMethod
  public void pickFolder(PluginCall call) {
    Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
    intent.addFlags(
      Intent.FLAG_GRANT_READ_URI_PERMISSION
        | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
    );
    walkers.clear();
    startActivityForResult(call, intent, "handlePickedFolder");
  }

  @ActivityCallback
  private void handlePickedFolder(PluginCall call, ActivityResult result) {
    if (call == null) return;
    Uri tree = result.getData() == null ? null : result.getData().getData();
    if (result.getResultCode() != Activity.RESULT_OK || tree == null) {
      call.reject("Folder selection cancelled", "CANCELLED");
      return;
    }

    // The grant has to outlive the activity result or the next launch of the
    // app finds a folder it is no longer allowed to read.
    try {
      getContext()
        .getContentResolver()
        .takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION);
    } catch (SecurityException ignored) {
      // The listing below still works with the transient grant; a later scan
      // will report the lost permission instead of failing here.
    }

    // Only the folder itself is answered here: this callback runs on the UI
    // thread, and walking a real music tree inside it froze the window black.
    JSObject out = new JSObject();
    out.put("uri", tree.toString());
    try {
      out.put("name", queryDisplayName(tree, DocumentsContract.getTreeDocumentId(tree)));
    } catch (Exception e) {
      out.put("name", "Carpeta local");
    }
    call.resolve(out);
  }

  /**
   * One page of the tree: { uri, total, offset, entries, done }. The worker
   * thread walks only as far as this page needs, so the first batch of files
   * lands while the provider is still being read. `total` counts what has been
   * found so far and `done` says whether the tree is exhausted.
   */
  @PluginMethod
  public void listFolder(PluginCall call) {
    String raw = call.getString("uri");
    if (raw == null) {
      call.reject("Missing uri");
      return;
    }
    int offset = Math.max(0, call.getInt("offset", 0));
    int limit = Math.max(1, call.getInt("limit", DEFAULT_PAGE_SIZE));
    Uri tree = Uri.parse(raw);

    // Temporary measurement: each page is timed where it runs, not inferred
    // from the gap between the calls the page makes.
    long startedAt = SystemClock.elapsedRealtime();
    Log.i(TAG, "listFolder start offset=" + offset + " limit=" + limit + " uri=" + raw);

    new Thread(() -> {
      try {
        List<JSObject> entries;
        boolean finished;
        int total;
        synchronized (this) {
          Walker walker = walkerFor(raw, tree, offset == 0);
          while (!walker.done && walker.ready.size() < limit) step(walker);
          int count = Math.min(limit, walker.ready.size());
          entries = new ArrayList<>(walker.ready.subList(0, count));
          walker.ready.subList(0, count).clear();
          walker.emitted += count;
          finished = walker.done && walker.ready.isEmpty();
          if (finished) walkers.remove(raw);
          total = walker.emitted;
        }

        JSArray page = new JSArray();
        for (JSObject entry : entries) page.put(entry);

        JSObject out = new JSObject();
        out.put("uri", raw);
        out.put("total", total);
        out.put("offset", offset);
        out.put("entries", page);
        out.put("done", finished);
        Log.i(
          TAG,
          "listFolder end offset=" + offset
            + " entries=" + entries.size()
            + " total=" + total
            + " done=" + finished
            + " ms=" + (SystemClock.elapsedRealtime() - startedAt)
        );
        call.resolve(out);
      } catch (SecurityException e) {
        Log.w(TAG, "listFolder offset=" + offset + " permission lost after " + (SystemClock.elapsedRealtime() - startedAt) + "ms");
        call.reject("Permission lost", "PERMISSION_LOST");
      } catch (Exception e) {
        Log.w(TAG, "listFolder offset=" + offset + " failed after " + (SystemClock.elapsedRealtime() - startedAt) + "ms: " + e);
        call.reject(e.getMessage() == null ? "Listing failed" : e.getMessage());
      }
    }, "SafFolderList").start();
  }

  /**
   * Drops the permission of a folder the library no longer lists. The system
   * keeps a tree grant until the app gives it back, uninstalls or the user
   * revokes it by hand.
   */
  @PluginMethod
  public void releaseFolder(PluginCall call) {
    String raw = call.getString("uri");
    if (raw == null) {
      call.reject("Missing uri");
      return;
    }
    try {
      getContext()
        .getContentResolver()
        .releasePersistableUriPermission(Uri.parse(raw), Intent.FLAG_GRANT_READ_URI_PERMISSION);
      call.resolve();
    } catch (SecurityException e) {
      // Nothing was granted for that tree: the outcome is the same either way.
      call.resolve();
    } catch (Exception e) {
      call.reject(e.getMessage() == null ? "Release failed" : e.getMessage());
    }
  }

  /**
   * Copies one document into the app cache and returns its path, which the web
   * layer turns into a URL with Capacitor.convertFileSrc.
   */
  @PluginMethod
  public void readFile(PluginCall call) {
    String rawTree = call.getString("uri");
    String documentId = call.getString("documentId");
    String name = call.getString("name");
    if (rawTree == null || documentId == null || name == null) {
      call.reject("Missing uri, documentId or name");
      return;
    }
    // The copy walks a provider stream: it leaves the bridge thread so a dozen
    // tag reads in flight do not hold the window.
    startLowPriority("SafFolderRead", () -> copyDocument(call, rawTree, documentId, name));
  }

  /**
   * Runs one document read on its own thread at the lowest Java priority (1),
   * the way a media scanner keeps its file IO out of the UI's way. The page
   * cannot lower the priority of the WebView thread, but the copy is the part
   * the plugin owns, so this is where a scan can ask for less scheduler time.
   */
  private void startLowPriority(String name, Runnable body) {
    Thread thread = new Thread(body, name);
    thread.setPriority(Thread.MIN_PRIORITY);
    thread.start();
  }

  /** Body of readFile, already off the bridge thread. */
  private void copyDocument(PluginCall call, String rawTree, String documentId, String name) {
    try {
      File target = cacheTarget(name);
      Uri document = DocumentsContract.buildDocumentUriUsingTree(Uri.parse(rawTree), documentId);
      try (
        InputStream in = getContext().getContentResolver().openInputStream(document);
        OutputStream out = new FileOutputStream(target)
      ) {
        if (in == null) {
          call.reject("Cannot open " + name);
          return;
        }
        copy(in, out);
      }
      if (copiedSincePrune.addAndGet(target.length()) >= CACHE_PRUNE_EVERY_BYTES) {
        copiedSincePrune.set(0);
        try {
          pruneCacheDir(CACHE_MAX_BYTES);
        } catch (Exception ignored) {
          // Trimming mid-scan is housekeeping: the copy already succeeded.
        }
      }
      JSObject ret = new JSObject();
      ret.put("path", target.getAbsolutePath());
      ret.put("size", target.length());
      call.resolve(ret);
    } catch (SecurityException e) {
      call.reject("Permission lost", "PERMISSION_LOST");
    } catch (Exception e) {
      call.reject(e.getMessage() == null ? "Read failed" : e.getMessage());
    }
  }

  /**
   * Tags without copying the file: the page gets the head of the document plus
   * the fields the platform already decoded.
   *
   * The tag pass used to call readFile for every track, which fetched the whole
   * file into the WebView; over a library of hi-res files the renderer's
   * blob_storage grew to gigabytes until the system killed it. Tags live in the
   * first few hundred kilobytes, so only those cross the bridge.
   */
  @PluginMethod
  public void readFileHead(PluginCall call) {
    String rawTree = call.getString("uri");
    String documentId = call.getString("documentId");
    if (rawTree == null || documentId == null) {
      call.reject("Missing uri or documentId");
      return;
    }
    Object requestedMax = call.getData().opt("maxBytes");
    int cap = requestedMax instanceof Number && ((Number) requestedMax).intValue() > 0
      ? Math.min(((Number) requestedMax).intValue(), MAX_HEAD_BYTES)
      : MAX_HEAD_BYTES;
    // Same reason as readFile: a dozen reads in flight must not hold a thread
    // the window waits on.
    startLowPriority("SafFolderHead", () -> readHead(call, rawTree, documentId, cap));
  }

  /** Body of readFileHead, already off the bridge thread. */
  private void readHead(PluginCall call, String rawTree, String documentId, int cap) {
    try {
      Uri document = DocumentsContract.buildDocumentUriUsingTree(Uri.parse(rawTree), documentId);
      ContentResolver resolver = getContext().getContentResolver();
      JSObject ret = new JSObject();
      try (InputStream in = resolver.openInputStream(document)) {
        if (in == null) {
          call.reject("Cannot open document");
          return;
        }
        ByteArrayOutputStream buffer = new ByteArrayOutputStream(Math.min(cap, 64 * 1024));
        byte[] chunk = new byte[64 * 1024];
        int total = 0;
        int read;
        while (total < cap) {
          read = in.read(chunk, 0, Math.min(chunk.length, cap - total));
          if (read == -1) break;
          buffer.write(chunk, 0, read);
          total += read;
        }
        ret.put("data", Base64.encodeToString(buffer.toByteArray(), Base64.NO_WRAP));
        ret.put("headBytes", total);
      }
      appendPlatformTags(resolver, document, ret);
      call.resolve(ret);
    } catch (SecurityException e) {
      call.reject("Permission lost", "PERMISSION_LOST");
    } catch (Exception e) {
      call.reject(e.getMessage() == null ? "Read failed" : e.getMessage());
    }
  }

  /**
   * Cover art of a document, read by the platform.
   *
   * The tag pass only sees the first megabyte of a file, and a cover frame can
   * end well past it (a 2 MB scan is common), so the page never got that art.
   * The platform walks the tags to the picture itself, with no copy of the audio.
   */
  @PluginMethod
  public void readEmbeddedPicture(PluginCall call) {
    String rawTree = call.getString("uri");
    String documentId = call.getString("documentId");
    if (rawTree == null || documentId == null) {
      call.reject("Missing uri or documentId");
      return;
    }
    startLowPriority("SafFolderArt", () -> readPicture(call, rawTree, documentId));
  }

  /** Body of readEmbeddedPicture, already off the bridge thread. */
  private void readPicture(PluginCall call, String rawTree, String documentId) {
    MediaMetadataRetriever retriever = new MediaMetadataRetriever();
    try {
      Uri document = DocumentsContract.buildDocumentUriUsingTree(Uri.parse(rawTree), documentId);
      retriever.setDataSource(getContext(), document);
      byte[] art = retriever.getEmbeddedPicture();
      JSObject ret = new JSObject();
      if (art == null || art.length == 0) {
        // No picture in this file: an answer, not an error, so the page does
        // not ask again on every render.
        ret.put("data", "");
        call.resolve(ret);
        return;
      }
      ret.put("data", Base64.encodeToString(art, Base64.NO_WRAP));
      ret.put("size", art.length);
      ret.put("mime", sniffImageMime(art));
      call.resolve(ret);
    } catch (SecurityException e) {
      call.reject("Permission lost", "PERMISSION_LOST");
    } catch (Exception e) {
      call.reject(e.getMessage() == null ? "Read failed" : e.getMessage());
    } finally {
      try {
        retriever.release();
      } catch (Exception ignored) {
        // Nothing left to free.
      }
    }
  }

  /** Type of an image from its first bytes; the tags rarely state it. */
  private static String sniffImageMime(byte[] bytes) {
    if (bytes.length >= 3
      && (bytes[0] & 0xFF) == 0xFF
      && (bytes[1] & 0xFF) == 0xD8
      && (bytes[2] & 0xFF) == 0xFF) {
      return "image/jpeg";
    }
    if (bytes.length >= 8
      && (bytes[0] & 0xFF) == 0x89
      && bytes[1] == 'P'
      && bytes[2] == 'N'
      && bytes[3] == 'G') {
      return "image/png";
    }
    if (bytes.length >= 12
      && bytes[0] == 'R'
      && bytes[1] == 'I'
      && bytes[2] == 'F'
      && bytes[3] == 'F'
      && bytes[8] == 'W'
      && bytes[9] == 'E'
      && bytes[10] == 'B'
      && bytes[11] == 'P') {
      return "image/webp";
    }
    return "image/jpeg";
  }

  /**
   * Duration and the fields a header may not carry (FLAC, Ogg, MP4): the
   * platform already reads them, so the page does not have to decode a file it
   * did not copy.
   */
  private void appendPlatformTags(ContentResolver resolver, Uri document, JSObject ret) {
    MediaMetadataRetriever retriever = new MediaMetadataRetriever();
    try {
      retriever.setDataSource(getContext(), document);
      putIfPresent(ret, "durationMs", retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION));
      putIfPresent(ret, "title", retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE));
      putIfPresent(ret, "artist", retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST));
      putIfPresent(ret, "album", retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM));
    } catch (Exception ignored) {
      // A container the platform cannot open still has its header bytes.
    } finally {
      try {
        retriever.release();
      } catch (Exception ignored) {
        // Nothing left to free.
      }
    }
    MediaExtractor extractor = new MediaExtractor();
    try {
      extractor.setDataSource(getContext(), document, null);
      if (extractor.getTrackCount() > 0) {
        MediaFormat format = extractor.getTrackFormat(0);
        if (format.containsKey(MediaFormat.KEY_MIME)) {
          putIfPresent(ret, "mime", format.getString(MediaFormat.KEY_MIME));
        }
        if (format.containsKey(MediaFormat.KEY_SAMPLE_RATE)) {
          ret.put("sampleRate", format.getInteger(MediaFormat.KEY_SAMPLE_RATE));
        }
        if (format.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
          ret.put("channels", format.getInteger(MediaFormat.KEY_CHANNEL_COUNT));
        }
        // Only some decoders fill it: the page keeps the depth it parses from
        // the header when this is missing.
        if (format.containsKey(KEY_BITS_PER_SAMPLE)) {
          ret.put("bitsPerSample", format.getInteger(KEY_BITS_PER_SAMPLE));
        }
      }
    } catch (Exception ignored) {
      // Not fatal: the header the page parsed is the fallback.
    } finally {
      extractor.release();
    }
  }

  /** Metadata comes back as strings; only a numeric one is worth a number. */
  private void putIfPresent(JSObject target, String key, String value) {
    if (value == null || value.isEmpty()) return;
    if (key.equals("durationMs")) {
      try {
        target.put(key, Long.parseLong(value.trim()));
      } catch (NumberFormatException ignored) {
        // A duration that is not a number is no duration.
      }
      return;
    }
    target.put(key, value);
  }

  /**
   * Trims the cache of copied documents down to `maxBytes`, oldest first.
   *
   * Every tag pass and every playback copies the whole file there and nothing
   * ever removed them, so the folder grew into a mirror of the library. The
   * bytes a track needs are fetched again on demand, so dropping the oldest
   * copies costs a re-read, not a library row.
   */
  @PluginMethod
  public void pruneCache(PluginCall call) {
    // org.json decodes a JS number as Integer, Double or Long depending on its
    // value, and PluginCall.getLong only accepts a Long.
    Object requested = call.getData().opt("maxBytes");
    long cap = requested instanceof Number && ((Number) requested).longValue() > 0
      ? ((Number) requested).longValue()
      : CACHE_MAX_BYTES;
    new Thread(() -> {
      long startedAt = SystemClock.elapsedRealtime();
      try {
        JSObject out = pruneCacheDir(cap);
        // Temporary: the launch prune has to stay invisible in the startup time.
        Log.i(
          TAG,
          "pruneCache ms=" + (SystemClock.elapsedRealtime() - startedAt)
            + " removed=" + out.optInt("removed", 0)
            + " freed=" + out.optInt("freed", 0)
            + " left=" + out.optInt("bytes", 0)
        );
        call.resolve(out);
      } catch (Exception e) {
        call.reject(e.getMessage() == null ? "Prune failed" : e.getMessage());
      }
    }, "SafFolderPrune").start();
  }

  private JSObject pruneCacheDir(long cap) {
    File dir = new File(getContext().getCacheDir(), SAF_CACHE_DIR);
    File[] files = dir.listFiles();
    JSObject ret = new JSObject();
    if (files == null) {
      ret.put("removed", 0);
      ret.put("freed", 0);
      ret.put("bytes", 0);
      ret.put("kept", 0);
      return ret;
    }
    Arrays.sort(files, Comparator.comparingLong(File::lastModified));
    long total = 0;
    int count = 0;
    for (File file : files) {
      if (!file.isFile()) continue;
      total += file.length();
      count += 1;
    }
    long now = System.currentTimeMillis();
    long remaining = total;
    int removed = 0;
    long freed = 0;
    for (File file : files) {
      if (remaining <= cap) break;
      if (!file.isFile()) continue;
      if (now - file.lastModified() < CACHE_GRACE_MS) continue;
      long size = file.length();
      if (file.delete()) {
        remaining -= size;
        freed += size;
        removed += 1;
        count -= 1;
      }
    }
    ret.put("removed", removed);
    ret.put("freed", freed);
    ret.put("bytes", remaining);
    ret.put("kept", count);
    return ret;
  }

  /** Same bytes as readFile, inlined: fallback when the local URL is refused. */
  @PluginMethod
  public void readFileBase64(PluginCall call) {
    String rawTree = call.getString("uri");
    String documentId = call.getString("documentId");
    if (rawTree == null || documentId == null) {
      call.reject("Missing uri or documentId");
      return;
    }
    startLowPriority("SafFolderReadInline", () -> copyDocumentBase64(call, rawTree, documentId));
  }

  /** Body of readFileBase64, already off the bridge thread. */
  private void copyDocumentBase64(PluginCall call, String rawTree, String documentId) {
    try {
      Uri document = DocumentsContract.buildDocumentUriUsingTree(Uri.parse(rawTree), documentId);
      try (InputStream in = getContext().getContentResolver().openInputStream(document)) {
        if (in == null) {
          call.reject("Cannot open document");
          return;
        }
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        byte[] chunk = new byte[64 * 1024];
        int read;
        while ((read = in.read(chunk)) != -1) {
          if (buffer.size() + read > MAX_BASE64_BYTES) {
            call.reject("File too large");
            return;
          }
          buffer.write(chunk, 0, read);
        }
        JSObject ret = new JSObject();
        ret.put("data", Base64.encodeToString(buffer.toByteArray(), Base64.NO_WRAP));
        call.resolve(ret);
      }
    } catch (SecurityException e) {
      call.reject("Permission lost", "PERMISSION_LOST");
    } catch (Exception e) {
      call.reject(e.getMessage() == null ? "Read failed" : e.getMessage());
    }
  }

  /** The walker for a tree; `fresh` starts a new one, which a rescan wants. */
  private Walker walkerFor(String key, Uri tree, boolean fresh) {
    Walker walker = walkers.get(key);
    if (walker == null || fresh) {
      walker = new Walker(tree);
      walkers.put(key, walker);
    }
    return walker;
  }

  /** Visits one directory: queues its subfolders, appends the files it holds. */
  private void step(Walker walker) {
    String[] next = walker.pending.poll();
    if (next == null) {
      walker.done = true;
      return;
    }
    collectDir(walker.tree, next[0], next[1], walker.pending, walker.ready);
  }

  private String queryDisplayName(Uri tree, String documentId) {
    Uri document = DocumentsContract.buildDocumentUriUsingTree(tree, documentId);
    String[] projection = { DocumentsContract.Document.COLUMN_DISPLAY_NAME };
    try (Cursor cursor = getContext().getContentResolver().query(document, projection, null, null, null)) {
      if (cursor != null && cursor.moveToFirst() && !cursor.isNull(0)) {
        return cursor.getString(0);
      }
    } catch (Exception ignored) {
      // A name is cosmetic; the tree URI is what the scans use.
    }
    return "Music";
  }

  private void collectDir(
    Uri tree,
    String parentDocumentId,
    String prefix,
    ArrayDeque<String[]> pending,
    List<JSObject> out
  ) {
    ContentResolver resolver = getContext().getContentResolver();
    int depth = prefix.isEmpty() ? 0 : prefix.split("/").length;
    if (depth > MAX_DEPTH) return;
    Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parentDocumentId);
    String[] projection = {
      DocumentsContract.Document.COLUMN_DOCUMENT_ID,
      DocumentsContract.Document.COLUMN_DISPLAY_NAME,
      DocumentsContract.Document.COLUMN_MIME_TYPE,
      DocumentsContract.Document.COLUMN_LAST_MODIFIED,
      DocumentsContract.Document.COLUMN_SIZE,
    };
    try (Cursor cursor = resolver.query(children, projection, null, null, null)) {
      if (cursor == null) return;
      while (cursor.moveToNext()) {
        String documentId = cursor.getString(0);
        String name = cursor.getString(1);
        String mime = cursor.getString(2);
        long lastModified = cursor.isNull(3) ? 0 : cursor.getLong(3);
        long size = cursor.isNull(4) ? 0 : cursor.getLong(4);
        if (documentId == null || name == null) continue;
        String relativePath = prefix.isEmpty() ? name : prefix + "/" + name;

        if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
          pending.push(new String[] { documentId, relativePath });
          continue;
        }
        if (!isLibraryFile(name, mime)) continue;

        JSObject file = new JSObject();
        file.put("documentId", documentId);
        file.put("name", name);
        file.put("relativePath", relativePath);
        file.put("size", size);
        file.put("lastModified", lastModified);
        file.put("mimeType", mime == null ? "" : mime);
        out.add(file);
      }
    }
  }

  /** Audio the library can play, plus the .lrc sidecars it reads. */
  private boolean isLibraryFile(String name, String mime) {
    String lower = name.toLowerCase(Locale.ROOT);
    if (lower.endsWith(".lrc")) return true;
    for (String candidate : PLAYLIST_EXTENSIONS) {
      if (lower.endsWith("." + candidate)) return false;
    }
    if (mime != null && mime.startsWith("audio/")) return true;
    int dot = lower.lastIndexOf('.');
    if (dot < 0) return false;
    String extension = lower.substring(dot + 1);
    for (String candidate : AUDIO_EXTENSIONS) {
      if (candidate.equals(extension)) return true;
    }
    return false;
  }

  private File cacheTarget(String name) throws Exception {
    File dir = new File(getContext().getCacheDir(), SAF_CACHE_DIR);
    if (!dir.exists() && !dir.mkdirs()) {
      throw new Exception("Cannot create the cache folder");
    }
    String safe = name.replace('/', '_').replace('\\', '_').replace("..", "_");
    return new File(dir, safe);
  }

  private void copy(InputStream in, OutputStream out) throws Exception {
    byte[] chunk = new byte[64 * 1024];
    int read;
    while ((read = in.read(chunk)) != -1) {
      out.write(chunk, 0, read);
    }
  }
}
