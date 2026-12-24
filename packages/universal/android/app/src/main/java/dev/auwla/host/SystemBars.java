package dev.auwla.host;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Insets;
import android.os.Build;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;

/**
 * The bars the phone draws over the app: its status bar, its navigation bar, and the keyboard.
 *
 * The app's window fills the whole screen, under the bars too, which Android 15 and later ask of
 * every app. What the page does with that is the app's choice (`edgeToEdge` in
 * `native.config.ts`):
 *
 * - An app that did not ask for the whole screen gets the space between the bars, as a page in a
 *   browser does, with the app's background color behind them.
 * - An edge-to-edge app gets the whole screen, and the size of each bar to keep clear of
 *   (`env(safe-area-inset-top)` and the rest, `lynx/layout/safe-area.ts`).
 *
 * The keyboard takes its space from the page either way, so a field being typed in stays in view.
 */
final class SystemBars {

    /** What the phone draws over at each edge, in the screen's own pixels. */
    static final class Edges {
        final int left;
        final int top;
        final int right;
        final int bottom;

        Edges(int left, int top, int right, int bottom) {
            this.left = left;
            this.top = top;
            this.right = right;
            this.bottom = bottom;
        }

        boolean sameAs(Edges other) {
            return other != null && left == other.left && top == other.top
                    && right == other.right && bottom == other.bottom;
        }
    }

    /** Told each time the page's edges change. Always called once as the screen first shows. */
    interface Listener {
        void onEdges(Edges safeArea);
    }

    private SystemBars() {}

    /** Whether the bars' icons must be dark to show on `background`. */
    static boolean needsDarkIcons(int background) {
        // How bright the eye finds it, from 0 to 255 (ITU-R BT.601).
        double brightness = 0.299 * Color.red(background)
                + 0.587 * Color.green(background)
                + 0.114 * Color.blue(background);
        return brightness > 150;
    }

    /**
     * Let the window fill the screen, with bars that show what is behind them. `darkStatus` is for the icons at the top,
     * `darkNavigation` for the buttons at the bottom.
     */
    static void drawBehind(Activity activity, boolean darkStatus, boolean darkNavigation) {
        Window window = activity.getWindow();
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            // Beside a camera cutout too, when the phone is on its side.
            window.getAttributes().layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            // Without a shade of the system's own behind the buttons.
            window.setNavigationBarContrastEnforced(false);
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.setDecorFitsSystemWindows(false);
            int status = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS;
            int navigation = WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            // The window has a controller only once it has its view, which this makes.
            window.getDecorView().getWindowInsetsController().setSystemBarsAppearance(
                    (darkStatus ? status : 0) | (darkNavigation ? navigation : 0), status | navigation);
        } else {
            drawBehindBeforeAndroid11(window, darkStatus, darkNavigation);
        }
    }

    /** The same on Android 8.1 to 10, which take it as flags on the window's view. */
    @SuppressWarnings("deprecation")
    private static void drawBehindBeforeAndroid11(Window window, boolean darkStatus, boolean darkNavigation) {
        int flags = View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION;
        if (darkStatus) {
            flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
        }
        if (darkNavigation) {
            flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        }
        window.getDecorView().setSystemUiVisibility(flags);
    }

    /**
     * Keep `frame`, which holds the page, clear of the keyboard, and of the bars too unless the
     * app is edge to edge. `listener` gets what is still drawn over the page itself.
     */
    static void follow(View frame, boolean edgeToEdge, Listener listener) {
        frame.setOnApplyWindowInsetsListener((view, insets) -> {
            Edges bars = barsIn(insets);
            int keyboard = keyboardIn(insets);

            Edges padding;
            Edges safeArea;
            if (edgeToEdge) {
                // The keyboard covers the navigation bar, so while it shows nothing else is over
                // the bottom of the page.
                padding = new Edges(0, 0, 0, keyboard);
                safeArea = new Edges(bars.left, bars.top, bars.right, keyboard > 0 ? 0 : bars.bottom);
            } else {
                padding = new Edges(bars.left, bars.top, bars.right, Math.max(bars.bottom, keyboard));
                safeArea = new Edges(0, 0, 0, 0);
            }

            view.setPadding(padding.left, padding.top, padding.right, padding.bottom);
            listener.onEdges(safeArea);
            return consumed(insets);
        });
    }

    /** The status and navigation bars, and any camera cutout. */
    @SuppressWarnings("deprecation")
    private static Edges barsIn(WindowInsets insets) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            return new Edges(bars.left, bars.top, bars.right, bars.bottom);
        }
        // The bottom here is the keyboard's while it shows, so the bar's own comes from the
        // "stable" size, which leaves the keyboard out.
        return new Edges(
                insets.getSystemWindowInsetLeft(),
                insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(),
                insets.getStableInsetBottom());
    }

    /** The keyboard's height from the bottom of the screen, or 0 while it is hidden. */
    @SuppressWarnings("deprecation")
    private static int keyboardIn(WindowInsets insets) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return insets.getInsets(WindowInsets.Type.ime()).bottom;
        }
        int bottom = insets.getSystemWindowInsetBottom();
        return bottom > insets.getStableInsetBottom() ? bottom : 0;
    }

    /** Nothing left for the views inside: the page's edges are settled here. */
    @SuppressWarnings("deprecation")
    private static WindowInsets consumed(WindowInsets insets) {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                ? WindowInsets.CONSUMED
                : insets.consumeSystemWindowInsets();
    }
}
