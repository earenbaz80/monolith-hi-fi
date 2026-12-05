package com.monolith.hifi;

import android.app.DownloadManager;
import android.content.Context;
import android.net.Uri;
import android.os.Environment;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.URLUtil;
import android.webkit.WebView;
import android.widget.Toast;

/**
 * The WebView's only download hook.
 *
 * Without one, an `<a download>` click is dropped in silence: no file, no error,
 * which is exactly what the library export did on Android. A remote URL now goes
 * to DownloadManager, the phone's own downloader, and lands in Downloads with the
 * usual notification.
 *
 * A blob: URL does not reach DownloadManager, and not because of this listener:
 * the bytes only exist inside the page, so nothing outside the WebView can read
 * them and DownloadManager only accepts an address. Those downloads are written
 * by DownloadBridge (window.MonolithDownloads) instead, which the page streams
 * the blob into. The blob branch here is left as a comment rather than a guess
 * at the page's internals.
 */
public final class WebDownloadListener implements DownloadListener {

  private final Context context;

  public WebDownloadListener(Context context) {
    this.context = context.getApplicationContext();
  }

  @Override
  public void onDownloadStart(
      String url,
      String userAgent,
      String contentDisposition,
      String mimeType,
      long contentLength) {
    if (url == null || url.isEmpty()) return;
    // The page owns those bytes; see the class comment.
    if (url.startsWith("blob:")) return;
    if (!URLUtil.isNetworkUrl(url)) {
      toast("No se puede descargar este enlace");
      return;
    }

    String fileName = URLUtil.guessFileName(url, contentDisposition, mimeType);
    try {
      DownloadManager.Request request =
          new DownloadManager.Request(Uri.parse(url))
              .setTitle(fileName)
              .setDescription("Monolith Hi-Fi")
              .setMimeType(mimeType)
              .setNotificationVisibility(
                  DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
              .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName);
      String cookies = CookieManager.getInstance().getCookie(url);
      if (cookies != null && !cookies.isEmpty()) request.addRequestHeader("Cookie", cookies);
      if (userAgent != null && !userAgent.isEmpty()) {
        request.addRequestHeader("User-Agent", userAgent);
      }
      DownloadManager manager =
          (DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE);
      if (manager == null) {
        toast("No hay gestor de descargas");
        return;
      }
      manager.enqueue(request);
    } catch (RuntimeException error) {
      toast("No se pudo descargar: " + error.getClass().getSimpleName());
    }
  }

  private void toast(String message) {
    Toast.makeText(context, message, Toast.LENGTH_LONG).show();
  }

  /** Kept for the call site: the WebView hands the listener, not a view. */
  public static void install(WebView webView, Context context) {
    webView.setDownloadListener(new WebDownloadListener(context));
  }
}
