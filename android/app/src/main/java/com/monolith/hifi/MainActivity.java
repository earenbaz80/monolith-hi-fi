package com.monolith.hifi;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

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
  }

  @Override
  public void onResume() {
    super.onResume();
    // The window is re-inset on the way back from the background; the stored
    // choice is applied again so the bar cannot reappear on its own.
    AppChromePlugin.applyStatusBar(this, AppChromePlugin.read(this));
  }
}
