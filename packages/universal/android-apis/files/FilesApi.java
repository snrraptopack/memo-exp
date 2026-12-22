package dev.auwla.host;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.ImageDecoder;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.util.Log;
import android.webkit.MimeTypeMap;

import androidx.core.content.FileProvider;

import com.lynx.react.bridge.JavaOnlyArray;
import com.lynx.react.bridge.JavaOnlyMap;
import com.lynx.react.bridge.ReadableMap;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Files the person picks and photos they take: `pickFiles` and `takePhoto`
 * (`lynx/apis/files.ts`). The phone's own picker and camera app do it, so the app needs no
 * permission: it sees only what the person gave it.
 *
 * The page gets a list of what was picked, then asks for each file's bytes a piece at a time.
 */
final class FilesApi implements NativeApi {

    private static final String TAG = "Auwla";

    /** The bytes of one piece. A multiple of three, so that the pieces' base64 needs no padding. */
    private static final int PIECE = 192 * 1024;

    /** The largest file taken. The page keeps files in memory, and a phone has little. */
    private static final int LARGEST = 50 * 1024 * 1024;

    /** How good a photo stays when it is made smaller, from 0 to 100. */
    private static final int QUALITY = 85;

    private final AppScreen screen;
    private final Activity activity;

    /** Reads files, which the screen must not wait for. */
    private final ExecutorService reader = Executors.newSingleThreadExecutor();

    /** The files the page has not taken yet, by number. */
    private final Map<Integer, byte[]> waiting = new HashMap<>();
    private int lastFile = 0;

    FilesApi(AppScreen screen) {
        this.screen = screen;
        this.activity = screen.activity();
    }

    @Override
    public void call(String method, ReadableMap call, Answer answer) {
        switch (method) {
            case "pick":
                pick(call.getMap("value"), answer);
                break;
            case "photo":
                photo(call.getMap("value").getInt("maxSize"), answer);
                break;
            case "read":
                read(call.getMap("value"), answer);
                break;
            default:
                answer.refuse("NotSupportedError", "there is no files." + method + ".");
        }
    }

    @Override
    public void close() {
        reader.shutdownNow();
    }

    // ---- Picking -------------------------------------------------------------------------------

    private void pick(ReadableMap value, Answer answer) {
        int maxSize = value.getInt("maxSize");
        Intent picker = picker(typesIn(value.getString("accept")), value.getBoolean("multiple"));
        boolean opened = screen.open(picker, (done, data) -> {
            if (done && data != null) {
                give(chosenIn(data), maxSize, answer);
            } else {
                answer.give(new JavaOnlyArray());
            }
        });
        if (!opened) {
            answer.refuse("NotSupportedError", "this phone has no app to pick files with.");
        }
    }

