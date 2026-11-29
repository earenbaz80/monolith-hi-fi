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
    super.onCreate(savedInstanceState);
  }
}
