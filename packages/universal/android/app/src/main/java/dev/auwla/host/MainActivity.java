package dev.auwla.host;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Log;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.ViewTreeObserver;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.window.OnBackInvokedDispatcher;

import com.lynx.react.bridge.JavaOnlyArray;
import com.lynx.react.bridge.JavaOnlyMap;
import com.lynx.tasm.LynxColorScheme;
import com.lynx.tasm.LynxError;
import com.lynx.tasm.LynxView;
import com.lynx.tasm.LynxViewBuilder;
import com.lynx.tasm.LynxViewClient;
import com.lynx.tasm.behavior.ui.LynxBaseUI;
import com.lynx.tasm.behavior.ui.scroll.AbsLynxUIScroll;
import com.lynx.tasm.behavior.ui.scroll.CanceledDrags;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.net.CookieHandler;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

/**
 * The app's one screen: the Auwla app's page, in a LynxView that fills it. This is the phone's
 * counterpart of the desktop host (`desktop/app-host.js`), and speaks to the page the same way:
 *
 * - The page starts with its saved values (`SavedValues`), and sends each change to be kept.
 * - It sends each request here to be made (`PageNetwork`), and each call to one of the phone's own
 *   features (`HostCalls`).
 * - It is told what the phone's bars cover, at the start and whenever that changes (`SystemBars`).
 * - It is told of the phone's network, of the look the person prefers, and of being left and come
 *   back to (`Device`).
 * - The phone's back button is sent to the page, which goes back a page, or asks to leave the app
 *   when it is on its first (`lynx/page.ts`).
 */
public final class MainActivity extends Activity implements PageHost {

    private static final String TAG = "Auwla";

    /** The bundle's name in the app's assets, where `auwla android` puts it. */
    private static final String BUNDLE = "app.bundle";

    /** Where the color the page last gave its surroundings is kept. */
    private static final String THEME_COLOR = "theme-color";

    /**
     * What a link may open outside the app. Any other, such as `intent:`, could reach into other
     * apps in ways the person did not ask for.
     */
    private static final List<String> LINK_SCHEMES =
            Arrays.asList("http", "https", "mailto", "tel", "sms", "geo");

    /** Keeps the phone's icons readable over the page. */
    private BarIcons barIcons;

    /** What the page sits in, which keeps it clear of the keyboard and the bars. */
    private FrameLayout frame;

    /** The page, or null once the screen has gone. Read from the network's threads too. */
    private volatile LynxView page;

    private SavedValues savedValues;

    /** The page's requests. */
    private PageNetwork network;

    /** The app's cookies, for its requests and its sockets. */
    private Cookies cookies;

    /** How large the app's pictures are, so that each has its room before it has loaded. */
    private PictureSizes pictureSizes;

    /** The phone's network, its look, and whether the app is in front. */
    private Device device;

    /** The look the page's style sheets are drawn for. */
    private LynxColorScheme shownScheme;

    /** What those features need of this screen. */
    private AppScreen screen;

    /** The page's calls to the phone's own features. */
    private HostCalls calls;

    /** The app's changes, shown as they are saved on the PC (`auwla android --watch`). */
    private LiveUpdates updates;

    /** What the phone draws over at each of the page's edges, once the screen has said so. */
    private SystemBars.Edges safeArea;

    /** Whether the page has started, so it can answer the back button. */
    private boolean pageStarted = false;

    /** What the app was opened with from outside, until the page is there to be told. */
    private Intent openedWith;

    /** How long the phone may show the app's icon, in milliseconds. A page that takes longer shows its background meanwhile. */
    private static final long LONGEST_WAIT_FOR_PAGE = 6000;

    /** Whether the page is laid out, with or without something in it yet, or there is a text in its place (`waitForPage`). */
    private boolean pageShown = false;

    /**
     * How many requests the page was sent. Each carries its number, so two alike, such as two
     * presses of back, are two changes of the page's data.
     */
    private int requests = 0;

    /**
     * How long a touch may have waited, in milliseconds, before it counts as made on a screen that stood still.
     */
    private static final long TOUCH_IS_OLD = 500;

    /** When the page was done with the last touch it was told of. */
    private long lastTouchDone = 0;

