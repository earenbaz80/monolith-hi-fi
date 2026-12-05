package com.monolith.hifi;

import android.os.Bundle;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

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
   * Download hooks for the WebView. Without a DownloadListener an `<a download>`
   * click is dropped in silence, which is why the library export did nothing;
   * a blob URL can only be written by the page, so the bridge behind
   * window.MonolithDownloads is what receives its bytes.
   */
  private void installDownloads() {
    WebView web = getBridge() != null ? getBridge().getWebView() : null;
    if (web == null) return;
    web.addJavascriptInterface(new DownloadBridge(this), DownloadBridge.JS_NAME);
    WebDownloadListener.install(web, this);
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
  public void onResume() {
    super.onResume();
    // The window is re-inset on the way back from the background; the stored
    // choice is applied again so the bar cannot reappear on its own.
    AppChromePlugin.applyStatusBar(this, AppChromePlugin.read(this));
  }
}
