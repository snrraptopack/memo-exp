package dev.auwla.host;

import android.content.Context;
import android.net.Uri;

import java.io.File;

/**
 * Where the files the person picked are kept while the app runs (`FilesApi`). The page knows each by its number. A request
 * that sends one takes its bytes from here (`PageNetwork`), and an element that shows one gets its address, so neither
 * needs the bytes to go through the page's script.
 *
 * They are in the app's cache, which the phone may empty by itself when it is short of room.
 */
final class PickedFiles {

    /** Whether the ones from the last time the app ran are gone. */
    private static boolean emptied = false;
    private static int last = 0;

    private PickedFiles() {}

    /** The number of a new file, for whoever is about to write it. */
    static synchronized int add(Context context) {
        File folder = folder(context);
        if (!emptied) {
            emptied = true;
            File[] old = folder.listFiles();
            for (File file : old == null ? new File[0] : old) {
                file.delete();
            }
        }
        folder.mkdirs();
        return ++last;
    }

    /** File `number`, whether it is there or not. */
    static File file(Context context, int number) {
        return new File(folder(context), String.valueOf(number));
    }

    /** Where file `number` is, for an element that shows it. */
    static String address(Context context, int number) {
        return Uri.fromFile(file(context, number)).toString();
    }

    private static File folder(Context context) {
        return new File(context.getCacheDir(), "picked");
    }
}
