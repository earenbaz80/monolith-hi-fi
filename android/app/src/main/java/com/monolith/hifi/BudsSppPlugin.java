package com.monolith.hifi;

import android.Manifest;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import android.os.Build;
import android.util.Log;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Set;
import java.util.UUID;

/**
 * The earbuds' control channel: a Classic Bluetooth RFCOMM (SPP) socket.
 *
 * The WebView cannot open one, and it is not the audio path: A2DP keeps the
 * music, this socket carries the `FD ... DD` frames the buds use for status and
 * settings. The plugin only moves bytes; what a frame means is decided by
 * `src/services/budsProtocol.ts`, so a wrong offset is fixed in one place.
 *
 * The buds answer SDP on Samsung's GEARMANAGER service, not on the standard
 * serial port UUID. Live/Pro models also expose the standard one; asking for
 * GEARMANAGER covers the family we test on.
 */
@CapacitorPlugin(
  name = "BudsSpp",
  permissions = {
    @Permission(alias = "bluetooth", strings = { Manifest.permission.BLUETOOTH_CONNECT })
  }
)
public class BudsSppPlugin extends Plugin {

  private static final String TAG = "BudsSpp";
  private static final String DEFAULT_SERVICE_UUID = "2e73a4ad-332d-41fc-90e2-16bef06523f2";

  private BluetoothSocket socket;
  private OutputStream output;
  private Thread reader;
  private volatile boolean closing;

  /** Android 12 renamed the Bluetooth permissions; below it they are install-time. */
  private boolean needsRuntimePermission() {
    return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S;
  }

  private boolean bluetoothAllowed() {
    return !needsRuntimePermission() || getPermissionState("bluetooth") == PermissionState.GRANTED;
  }

  @PluginMethod
  public void ensurePermission(PluginCall call) {
    if (!needsRuntimePermission() || bluetoothAllowed()) {
      JSObject out = new JSObject();
      out.put("granted", true);
      call.resolve(out);
      return;
    }
    requestPermissionForAlias("bluetooth", call, "permissionCallback");
  }

  @PermissionCallback
  private void permissionCallback(PluginCall call) {
    JSObject out = new JSObject();
    out.put("granted", bluetoothAllowed());
    call.resolve(out);
  }

  @PluginMethod
  public void listDevices(PluginCall call) {
    if (!bluetoothAllowed()) {
      call.reject("Bluetooth permission not granted", "PERMISSION_DENIED");
      return;
    }
    BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
    if (adapter == null) {
      call.reject("This device has no Bluetooth adapter", "NO_ADAPTER");
      return;
    }
    JSArray devices = new JSArray();
    try {
      Set<BluetoothDevice> bonded = adapter.getBondedDevices();
      for (BluetoothDevice device : bonded) {
        JSObject entry = new JSObject();
        // Names need the same permission the listing does; the address is what
        // the socket actually takes, so a missing name is not fatal.
        entry.put("name", device.getName() == null ? "" : device.getName());
        entry.put("address", device.getAddress());
        // 1 = LE, 2 = Classic, 3 = dual. The buds are bonded twice (an LE entry
        // for the case and a dual one for audio), and RFCOMM only works on the
        // Classic side, so the page has to tell them apart.
        entry.put("type", device.getType());
        devices.put(entry);
      }
    } catch (SecurityException e) {
      call.reject("Bluetooth permission not granted", "PERMISSION_DENIED");
      return;
    }
    JSObject out = new JSObject();
    out.put("devices", devices);
    call.resolve(out);
  }

  @PluginMethod
  public void connect(PluginCall call) {
    final String address = call.getString("address");
    final String uuid = call.getString("serviceUuid", DEFAULT_SERVICE_UUID);
    if (address == null) {
      call.reject("Missing address");
      return;
    }
    if (!bluetoothAllowed()) {
      call.reject("Bluetooth permission not granted", "PERMISSION_DENIED");
      return;
    }

    closeQuietly();
    closing = false;

    // connect() blocks on SDP and the RFCOMM handshake, so it never runs on the
    // bridge thread.
    new Thread(() -> {
      try {
        BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
        if (adapter == null) throw new IOException("No Bluetooth adapter");
        BluetoothDevice device = adapter.getRemoteDevice(address);
        // No cancelDiscovery() here: on Android 12 it needs BLUETOOTH_SCAN, a
        // second runtime prompt for something this connection does not need.
        BluetoothSocket opened = connectSocket(device, uuid);
        socket = opened;
        output = opened.getOutputStream();
        Log.i(TAG, "connected to " + address);
        // The page builds the handshake frame (it owns the protocol); the SDK
        // level is one of its bytes and only the platform knows it.
        JSObject result = new JSObject();
        result.put("sdkInt", Build.VERSION.SDK_INT);
        call.resolve(result);
        notifyListeners("connection", connectedEvent(true, null));
        startReader(opened);
      } catch (SecurityException e) {
        Log.w(TAG, "connect security: " + e);
        call.reject("Bluetooth permission not granted", "PERMISSION_DENIED");
      } catch (Exception e) {
        String message = e.getMessage() == null ? e.toString() : e.getMessage();
        Log.w(TAG, "connect failed: " + message);
        closeQuietly();
        call.reject(message, "CONNECT_FAILED");
      }
    }, "BudsSppConnect").start();
  }