    /** Whether the page is not told of the touch going on now. */
    private boolean leavesTouchOut = false;

    /**
     * Leave out a touch that was made while the page was still busy with the one before. Android keeps such touches and
     * gives them all afterwards. Someone who pressed a button, saw nothing happen and pressed again would open and close
     * what it opens. The first touch on a busy page still counts, however long it waited.
     */
    @Override
    public boolean dispatchTouchEvent(MotionEvent event) {
        int action = event.getActionMasked();
        if (action == MotionEvent.ACTION_DOWN) {
            boolean isOld = SystemClock.uptimeMillis() - event.getEventTime() > TOUCH_IS_OLD;
            leavesTouchOut = isOld && event.getEventTime() < lastTouchDone;
        }
        if (leavesTouchOut) {
            updates.touched(event, 0, 0, true);
            return true;
        }

        long began = SystemClock.uptimeMillis();
        boolean handled = super.dispatchTouchEvent(event);
        updates.touched(event, began - event.getEventTime(), SystemClock.uptimeMillis() - began, false);
        if (action == MotionEvent.ACTION_CANCEL && page != null) {
            CanceledDrags.forget(page);
        }
        if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
            lastTouchDone = SystemClock.uptimeMillis();
        }
        return handled;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        ((AuwlaApplication) getApplication()).startLynx();
        super.onCreate(savedInstanceState);
        savedValues = SavedValues.open(new File(getFilesDir(), "storage.json"));

        // Whoever has a sign-in cookie is signed in, so these stay out of the phone's backups.
        cookies = Cookies.open(new File(getNoBackupFilesDir(), "cookies.txt"));
        cookies.watch(this::onCookiesChange);
        CookieHandler.setDefault(new MediaCookies(cookies));
        pictureSizes = PictureSizes.open(new File(getCacheDir(), "picture-sizes.txt"));
        network = new PageNetwork(getApplicationContext(), this::sendToPage, cookies);
        screen = new AppScreen(this, this::sendToPage);
        calls = new HostCalls(screen, this::sendToPage);
        device = new Device(this, this::onDeviceChange);
        updates = new LiveUpdates(this);

