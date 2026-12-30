package dev.auwla.host;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.MimeTypeMap;
import android.webkit.URLUtil;
import android.widget.Toast;

import com.lynx.react.bridge.ReadableMap;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Files the page has the person keep: a link with `download` (`apis/download/page.ts`). They go among the phone's
 * downloads, where its own app for files shows them, and a line at the bottom of the screen says so.
 *
 * An app may put files there without asking since Android 10. On an older one they go in the app's own folder.
 */
final class DownloadApi implements NativeApi {

    /** What a file is that nothing says the type of. */
    private static final String ANY_TYPE = "application/octet-stream";

    private final Activity activity;

    /** Fetches and writes, which the screen must not wait for. */
    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    DownloadApi(AppScreen screen) {
        this.activity = screen.activity();
    }

    @Override
    public void call(String method, ReadableMap call, Answer answer) {
        ReadableMap value = call.getMap("value");
        String address = value.getString("address");
        String name = value.getString("name");
        worker.execute(() -> {
            try {
                String place = address.startsWith("data:") ? saveText(address, name) : saveFrom(address, name);
                activity.runOnUiThread(() -> {
                    Toast.makeText(activity, place, Toast.LENGTH_LONG).show();
                    answer.give(null);
                });
            } catch (IOException | RuntimeException error) {
                activity.runOnUiThread(() -> answer.refuse("NotReadableError", String.valueOf(error.getMessage())));
            }
        });
    }

    @Override
    public void close() {
        // What is still being saved is finished: the person asked for it.
        worker.shutdown();
    }

    /** `data:image/png;base64,…`, or with the text itself: `data:text/plain,Hello%20there`. */
    private String saveText(String address, String name) throws IOException {
        int comma = address.indexOf(',');
        if (comma == -1) {
            throw new IOException("its address is not complete.");
        }
        String head = address.substring("data:".length(), comma);
        String data = address.substring(comma + 1);
        byte[] bytes = head.endsWith(";base64")
                ? Base64.decode(data, Base64.DEFAULT)
                : Uri.decode(data).getBytes(StandardCharsets.UTF_8);
        String type = head.split(";")[0];
        return save(new ByteArrayInputStream(bytes), named(name, "download", null, type), type);
    }

    /** From the app's server. The connection sends the app's cookies with it (`MediaCookies`). */
    private String saveFrom(String address, String name) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
        try {
            int status = connection.getResponseCode();
            if (status >= 400) {
                throw new IOException("the server answered " + status + ".");
            }
            String type = connection.getContentType() == null ? "" : connection.getContentType().split(";")[0].trim();
            try (InputStream input = connection.getInputStream()) {
                return save(input, named(name, address, connection.getHeaderField("Content-Disposition"), type), type);
            }
        } finally {
            connection.disconnect();
        }
    }

    /** The name the link gives, or else the server, or the last part of the address. With the ending that its type has. */
    private static String named(String given, String address, String disposition, String type) {
        if (given.isEmpty()) {
            return URLUtil.guessFileName(address, disposition, type.isEmpty() ? null : type);
        }
        // A name must not lead to another folder.
        String name = given.replaceAll("[<>:\"/\\\\|?*\\p{Cntrl}]", "_");
        String ending = MimeTypeMap.getSingleton().getExtensionFromMimeType(type);
        return name.lastIndexOf('.') > 0 || ending == null ? name : name + "." + ending;
    }

    /** Save it, and say where it is: `Download/drawing.png`. */
    private String save(InputStream input, String name, String type) throws IOException {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            File folder = activity.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            if (folder == null) {
                throw new IOException("the phone's storage is not there.");
            }
            File file = freeIn(folder, name);
            try (OutputStream output = new FileOutputStream(file)) {
                copy(input, output);
            }
            return file.getPath();
        }

        ContentResolver files = activity.getContentResolver();
        ContentValues about = new ContentValues();
        about.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        about.put(MediaStore.MediaColumns.MIME_TYPE, typeOf(name, type));
        // Nobody else sees it before all of it is there. Android gives it another name when this one is taken.
        about.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri file = files.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, about);
        if (file == null) {
            throw new IOException("the phone took no file.");
        }
        try (OutputStream output = files.openOutputStream(file)) {
            copy(input, output);
        } catch (IOException error) {
            files.delete(file, null, null);
            throw error;
        }
        about.clear();
        about.put(MediaStore.MediaColumns.IS_PENDING, 0);
        files.update(file, about, null, null);
        return Environment.DIRECTORY_DOWNLOADS + "/" + name;
    }

    /** Android ends the name of a file as its type says. So the ending the app chose decides, and not the server's type. */
    private static String typeOf(String name, String type) {
        String ending = name.substring(name.lastIndexOf('.') + 1).toLowerCase(java.util.Locale.ROOT);
        String known = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ending);
        return known != null ? known : name.indexOf('.') > 0 || type.isEmpty() ? ANY_TYPE : type;
    }

    /** `notes.txt`, or `notes (1).txt` when that is there already. */
    private static File freeIn(File folder, String name) {
        int dot = name.lastIndexOf('.');
        String first = dot > 0 ? name.substring(0, dot) : name;
        String ending = dot > 0 ? name.substring(dot) : "";
        File file = new File(folder, name);
        for (int number = 1; file.exists(); number++) {
            file = new File(folder, first + " (" + number + ")" + ending);
        }
        return file;
    }

    private static void copy(InputStream input, OutputStream output) throws IOException {
        byte[] part = new byte[64 * 1024];
        for (int length = input.read(part); length != -1; length = input.read(part)) {
            output.write(part, 0, length);
        }
    }
}
