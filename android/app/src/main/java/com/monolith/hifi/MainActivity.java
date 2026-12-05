package com.monolith.hifi;

import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

  private static final String TAG = "MainActivity";
  /**
   * The bridge hands out its WebView while it starts, so a null on the first
   * try is a race, not a verdict. These are the retries before giving up, at
   * 100 ms apart.
   */
  private static final int DOWNLOAD_BRIDGE_ATTEMPTS = 60;

  private final Handler mainHandler = new Handler(Looper.getMainLooper());

  private boolean downloadsInstalled;
  private boolean missingWebViewReported;

  /**
   * Asked of the web layer on every back gesture. It prevents the default when
   * it had something to close (a sheet, a sub-view) and leaves it alone when the
   * deck is all that is left; the result says which one happened.
   */
  private static final String BACK_JS =
      "(function(){var e=new CustomEvent('monolith:back',{cancelable:true,bubbles:true});"
          + "return window.dispatchEvent(e)?'false':'true';})()";

  @Override
  public void onCreate(Bundle savedInstanceState) {
    // Registered before the bridge starts so the session is published as soon
    // as the web layer pushes the first track.
    registerPlugin(MediaSessionPlugin.class);
    // Real folder access on Android: the WebView cannot offer one.
    registerPlugin(SafFolderPlugin.class);
    // The earbuds' control channel is a Classic Bluetooth socket.
    registerPlugin(BudsSppPlugin.class);
    // The system status bar follows the user's choice, not the last session.
    registerPlugin(AppChromePlugin.class);
    super.onCreate(savedInstanceState);
    AppChromePlugin.applyStatusBar(this, AppChromePlugin.read(this));
    installBackGesture();
    installDownloads();
  }

  /**
   * The download bridge for the WebView, behind window.MonolithDownloads.
   *
   * There is no DownloadListener: nothing in the app navigates to a file, and a
   * blob URL —the only download the app has— cannot be read outside the page
   * anyway. The export writes its bytes through this bridge, which is the only
   * piece the WebView cannot do itself.
   *
   * Called from onCreate (the common case) and again from onStart: the bridge
   * can still be wiring its WebView on the first call, and leaving it out would
   * put the export back to a click nobody answers. If the WebView never shows
   * up the failure is announced, because a silent one is what this exists to
   * avoid. Both calls are idempotent.
   */
  private void installDownloads() {
    installDownloads(0);
  }

  private void installDownloads(int attempt) {
    if (downloadsInstalled) return;
    WebView web = getBridge() != null ? getBridge().getWebView() : null;
    if (web != null) {
      web.addJavascriptInterface(new DownloadBridge(this), DownloadBridge.JS_NAME);
      downloadsInstalled = true;
      return;
    }
    if (attempt >= DOWNLOAD_BRIDGE_ATTEMPTS) {
      if (missingWebViewReported) return;
      missingWebViewReported = true;
      Log.e(TAG, "no WebView after " + DOWNLOAD_BRIDGE_ATTEMPTS + " tries: the export bridge is not wired");
      Toast.makeText(this, "No se pudo preparar la descarga de archivos", Toast.LENGTH_LONG)
          .show();
      return;
    }
    mainHandler.postDelayed(() -> installDownloads(attempt + 1), 100);
  }

  /**
   * With gesture navigation a swipe from either edge is Android's back, and with
   * no history to pop it took the whole app off screen in the middle of a
   * scroll. Back is consumed here instead: the web layer closes whatever it has
   * open, and on the deck nothing happens, so an accidental edge swipe can never
   * end the session. Leaving the app stays with the home gesture and recents.
   */
  private void installBackGesture() {
    getOnBackPressedDispatcher()
        .addCallback(
            this,
            new OnBackPressedCallback(true) {
              @Override
              public void handleOnBackPressed() {
                WebView web = getBridge() != null ? getBridge().getWebView() : null;
                if (web != null) {
                  web.evaluateJavascript(BACK_JS, null);
                }
              }
            });
  }

  @Override
  public void onStart() {
    super.onStart();
    // Second chance for a WebView that was not there yet when onCreate ran.
    installDownloads();
  }

  @Override
  public void onResume() {
    super.onResume();
    // The window is re-inset on the way back from the background; the stored
    // choice is applied again so the bar cannot reappear on its own.
    AppChromePlugin.applyStatusBar(this, AppChromePlugin.read(this));
  }
}
