package com.monolith.hifi;

import android.app.Activity;
import android.content.Context;
import android.os.Build;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The system status bar (clock, battery, notifications) over the app.
 *
 * The deck is drawn edge to edge as a piece of hardware, so the phone's own bar
 * sat on top of it. It is hidden by default and can be brought back from the
 * app's settings; the choice is kept in shared preferences so the bar is
 * already gone before the web layer starts.
 */
@CapacitorPlugin(name = "AppChrome")
public class AppChromePlugin extends Plugin {

  private static final String PREFS = "monolith-app-chrome";
  private static final String KEY_STATUS_BAR = "statusBarVisible";

  @PluginMethod
  public void setStatusBarVisible(PluginCall call) {
    Boolean visible = call.getBoolean("visible");
    if (visible == null) {
      call.reject("Missing visible");
      return;
    }
    store(getContext(), visible);
    applyStatusBar(getActivity(), visible);
    call.resolve(state(getContext(), visible));
  }

  @PluginMethod
  public void getStatusBarVisible(PluginCall call) {
    call.resolve(state(getContext(), read(getContext())));
  }

  /**
   * The strips the system draws over the page, in CSS pixels.
   *
   * `env(safe-area-inset-bottom)` is not usable here: with the three-button
   * navigation bar drawn over an edge-to-edge WebView the page still reports
   * 16px, the gesture handle's size, and the deck's labels ended up under the
   * buttons. The window's own insets are the honest source, and `tappableBottom`
   * is the one that matters: it is the strip whose taps belong to the system,
   * 48px with buttons and 0 with gestures.
   */
  @PluginMethod
  public void getSystemInsets(PluginCall call) {
    JSObject ret = new JSObject();
    ret.put("top", 0.0);
    ret.put("bottom", 0.0);
    ret.put("tappableBottom", 0.0);
    ret.put("left", 0.0);
    ret.put("right", 0.0);
    Activity activity = getActivity();
    if (activity != null) {
      float[] insets = insetsCssPx(activity);
      ret.put("top", insets[0]);
      ret.put("bottom", insets[1]);
      ret.put("left", insets[2]);
      ret.put("right", insets[3]);
      ret.put("tappableBottom", insets[4]);
    }
    call.resolve(ret);
  }

  /** top, bottom, left, right and the tappable strip, in CSS pixels. */
  private static float[] insetsCssPx(Activity activity) {
    float[] out = new float[5];
    float density = activity.getResources().getDisplayMetrics().density;
    Window window = activity.getWindow();
    View decor = window == null ? null : window.getDecorView();
    WindowInsets insets = decor == null ? null : decor.getRootWindowInsets();
    if (density <= 0 || insets == null) return out;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.navigationBars());
      android.graphics.Insets status = insets.getInsets(WindowInsets.Type.statusBars());
      android.graphics.Insets tappable = insets.getInsets(WindowInsets.Type.tappableElement());
      out[0] = status.top / density;
      out[1] = bars.bottom / density;
      out[2] = bars.left / density;
      out[3] = bars.right / density;
      out[4] = tappable.bottom / density;
      return out;
    }
    // Before Android 11 the insets are the whole system window.
    out[0] = insets.getSystemWindowInsetTop() / density;
    out[1] = insets.getSystemWindowInsetBottom() / density;
    out[2] = insets.getSystemWindowInsetLeft() / density;
    out[3] = insets.getSystemWindowInsetRight() / density;
    out[4] = out[1];
    return out;
  }

  /**
   * Whether the bar is drawn, and the strip it covers.
   *
   * The WebView is edge to edge, so the page needs that height to keep its own
   * content out from under the bar.
   */
  private static JSObject state(Context context, boolean visible) {
    JSObject ret = new JSObject();
    ret.put("visible", visible);
    ret.put("insetTop", visible ? statusBarHeightCssPx(context) : 0f);
    return ret;
  }

  /** Height of the system status bar in CSS pixels (the units the page uses). */
  private static float statusBarHeightCssPx(Context context) {
    int id = context.getResources().getIdentifier("status_bar_height", "dimen", "android");
    int px = id > 0 ? context.getResources().getDimensionPixelSize(id) : 0;
    float density = context.getResources().getDisplayMetrics().density;
    return density > 0 ? px / density : 0f;
  }

  /** Stored choice; hidden unless the user turned the bar back on. */
  static boolean read(Context context) {
    return context
      .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .getBoolean(KEY_STATUS_BAR, false);
  }

  private static void store(Context context, boolean visible) {
    context
      .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .edit()
      .putBoolean(KEY_STATUS_BAR, visible)
      .apply();
  }

  /**
   * Hides or shows the status bar of the activity.
   *
   * A hidden bar still comes back with a swipe from the top while the keyboard
   * is not asking for it, which is what `BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE`
   * is for: information the user wants is never unreachable.
   */
  static void applyStatusBar(Activity activity, boolean visible) {
    if (activity == null) return;
    activity.runOnUiThread(() -> {
      Window window = activity.getWindow();
      if (window == null) return;
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        WindowInsetsController controller = window.getInsetsController();
        if (controller == null) return;
        if (visible) {
          controller.show(WindowInsets.Type.statusBars());
        } else {
          controller.hide(WindowInsets.Type.statusBars());
          controller.setSystemBarsBehavior(
            WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
          );
        }
        return;
      }
      // Before Android 11 the flags are the only way in.
      View decor = window.getDecorView();
      int flags = decor.getSystemUiVisibility();
      if (visible) {
        flags &= ~View.SYSTEM_UI_FLAG_FULLSCREEN;
      } else {
        flags |= View.SYSTEM_UI_FLAG_FULLSCREEN;
      }
      decor.setSystemUiVisibility(flags);
    });
  }
}