  /**
   * Opens a socket on the service the buds actually answer.
   *
   * Samsung advertises GEARMANAGER in SDP, but the query itself often comes back
   * empty while the buds are idle, so the documented fallbacks are tried in
   * order: the vendor service, the standard serial port, and finally channel 27,
   * which is the one the reference clients open directly.
   */
  private BluetoothSocket connectSocket(BluetoothDevice device, String preferedUuid) {
    // The buds accept one SPP session and need several seconds after it closes
    // before answering the next one, so the retries wait longer each round and
    // drop the least likely candidates first.
    String lastError = null;
    long[] waits = { 0, 2000, 6000 };
    for (int round = 0; round < waits.length; round += 1) {
      if (waits[round] > 0) {
        try {
          Thread.sleep(waits[round]);
        } catch (InterruptedException ignored) {
          Thread.currentThread().interrupt();
        }
      }
      String[] uuids =
        round == 0
          ? new String[] { "00001101-0000-1000-8000-00805f9b34fb", preferedUuid }
          : new String[] { "00001101-0000-1000-8000-00805f9b34fb" };
      for (String candidate : uuids) {
        BluetoothSocket socketForService = null;
        try {
          Log.i(TAG, "trying service " + candidate + " (round " + (round + 1) + ")");
          socketForService = device.createRfcommSocketToServiceRecord(UUID.fromString(candidate));
          socketForService.connect();
          Log.i(TAG, "connected on service " + candidate);
          return socketForService;
        } catch (Exception e) {
          lastError = e.getMessage() == null ? e.toString() : e.getMessage();
          Log.w(TAG, "service " + candidate + " failed: " + lastError);
          closeSocket(socketForService);
        }
      }
      if (round > 0) continue;
      try {
        Log.i(TAG, "trying rfcomm channel 27");
        java.lang.reflect.Method method = device.getClass().getMethod("createRfcommSocket", int.class);
        BluetoothSocket socketForChannel = (BluetoothSocket) method.invoke(device, 27);
        socketForChannel.connect();
        Log.i(TAG, "connected on channel 27");
        return socketForChannel;
      } catch (Exception e) {
        lastError = e.getMessage() == null ? e.toString() : e.getMessage();
        Log.w(TAG, "channel 27 failed: " + lastError);
      }
    }
    throw new IllegalStateException(lastError == null ? "No socket could be opened" : lastError);
  }

  private static void closeSocket(BluetoothSocket target) {
    if (target == null) return;
    try {
      target.close();
    } catch (IOException ignored) {
      // A socket that never connected still needs its descriptor released.
    }
  }

  /**
   * Reads until the socket ends. Bytes are handed over in whatever chunks the
   * socket delivers: the frame decoder in the page is the one that reassembles
   * them, so nothing here can lose a partial frame.
   */
  private void startReader(BluetoothSocket opened) {
    InputStream input;
    try {
      input = opened.getInputStream();
    } catch (IOException e) {
      notifyListeners("connection", connectedEvent(false, "No input stream"));
      return;
    }
    reader = new Thread(() -> {
      byte[] buffer = new byte[1024];
      try {
        for (;;) {
          int read = input.read(buffer);
          if (read < 0) break;
          if (read == 0) continue;
          JSObject event = new JSObject();
          event.put("hex", toHex(buffer, read));
          notifyListeners("frame", event);
        }
        if (!closing) notifyListeners("connection", connectedEvent(false, "Socket closed"));
      } catch (IOException e) {
        if (!closing) {
          notifyListeners("connection", connectedEvent(false, e.getMessage() == null ? "Read failed" : e.getMessage()));
        }
      } finally {
        closeQuietly();
      }
    }, "BudsSppRead");
    reader.start();
  }

  @PluginMethod
  public void send(PluginCall call) {
    String hex = call.getString("hex");
    if (hex == null) {
      call.reject("Missing hex payload");
      return;
    }
    OutputStream stream = output;
    if (stream == null) {
      call.reject("Not connected", "NOT_CONNECTED");
      return;
    }
    try {
      stream.write(fromHex(hex));
      stream.flush();
      call.resolve();
    } catch (IOException e) {
      call.reject(e.getMessage() == null ? "Write failed" : e.getMessage());
    }
  }

  @PluginMethod
  public void disconnect(PluginCall call) {
    closeQuietly();
    notifyListeners("connection", connectedEvent(false, null));
    call.resolve();
  }

  @Override
  protected void handleOnDestroy() {
    closeQuietly();
    super.handleOnDestroy();
  }

  private JSObject connectedEvent(boolean connected, String message) {
    JSObject event = new JSObject();
    event.put("connected", connected);
    if (message != null) event.put("message", message);
    return event;
  }

  private void closeQuietly() {
    closing = true;
    output = null;
    BluetoothSocket open = socket;
    socket = null;
    if (open != null) {
      try {
        open.close();
      } catch (IOException ignored) {
        // Closing a dead socket is the expected path after a disconnect.
      }
    }
    Thread active = reader;
    reader = null;
    if (active != null && active != Thread.currentThread()) {
      try {
        active.join(500);
      } catch (InterruptedException ignored) {
        Thread.currentThread().interrupt();
      }
    }
  }

  private static String toHex(byte[] bytes, int length) {
    char[] digits = "0123456789abcdef".toCharArray();
    char[] out = new char[length * 2];
    for (int i = 0; i < length; i += 1) {
      int value = bytes[i] & 0xff;
      out[i * 2] = digits[value >> 4];
      out[i * 2 + 1] = digits[value & 0x0f];
    }
    return new String(out);
  }

  private static byte[] fromHex(String hex) {
    int length = hex.length() / 2;
    byte[] out = new byte[length];
    for (int i = 0; i < length; i += 1) {
      out[i] = (byte) Integer.parseInt(hex.substring(i * 2, i * 2 + 2), 16);
    }
    return out;
  }
}
