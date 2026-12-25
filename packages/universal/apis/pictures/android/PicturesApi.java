package dev.auwla.host;

import android.app.Activity;
import android.net.Uri;
import android.util.Base64;

import com.lynx.react.bridge.JavaOnlyMap;
import com.lynx.react.bridge.ReadableArray;
import com.lynx.react.bridge.ReadableMap;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLConnection;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Pictures for a `<canvas>`, and for an `Image` that is on no page (`elements/canvas/pictures.ts`). They are fetched here and
 * kept in `PictureStore`, where a canvas finds them by their names. The page only gets their size.
 */
final class PicturesApi implements NativeApi {

    private final Activity activity;

    /** Fetches and reads them, which the screen must not wait for. Several at once, as a page has several. */
    private final ExecutorService workers = Executors.newFixedThreadPool(3);

    PicturesApi(AppScreen screen) {
        this.activity = screen.activity();
    }

    @Override
    public void call(String method, ReadableMap call, Answer answer) {
        ReadableMap value = call.getMap("value");
        if (method.equals("drop")) {
            ReadableArray ids = value.getArray("ids");
            for (int index = 0; index < ids.size(); index++) {
                PictureStore.ALL.drop(ids.getString(index));
            }
            answer.give(null);
            return;
        }

        String id = value.getString("id");
        String address = value.getString("address");
        workers.execute(() -> {
            try {
                PictureStore.Picture picture = PictureStore.ALL.keep(id, bytesAt(address));
                JavaOnlyMap about = new JavaOnlyMap();
                about.putInt("width", picture.width);
                about.putInt("height", picture.height);
                activity.runOnUiThread(() -> answer.give(about));
            } catch (IOException | RuntimeException | OutOfMemoryError error) {
                activity.runOnUiThread(() -> answer.refuse("EncodingError", String.valueOf(error.getMessage())));
            }
        });
    }

    @Override
    public void close() {
        workers.shutdownNow();
        PictureStore.ALL.clear();
    }

    private static byte[] bytesAt(String address) throws IOException {
        if (address.startsWith("data:")) {
            int comma = address.indexOf(',');
            if (comma == -1) {
                throw new IOException("its address is not complete.");
            }
            String data = address.substring(comma + 1);
            return address.substring(0, comma).endsWith(";base64")
                    ? Base64.decode(data, Base64.DEFAULT)
                    : Uri.decode(data).getBytes(StandardCharsets.UTF_8);
        }

        // From the app's server or any other, with that one's cookies (`MediaCookies`), or a file that the person picked.
        URLConnection connection = new URL(address).openConnection();
        try {
            if (connection instanceof HttpURLConnection && ((HttpURLConnection) connection).getResponseCode() >= 400) {
                throw new IOException("the server answered " + ((HttpURLConnection) connection).getResponseCode() + ".");
            }
            try (InputStream input = connection.getInputStream()) {
                ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                byte[] part = new byte[64 * 1024];
                for (int length = input.read(part); length != -1; length = input.read(part)) {
                    bytes.write(part, 0, length);
                }
                return bytes.toByteArray();
            }
        } finally {
            if (connection instanceof HttpURLConnection) {
                ((HttpURLConnection) connection).disconnect();
            }
        }
    }
}