        // Android makes a screen anew with what it was first opened with, such as a notification pressed days ago.
        boolean isOpenedAnew = savedInstanceState == null && (getIntent().getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0;
        openedWith = isOpenedAnew ? getIntent() : null;
        if (isOpenedAnew) {
            screen.opened(getIntent());
        }

        frame = new FrameLayout(this);
        page = createPage();
        frame.addView(page, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(frame);
        waitForPage();

        barIcons = new BarIcons(this);
        showBackground();
        SystemBars.follow(frame, getResources().getBoolean(R.bool.auwla_edge_to_edge), this::onSafeArea);
        followBackButton();
    }

    /**
     * Draw nothing until the page is there, so that the phone goes on showing the app's icon until then. It takes the icon
     * away with the first frame the app draws, and that one would be empty while the page is still being built.
     *
     * That Lynx has laid the page out is not enough. An app whose first page loads its data (`$routed`) puts nothing on it
     * until the server has answered (`lynx/pages/first-page.ts`), and Lynx lays out that empty page as well.
     *
     * https://developer.android.com/develop/ui/views/launch/splash-screen#suspend-drawing
     */
    private void waitForPage() {
        long until = SystemClock.uptimeMillis() + LONGEST_WAIT_FOR_PAGE;
        frame.getViewTreeObserver().addOnPreDrawListener(new ViewTreeObserver.OnPreDrawListener() {
            @Override
            public boolean onPreDraw() {
                if (!(pageShown && hasContent()) && SystemClock.uptimeMillis() < until) {
                    return false;
                }
                frame.getViewTreeObserver().removeOnPreDrawListener(this);
                return true;
            }
        });
        // A screen where nothing changes is not drawn again by itself.
        frame.postDelayed(frame::invalidate, LONGEST_WAIT_FOR_PAGE);
    }

    /** Whether there is something to see: an element of the app's that has a size, or a text in place of the page. */
    private boolean hasContent() {
        return page == null || showsSomethingIn(page.getLynxUIRoot());
    }

    /**
     * Whether something in `parent` can be seen. A scroll view counts by what is in it: a page of HTML tags stands in one
     * that is as big as the screen, and is there before the app is (`lynx/layout/page-scroll.ts`).
     */
    private static boolean showsSomethingIn(LynxBaseUI parent) {
        for (LynxBaseUI element : parent.getChildren()) {
            boolean hasSize = element.getWidth() > 0 && element.getHeight() > 0;
            if (hasSize && !(element instanceof AbsLynxUIScroll)) {
                return true;
            }
            // A box without a size may still hold one that has: `position: absolute`.
            if (showsSomethingIn(element)) {
                return true;
            }
        }
        return false;
    }

    /** The page is laid out, or a text about why there is none: draw it. */
    private void showPage() {
        pageShown = true;
        frame.invalidate();
    }

    /**
     * The app's background, behind the page and the phone's bars. An app may have another for the
     * dark look (`background` in `native.config.ts`), which the phone picks by itself. A page that
     * sets a color of its own (`<meta name="theme-color">`) has it here instead, and again the next
     * time the app opens, before the page has run.
     */
    private void showBackground() {
        String own = getPreferences(MODE_PRIVATE).getString(THEME_COLOR, null);
        int background = own == null ? getColor(R.color.auwla_background) : colorOf(own);
        frame.setBackgroundColor(background);
        barIcons.showOn(background);
    }

    /** A color the page named, or for `dark` and `light`, the app's own background for that look. */
    private int colorOf(String color) {
        boolean dark = color.equals("dark");
        if (!dark && !color.equals("light")) {
            return Color.parseColor(color);
        }
        Configuration look = new Configuration(getResources().getConfiguration());
        look.uiMode = (look.uiMode & ~Configuration.UI_MODE_NIGHT_MASK)
                | (dark ? Configuration.UI_MODE_NIGHT_YES : Configuration.UI_MODE_NIGHT_NO);
        return createConfigurationContext(look).getColor(R.color.auwla_background);
    }

    /** The view the page runs in, with what the page needs of the app around it. */
    private LynxView createPage() {
        LynxViewBuilder builder = new LynxViewBuilder();
        builder.setTemplateProvider(new BundleProvider(this, updates));
        builder.addBehaviors(Arrays.asList(new TextFieldBehavior(updates::fieldFocus), new TextAreaBehavior(updates::fieldFocus)));
        builder.addBehavior(new PictureBehavior());
        builder.addBehaviors(TextBehaviors.all());
        builder.addBehaviors(BoxBehaviors.all());
        // Behind the others: an element of the app's may take the place of one of them (`TilesBehavior`).
        builder.addBehaviors(NativeElements.all());
        builder.registerModule(HostBridgeModule.NAME, HostBridgeModule.class, this);
        builder.registerModule(WebSocketModule.NAME, WebSocketModule.class, cookies);
        // For `@media (prefers-color-scheme: dark)`, which the engine answers itself.
        shownScheme = colorScheme();
        builder.setColorScheme(shownScheme);

        LynxView view = new PageView(this, builder);
        view.getLynxContext().setRuntimeCacheManager(pictureSizes);
        view.addLynxViewClient(new PageClient());
        // The view of the whole page has the focus, and Android shades what has it once a key of a keyboard is pressed.
        view.setDefaultFocusHighlightEnabled(false);
        return view;
    }

    /**
     * The page's start data (`lynx/page.ts`, `StartData`): its saved values, as `{ key: text }`,
     * who makes its requests, which of the phone's features it has, how things are with the phone,
     * whether its pages move into one another, and what the bars cover.
     */
    private String startData() {
        try {
            return new JSONObject()
                    .put("storage", savedValues.all())
                    .put("cookies", cookies.readable())
                    .put("network", "host")
                    .put("apis", new JSONArray(calls.names()))
                    .put("apiStates", calls.states())
                    .put("device", device.state())
                    .put("pageMotion", true)
                    // Left out when null, as it is in every released app.
                    .put("history", updates.history())
                    .put("openAt", openedWith == null ? null : openedWith.getStringExtra(AppScreen.OPEN_AT))
                    .put("safeArea", inPagePixels(safeArea))
                    .toString();
        } catch (JSONException error) {
            // `put` refuses only a null name.
            throw new IllegalStateException(error);
        }
    }

    // ---- The phone and the page ------------------------------------------------------------

    /**
     * What the phone draws over the page. The first time, as the screen is laid out and before it
     * shows, the page starts with it, so its first layout is already the right one.
     */
    private void onSafeArea(SystemBars.Edges edges) {
        boolean first = safeArea == null;
        if (page == null || edges.sameAs(safeArea)) {
            return;
        }

        safeArea = edges;
        barIcons.setBars(edges.top, edges.bottom);
        if (first) {
            page.renderTemplateUrl(BUNDLE, startData());
            openedWith = null;
        } else {
            JSONObject change = new JSONObject();
            try {
                // `back` too, so the page never takes this for another press of the button.
                change.put("safeArea", inPagePixels(edges)).put("back", false);
            } catch (JSONException error) {
                throw new IllegalStateException(error);
            }
            ask(change);
        }
    }

    /** The phone's network or look has changed, or the app was left or come back to. */
    private void onDeviceChange() {
        // Before the page has started there is no one to tell: its start data will say.
        if (page == null || safeArea == null) {
            return;
        }

        // The style sheets first, so an app that hears of it sees them already changed.
        if (colorScheme() != shownScheme) {
            shownScheme = colorScheme();
            page.updateColorScheme(shownScheme);
        }
        try {
            ask(new JSONObject().put("device", device.state()).put("back", false));
        } catch (JSONException error) {
            throw new IllegalStateException(error);
        }
    }

    private LynxColorScheme colorScheme() {
        return device.isDark() ? LynxColorScheme.DARK : LynxColorScheme.LIGHT;
    }

    /** The phone was turned, or its look changed: the screen stays, and takes it from here. */
    @Override
    public void onConfigurationChanged(Configuration configuration) {
        super.onConfigurationChanged(configuration);
        showBackground();
        device.onConfiguration(configuration);
    }

    /** The edges' sizes as the page counts them, in CSS pixels. */
    private JSONObject inPagePixels(SystemBars.Edges edges) throws JSONException {
        double density = getResources().getDisplayMetrics().density;
        return new JSONObject()
                .put("top", edges.top / density)
                .put("right", edges.right / density)
                .put("bottom", edges.bottom / density)
                .put("left", edges.left / density);
    }

    @Override
    public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        screen.permissionsAnswered(request);
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        screen.appAnswered(request, result, data);
    }

