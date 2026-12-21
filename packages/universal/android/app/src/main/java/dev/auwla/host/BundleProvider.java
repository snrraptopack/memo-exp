package dev.auwla.host;

import android.content.Context;

import com.lynx.tasm.provider.AbsTemplateProvider;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;

/**
 * Loads the page's bundle for Lynx, which loads nothing itself. The bundle is in the app's
 * assets, where `auwla android` puts it (`app/src/main/assets/app.bundle`).
 */
final class BundleProvider extends AbsTemplateProvider {

    /** The app's context, which outlives the screen that made this provider. */
    private final Context context;

    BundleProvider(Context context) {
        this.context = context.getApplicationContext();
    }

    /** Read the asset at `name` on its own thread, and give Lynx its bytes or why it failed. */
    @Override
    public void loadTemplate(String name, Callback callback) {
        Thread reader = new Thread(() -> {
            try {
                callback.onSuccess(readAsset(name));
            } catch (IOException error) {
                callback.onFailed("Could not read the bundle " + name + " from the app: " + error.getMessage());
            }
        }, "auwla-bundle");
        reader.start();
    }

    /** The whole of the asset at `name`. */
    private byte[] readAsset(String name) throws IOException {
        try (InputStream input = context.getAssets().open(name);
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = input.read(buffer)) != -1) {
                output.write(buffer, 0, read);
            }
            return output.toByteArray();
        }
    }
}
