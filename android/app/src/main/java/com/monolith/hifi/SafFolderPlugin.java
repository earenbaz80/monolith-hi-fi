package com.monolith.hifi;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.util.Base64;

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
import java.util.Locale;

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

  /** Extensions the library understands; the folder may hold anything else. */
  private static final String[] AUDIO_EXTENSIONS = {
    "mp3", "flac", "m4a", "aac", "ogg", "oga", "opus", "wav", "aiff", "aif", "wma", "mp4", "m4b", "ape"
  };

  private static final int MAX_DEPTH = 12;
  private static final int MAX_BASE64_BYTES = 64 * 1024 * 1024;

  @PluginMethod
  public void pickFolder(PluginCall call) {
    Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
    intent.addFlags(
      Intent.FLAG_GRANT_READ_URI_PERMISSION
        | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
    );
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

    try {
      call.resolve(listTree(tree));
    } catch (SecurityException e) {
      call.reject("Permission lost", "PERMISSION_LOST");
    } catch (Exception e) {
      call.reject(e.getMessage() == null ? "Listing failed" : e.getMessage());
    }
  }

  @PluginMethod
  public void listFolder(PluginCall call) {
    String raw = call.getString("uri");
    if (raw == null) {
      call.reject("Missing uri");
      return;
    }
    try {
      call.resolve(listTree(Uri.parse(raw)));
    } catch (SecurityException e) {
      call.reject("Permission lost", "PERMISSION_LOST");
    } catch (Exception e) {
      call.reject(e.getMessage() == null ? "Listing failed" : e.getMessage());
    }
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

  /** Same bytes as readFile, inlined: fallback when the local URL is refused. */
  @PluginMethod
  public void readFileBase64(PluginCall call) {
    String rawTree = call.getString("uri");
    String documentId = call.getString("documentId");
    if (rawTree == null || documentId == null) {
      call.reject("Missing uri or documentId");
      return;
    }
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

  private JSObject listTree(Uri tree) {
    ContentResolver resolver = getContext().getContentResolver();
    String treeDocumentId = DocumentsContract.getTreeDocumentId(tree);
    JSObject out = new JSObject();
    out.put("uri", tree.toString());
    out.put("name", queryDisplayName(tree, treeDocumentId));
    JSArray files = new JSArray();
    collect(resolver, tree, treeDocumentId, "", files, 0);
    out.put("files", files);
    return out;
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

  private void collect(
    ContentResolver resolver,
    Uri tree,
    String parentDocumentId,
    String prefix,
    JSArray out,
    int depth
  ) {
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
          collect(resolver, tree, documentId, relativePath, out, depth + 1);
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
        out.put(file);
      }
    }
  }

  /** Audio the library can play, plus the .lrc sidecars it reads. */
  private boolean isLibraryFile(String name, String mime) {
    String lower = name.toLowerCase(Locale.ROOT);
    if (lower.endsWith(".lrc")) return true;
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
    File dir = new File(getContext().getCacheDir(), "saf");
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
