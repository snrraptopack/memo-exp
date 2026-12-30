package dev.auwla.host;

import android.util.Log;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/**
 * The app's saved values (`localStorage` in the app's code): each key with its value's text, kept in
 * one JSON file in the app's own folder, as the desktop host keeps `<app>.storage.json`.
 *
 * The page gets every value when it starts (the page's start data, `MainActivity`), and sends
 * each change after that (`HostBridgeModule`). The values stay until the app is uninstalled or
 * its data is cleared.
 */
final class SavedValues {

    private static final String TAG = "AuwlaSavedValues";

    /** The file the values are kept in. */
    private final File file;

    /** The values as the file holds them: each key with its value's text. */
    private final JSONObject values;

    private SavedValues(File file, JSONObject values) {
        this.file = file;
        this.values = values;
    }

    /** The values in `file`, or none when it is missing or cannot be read. */
    static SavedValues open(File file) {
        JSONObject values = new JSONObject();
        if (file.exists()) {
            try {
                String text = new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
                values = new JSONObject(text);
            } catch (IOException | JSONException error) {
                // A damaged file starts the app with nothing saved rather than not at all.
                Log.w(TAG, "Could not read the saved values in " + file + "; starting with none.", error);
            }
        }
        return new SavedValues(file, values);
    }

    /** Every value, for the page's start data. A copy, so later changes don't reach it. */
    synchronized JSONObject all() {
        try {
            return new JSONObject(values.toString());
        } catch (JSONException error) {
            // A JSON object's own text always reads back.
            throw new IllegalStateException(error);
        }
    }

    /** Keep `text` as the value of `key`, or remove the key when `text` is null; then save. */
    synchronized void change(String key, String text) {
        try {
            if (text == null) {
                values.remove(key);
            } else {
                values.put(key, text);
            }
        } catch (JSONException error) {
            // `put` refuses only a null key, which the page never sends.
            Log.w(TAG, "Could not keep the saved value " + key + ".", error);
            return;
        }
        write();
    }

    /**
     * Write every value to the file: first to a file beside it, then renamed over it, so a write
     * cut short never leaves half a file.
     */
    private void write() {
        File written = new File(file.getPath() + ".new");
        try (FileOutputStream output = new FileOutputStream(written)) {
            output.write(values.toString().getBytes(StandardCharsets.UTF_8));
            output.getFD().sync();
        } catch (IOException error) {
            Log.w(TAG, "Could not save the values to " + written + ".", error);
            return;
        }

        if (!written.renameTo(file)) {
            Log.w(TAG, "Could not move the saved values into " + file + ".");
        }
    }
}
