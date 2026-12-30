package dev.auwla.plugin;

import android.content.Context;
import android.content.Intent;

/** The app's own pages, for native code that opens the app: a notification of a push library, an alarm. It works while the app is closed. */
public final class AppPage {

    /** What the app looks for as it is opened (`AppScreen.OPEN_AT`). */
    private static final String OPEN_AT = "dev.auwla.open";

    private AppPage() {}

    /**
     * What opens the app at `path`, one of its pages: `/alert/7`. The phone's back button leads from there to the start. Give it to
     * `PendingIntent.getActivity` for a notification, or to `startActivity`.
     */
    public static Intent at(Context context, String path) {
        // The app's one screen, by what the phone's own list of apps opens: this module does not know its class.
        return context.getPackageManager().getLaunchIntentForPackage(context.getPackageName())
                .setPackage(null)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP)
                .putExtra(OPEN_AT, path);
    }
}