    /** The phone's photo picker for pictures and videos alone, where it has one, or its files. */
    private static Intent picker(List<String> types, boolean multiple) {
        boolean onlyMedia = !types.isEmpty() && types.stream().allMatch((type) -> type.startsWith("image/") || type.startsWith("video/"));
        if (onlyMedia && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            Intent picker = new Intent(MediaStore.ACTION_PICK_IMAGES);
            if (types.stream().allMatch((type) -> type.startsWith("image/"))) {
                picker.setType("image/*");
            } else if (types.stream().allMatch((type) -> type.startsWith("video/"))) {
                picker.setType("video/*");
            }
            if (multiple) {
                picker.putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, MediaStore.getPickImagesMaxLimit());
            }
            return picker;
        }

        Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType(types.size() == 1 ? types.get(0) : "*/*")
                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple);
        if (types.size() > 1) {
            picker.putExtra(Intent.EXTRA_MIME_TYPES, types.toArray(new String[0]));
        }
        return picker;
    }

    /** The web's `accept`, such as `image/*,.pdf`, as media types. Empty for any file. */
    private static List<String> typesIn(String accept) {
        Set<String> types = new LinkedHashSet<>();
        for (String part : accept.split(",")) {
            String wanted = part.trim().toLowerCase(Locale.ROOT);
            if (wanted.startsWith(".")) {
                String type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(wanted.substring(1));
                if (type == null) {
                    // One the phone does not know, so it could not show the right files.
                    return new ArrayList<>();
                }
                types.add(type);
            } else if (!wanted.isEmpty()) {
                types.add(wanted);
            }
        }
        return new ArrayList<>(types);
    }

    private static List<Uri> chosenIn(Intent data) {
        List<Uri> chosen = new ArrayList<>();
        ClipData several = data.getClipData();
        if (several != null) {
            for (int index = 0; index < several.getItemCount(); index++) {
                chosen.add(several.getItemAt(index).getUri());
            }
        } else if (data.getData() != null) {
            chosen.add(data.getData());
        }
        return chosen;
    }

    // ---- Taking a photo --------------------------------------------------------------------------

    private void photo(int maxSize, Answer answer) {
        File folder = new File(activity.getCacheDir(), "photos");
        folder.mkdirs();
        File file = new File(folder, "photo-" + System.currentTimeMillis() + ".jpg");
        Uri place = FileProvider.getUriForFile(activity, activity.getPackageName() + ".photos", file);

        Intent camera = new Intent(MediaStore.ACTION_IMAGE_CAPTURE)
                .putExtra(MediaStore.EXTRA_OUTPUT, place)
                .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        // Some camera apps take the permission to write only from here.
        camera.setClipData(ClipData.newRawUri("", place));

        boolean opened = screen.open(camera, (done, data) -> {
            if (!done) {
                file.delete();
                answer.give(new JavaOnlyArray());
                return;
            }
            List<Uri> taken = new ArrayList<>();
            taken.add(place);
            give(taken, maxSize, answer);
            reader.execute(file::delete);
        });
        if (!opened) {
            answer.refuse("NotSupportedError", "this phone has no camera app.");
        }
    }

    // ---- Reading ---------------------------------------------------------------------------------

    /** Read `files`, and answer with what each is. */
    private void give(List<Uri> files, int maxSize, Answer answer) {
        reader.execute(() -> {
            try {
                JavaOnlyArray list = new JavaOnlyArray();
                for (Uri file : files) {
                    list.pushMap(describe(file, maxSize));
                }
                answer.give(list);
            } catch (IOException | RuntimeException error) {
                Log.e(TAG, "A picked file could not be read", error);
                answer.refuse("NotReadableError", String.valueOf(error.getMessage()));
            }
        });
    }

    /** Read one file, keep it for the page, and say what it is. */
    private JavaOnlyMap describe(Uri file, int maxSize) throws IOException {
        ContentResolver phone = activity.getContentResolver();
        String type = phone.getType(file);
        String name = nameOf(file);
        byte[] bytes = null;

        // A moving picture would stop, so it stays as it is.
        if (maxSize > 0 && type != null && type.startsWith("image/") && !type.equals("image/gif")) {
            boolean clear = type.equals("image/png") || type.equals("image/webp");
            bytes = smaller(file, maxSize, clear);
            type = clear ? "image/png" : "image/jpeg";
            name = name.replaceFirst("\\.[^.]*$", "") + (clear ? ".png" : ".jpg");
        }
        if (bytes == null) {
            bytes = readAll(file);
        }

        int number;
        synchronized (waiting) {
            number = ++lastFile;
            waiting.put(number, bytes);
        }
        JavaOnlyMap about = new JavaOnlyMap();
        about.putInt("file", number);
        about.putString("name", name);
        about.putString("type", type == null ? "" : type);
        about.putInt("size", bytes.length);
        return about;
    }

    private String nameOf(Uri file) {
        try (Cursor found = activity.getContentResolver().query(file, new String[] {OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (found != null && found.moveToFirst() && found.getString(0) != null) {
                return found.getString(0);
            }
        }
        String last = file.getLastPathSegment();
        return last == null ? "file" : last;
    }

    private byte[] readAll(Uri file) throws IOException {
        try (InputStream in = activity.getContentResolver().openInputStream(file)) {
            if (in == null) {
                throw new IOException("the file is gone.");
            }
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            byte[] piece = new byte[64 * 1024];
            for (int read = in.read(piece); read != -1; read = in.read(piece)) {
                bytes.write(piece, 0, read);
                if (bytes.size() > LARGEST) {
                    throw new IOException("the file is larger than " + LARGEST / 1024 / 1024 + " MB.");
                }
            }
            return bytes.toByteArray();
        }
    }

    /**
     * A picture whose longer side is `maxSize` pixels at most, and the right way up: a phone's camera
     * saves a photo as it held it, with a note of how to turn it.
     */
    private byte[] smaller(Uri file, int maxSize, boolean clear) throws IOException {
        Bitmap picture;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            picture = ImageDecoder.decodeBitmap(ImageDecoder.createSource(activity.getContentResolver(), file), (decoder, info, source) -> {
                int width = info.getSize().getWidth();
                int height = info.getSize().getHeight();
                double scale = Math.min(1, (double) maxSize / Math.max(width, height));
                decoder.setTargetSize(Math.max(1, (int) (width * scale)), Math.max(1, (int) (height * scale)));
                // One that can be written out again, not one kept on the graphics chip.
                decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
            });
        } else {
            // Android 8.1 cannot turn it. It halves a large one as often as needed, to fit in memory.
            byte[] whole = readAll(file);
            BitmapFactory.Options options = new BitmapFactory.Options();
            options.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(whole, 0, whole.length, options);
            options.inSampleSize = 1;
            while (Math.max(options.outWidth, options.outHeight) / options.inSampleSize > maxSize) {
                options.inSampleSize *= 2;
            }
            options.inJustDecodeBounds = false;
            picture = BitmapFactory.decodeByteArray(whole, 0, whole.length, options);
            if (picture == null) {
                return whole;
            }
        }

        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        picture.compress(clear ? Bitmap.CompressFormat.PNG : Bitmap.CompressFormat.JPEG, QUALITY, bytes);
        picture.recycle();
        return bytes.toByteArray();
    }

    /** Give the page the next piece of a file, as base64. The file is let go with its last. */
    private void read(ReadableMap value, Answer answer) {
        int number = value.getInt("file");
        int from = value.getInt("from");
        reader.execute(() -> {
            byte[] bytes;
            synchronized (waiting) {
                bytes = waiting.get(number);
                if (bytes != null && from + PIECE >= bytes.length) {
                    waiting.remove(number);
                }
            }
            if (bytes == null) {
                answer.refuse("NotReadableError", "the file is gone.");
                return;
            }
            answer.give(Base64.encodeToString(bytes, from, Math.min(PIECE, bytes.length - from), Base64.NO_WRAP));
        });
    }
}
