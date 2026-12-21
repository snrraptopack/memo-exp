package dev.auwla.host;

import android.app.Activity;
import android.os.Bundle;
import android.util.Log;
import android.view.Gravity;
import android.widget.TextView;

import com.lynx.tasm.LynxError;
import com.lynx.tasm.LynxView;
import com.lynx.tasm.LynxViewBuilder;
import com.lynx.tasm.LynxViewClient;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.util.Collections;

/**
 * The app's one screen: the Auwla app's page, in a LynxView that fills it. This is the phone's
 * counterpart of the desktop host (`hosts/app-host.js`), and speaks to the page the same way:
 *
 * - The page starts with its saved values (`SavedValues`), and sends each change to be kept.
 * - The phone's back button is sent to the page, which goes back a page, or asks to leave the app
 *   when it is on its first (`lynx/page.ts`).
 */
public final class MainActivity extends Activity implements PageHost {

    private static final String TAG = "Auwla";

    /** The bundle's name in the app's assets, where `auwla android` puts it. */
    private static final String BUNDLE = "app.bundle";

    /** The page, or null once the screen has gone. */
    private LynxView page;

    private SavedValues savedValues;

    /** Whether the page has started, so it can answer the back button. */
    private boolean pageStarted = false;

    /**
     * How many requests the page was sent. Each carries its number, so two alike, such as two
     * presses of back, are two changes of the page's data.
     */
    private int requests = 0;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        savedValues = SavedValues.open(new File(getFilesDir(), "storage.json"));
        page = createPage();
        setContentView(page);
        page.renderTemplateUrl(BUNDLE, startData());
    }

    /** The view the page runs in, with what the page needs of the app around it. */
    private LynxView createPage() {
        LynxViewBuilder builder = new LynxViewBuilder();
        builder.setTemplateProvider(new BundleProvider(this));
        builder.addBehaviors(Collections.singletonList(new TextFieldBehavior()));
        builder.registerModule(HostBridgeModule.NAME, HostBridgeModule.class, this);
        builder.registerModule(WebSocketModule.NAME, WebSocketModule.class);

        LynxView view = builder.build(this);
        view.addLynxViewClient(new PageClient());
        return view;
    }

    /** The page's start data: its saved values, as `{ "storage": { key: text } }`. */
    private String startData() {
        try {
            return new JSONObject().put("storage", savedValues.all()).toString();
        } catch (JSONException error) {
            // `put` refuses only a null name.
            throw new IllegalStateException(error);
        }
    }

    // ---- The phone and the page ------------------------------------------------------------

    /** Back: the page's to answer, or the system's when there is no page to ask. */
    @Override
    public void onBackPressed() {
        if (page == null || !pageStarted) {
            super.onBackPressed();
            return;
        }

        requests++;
        page.updateData("{\"back\":true,\"request\":" + requests + "}");
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (page != null) {
            page.onEnterForeground();
        }
    }

    @Override
    protected void onPause() {
        if (page != null) {
            page.onEnterBackground();
        }
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (page != null) {
            page.destroy();
            page = null;
        }
        super.onDestroy();
    }

    // ---- What the page asks for (`PageHost`) -------------------------------------------------

    @Override
    public void saveValue(String key, String text) {
        savedValues.change(key, text);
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
        }
    }

    /** Show `message` in place of the page. */
    private void showProblem(String message) {
        if (page == null) {
            return;
        }
        page.destroy();
        page = null;

        int margin = (int) (24 * getResources().getDisplayMetrics().density);
        TextView text = new TextView(this);
        text.setText(message);
        text.setTextSize(16);
        text.setGravity(Gravity.CENTER);
        text.setPadding(margin, margin, margin, margin);
        setContentView(text);
    }
}
