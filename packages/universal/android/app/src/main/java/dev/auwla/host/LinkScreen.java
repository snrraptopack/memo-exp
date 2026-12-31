package dev.auwla.host;

import android.app.Activity;
import android.net.Uri;
import android.os.Bundle;

/**
 * Where a link of the web comes in that opens the app (`links` in `native.config.ts`). It shows nothing, and opens the app at the
 * link's page as a notification does.
 *
 * The link does not go to the app's screen itself, as each app that has one opens it in its own way: most would put a second app over
 * the one that is there, or show it as a part of theirs. In the manifest only when the app names links.
 */
public class LinkScreen extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Uri link = getIntent().getData();
        if (link != null) {
            startActivity(AppScreen.opening(this, pageOf(link)));
        }
        // Android wants a screen that shows nothing to end here.
        finish();
    }

    /** The link's page in the app: `/alert/7?from=ama`. */
    private static String pageOf(Uri link) {
        String path = link.getEncodedPath() == null ? "" : link.getEncodedPath();
        // One slash, as two would begin the address of another website.
        return "/" + path.replaceFirst("^/+", "")
                + (link.getEncodedQuery() == null ? "" : "?" + link.getEncodedQuery())
                + (link.getEncodedFragment() == null ? "" : "#" + link.getEncodedFragment());
    }
}