    /** The app was opened from outside while it runs, as by the press of a notification. */
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        screen.opened(intent);
        if (pageStarted) {
            tellOpened(intent);
        } else {
            openedWith = intent;
        }
    }

    /** Show the page that someone outside the app opened it at. */
    private void tellOpened(Intent intent) {
        String path = intent.getStringExtra(AppScreen.OPEN_AT);
        if (screen.openedAgain(intent) || path == null || page == null) {
            return;
        }
        try {
            ask(new JSONObject().put("openAt", path).put("back", false));
        } catch (JSONException error) {
            throw new IllegalStateException(error);
        }
    }

    /** Send the page a global event. Called on any thread. */
    private void sendToPage(String name, JavaOnlyArray arguments) {
        LynxView current = page;
        if (current != null) {
            current.sendGlobalEvent(name, arguments);
        }
    }

    /** Hand the page's main thread `request` (`lynx/page.ts`, `HostRequest`). */
    private void ask(JSONObject request) {
        try {
            request.put("request", ++requests);
            // The page keeps what a request leaves out as the last one had it, and would open that page once more.
            if (!request.has("openAt")) {
                request.put("openAt", "");
            }
        } catch (JSONException error) {
            throw new IllegalStateException(error);
        }
        page.updateData(request.toString());
    }

    /**
     * Take the back button, and the swipe that does the same. From Android 13 the system calls
     * back through its dispatcher; before that it calls `onBackPressed`.
     */
    private void followBackButton() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::goBack);
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        goBack();
    }

    /** Back: the page's to answer, or the way out when there is no page to ask. */
    private void goBack() {
        if (page == null || !pageStarted) {
            finish();
            return;
        }

        try {
            ask(new JSONObject().put("back", true));
        } catch (JSONException error) {
            throw new IllegalStateException(error);
        }
    }

    @Override
    protected void onStart() {
        super.onStart();
        device.setVisible(true);
        updates.start();
    }

    @Override
    protected void onStop() {
        updates.stop();
        device.setVisible(false);
        super.onStop();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (page != null) {
            page.onEnterForeground();
        }
        calls.resume();
    }

    @Override
    protected void onPause() {
        calls.pause();
        if (page != null) {
            page.onEnterBackground();
        }
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        closePage();
        updates.close();
        device.close();
        super.onDestroy();
    }

    /** End the page and what it left running. */
    private void closePage() {
        network.close();
        calls.close();
        if (page != null) {
            LynxView closing = page;
            page = null;
            closing.destroy();
            pictureSizes.close();
        }
    }

    // ---- What the page asks for (`PageHost`) -------------------------------------------------

    @Override
    public void saveValue(String key, String text) {
        savedValues.change(key, text);
    }

    @Override
    public void writeCookie(String url, String text, int number) {
        cookies.write(url, text, number);
    }

    /** The cookies the page may read have changed (`lynx/saved/document-cookie.ts`, `CookiesNow`). Called on any thread. */
    private void onCookiesChange(String readable, int written) {
        JavaOnlyMap now = new JavaOnlyMap();
        now.putString("cookies", readable);
        now.putInt("written", written);
        JavaOnlyArray arguments = new JavaOnlyArray();
        arguments.pushMap(now);
        sendToPage("cookies", arguments);
    }

    @Override
    public PageNetwork network() {
        return network;
    }

    @Override
    public HostCalls calls() {
        return calls;
    }

    @Override
    public void openLink(String url) {
        Uri address = Uri.parse(url);
        String scheme = address.getScheme();
        if (scheme == null || !LINK_SCHEMES.contains(scheme.toLowerCase(Locale.ROOT))) {
            Log.w(TAG, "A link to " + url + " was not opened: it is no web, mail or phone address.");
            return;
        }

        runOnUiThread(() -> {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, address));
            } catch (ActivityNotFoundException error) {
                Log.w(TAG, "No app on this phone opens " + url);
            }
        });
    }

    @Override
    public void showThemeColor(String color) {
        runOnUiThread(() -> {
            getPreferences(MODE_PRIVATE).edit().putString(THEME_COLOR, color).apply();
            showBackground();
        });
    }

    @Override
    public void keepHistory(String history) {
        updates.keepHistory(history);
    }

    @Override
    public void note(String text) {
        updates.note(text);
    }

    @Override
    public void leave() {
        runOnUiThread(this::finish);
    }

    // ---- What Lynx reports about the page ------------------------------------------------------

    /** Follows the page's start, and logs its errors: `adb logcat -s Auwla`. */
    private final class PageClient extends LynxViewClient {

        @Override
        public void onLoadSuccess() {
            pageStarted = true;
            if (openedWith != null) {
                tellOpened(openedWith);
                openedWith = null;
            }
        }

        @Override
        public void onFirstScreen() {
            updates.pageShown();
            showPage();
        }

        /** The bundle could not be read or run: say so on the screen, which would stay blank. */
        @Override
        public void onLoadFailed(String message) {
            Log.e(TAG, "The app could not start: " + message);
            runOnUiThread(() -> showProblem("The app could not start.\n\n" + message));
        }

        @Override
        public void onReceivedError(LynxError error) {
            Log.e(TAG, "Lynx reported an error: " + error);
            updates.note("Lynx reported an error: " + error);
        }
    }

    /** Show `message` in place of the page. */
    private void showProblem(String message) {
        if (page == null) {
            return;
        }
        frame.removeAllViews();
        closePage();

        int margin = (int) (24 * getResources().getDisplayMetrics().density);
        TextView text = new TextView(this);
        text.setText(message);
        text.setTextSize(16);
        text.setGravity(Gravity.CENTER);
        text.setPadding(margin, margin, margin, margin);
        frame.addView(text);
        showPage();
    }
}
