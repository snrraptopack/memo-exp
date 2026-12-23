package dev.auwla.host;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.ImageDecoder;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.RectF;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.util.Log;
import android.util.Size;
import android.webkit.MimeTypeMap;

import androidx.core.content.FileProvider;

import com.lynx.react.bridge.JavaOnlyArray;
import com.lynx.react.bridge.JavaOnlyMap;
import com.lynx.react.bridge.ReadableArray;
import com.lynx.react.bridge.ReadableMap;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Files the person picks and photos they take: `pickFiles` and `takePhoto`
 * (`lynx/apis/files.ts`). The phone's own picker and camera app do it, so the app needs no
 * permission: it sees only what the person gave it.
 *
 * The files stay here (`PickedFiles`), and the page gets a list of what was picked. A file it sends or shows is taken from
 * here. Only an app that reads one gets its bytes, a piece at a time. The page's canvas is drawn here too
 * (`lynx/apis/pictures.ts`).
 */
final class FilesApi implements NativeApi {

    private static final String TAG = "Auwla";

    /** The largest file taken. An app that reads one has it in memory, and a phone has little. */
    private static final int LARGEST = 50 * 1024 * 1024;

    /** The longest side of a picture the page may ask for, in pixels. More would not fit in memory. */
    private static final int LONGEST_SIDE = 8192;

    /** How good a photo stays when it is made smaller, from 0 to 100. */
    private static final int QUALITY = 85;

    private final AppScreen screen;
    private final Activity activity;

    /** Reads files, which the screen must not wait for. */
    private final ExecutorService reader = Executors.newSingleThreadExecutor();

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
                work(answer, () -> read(call.getMap("value")));
                break;
            case "measure":
                work(answer, () -> measure(call.getMap("value").getInt("file")));
                break;
            case "draw":
                work(answer, () -> draw(call.getMap("value")));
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

    /** Something that takes a while, and what it gives the page. */
    private interface Work {
        Object run() throws IOException;
    }

    /** Do `work` away from the screen's thread, and answer with what it gives. */
    private void work(Answer answer, Work work) {
        reader.execute(() -> {
            try {
                answer.give(work.run());
            } catch (IOException | RuntimeException error) {
                Log.e(TAG, "A picked file could not be read", error);
                answer.refuse("NotReadableError", String.valueOf(error.getMessage()));
            } catch (OutOfMemoryError error) {
                answer.refuse("NotReadableError", "the picture is too large for this phone.");
            }
        });
    }

    /** Keep `files`, and answer with what each is. */
    private void give(List<Uri> files, int maxSize, Answer answer) {
        work(answer, () -> {
            JavaOnlyArray list = new JavaOnlyArray();
            for (Uri file : files) {
                list.pushMap(keep(file, maxSize));
            }
            return list;
        });
    }

    /** Copy one file to where the app keeps it, and say what it is. */
    private JavaOnlyMap keep(Uri file, int maxSize) throws IOException {
        String type = activity.getContentResolver().getType(file);
        String name = nameOf(file);
        int number = PickedFiles.add(activity);

        // A moving picture would stop, so it stays as it is.
        if (maxSize > 0 && type != null && type.startsWith("image/") && !type.equals("image/gif")) {
            boolean clear = type.equals("image/png") || type.equals("image/webp");
            type = clear ? "image/png" : "image/jpeg";
            name = name.replaceFirst("\\.[^.]*$", "") + (clear ? ".png" : ".jpg");
            write(number, smaller(file, maxSize), type, QUALITY);
        } else {
            copy(file, PickedFiles.file(activity, number));
        }
        return describe(number, name, type == null ? "" : type);
    }

    /** What the page gets to know of a file (`HostFile` in `lynx/apis/files.ts`). */
    private JavaOnlyMap describe(int number, String name, String type) {
        JavaOnlyMap about = new JavaOnlyMap();
        about.putInt("file", number);
        about.putString("name", name);
        about.putString("type", type);
        about.putInt("size", (int) PickedFiles.file(activity, number).length());
        about.putString("address", PickedFiles.address(activity, number));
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

    private void copy(Uri from, File to) throws IOException {
        try (InputStream in = activity.getContentResolver().openInputStream(from); OutputStream out = new FileOutputStream(to)) {
            if (in == null) {
                throw new IOException("the file is gone.");
            }
            byte[] piece = new byte[64 * 1024];
            long size = 0;
            for (int read = in.read(piece); read != -1; read = in.read(piece)) {
                size += read;
                if (size > LARGEST) {
                    throw new IOException("the file is larger than " + LARGEST / 1024 / 1024 + " MB.");
                }
                out.write(piece, 0, read);
            }
        } catch (IOException error) {
            to.delete();
            throw error;
        }
    }

    /**
     * A picture whose longer side is `maxSize` pixels at most, and the right way up: a phone's camera
     * saves a photo as it held it, with a note of how to turn it.
     */
    private Bitmap smaller(Uri file, int maxSize) throws IOException {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return ImageDecoder.decodeBitmap(ImageDecoder.createSource(activity.getContentResolver(), file), (decoder, info, source) -> {
                int width = info.getSize().getWidth();
                int height = info.getSize().getHeight();
                double scale = Math.min(1, (double) maxSize / Math.max(width, height));
                decoder.setTargetSize(Math.max(1, (int) (width * scale)), Math.max(1, (int) (height * scale)));
                // One that can be written out again, not one kept on the graphics chip.
                decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
            });
        }

        // Android 8.1 cannot turn it. It halves a large one as often as needed, to fit in memory.
        File whole = File.createTempFile("picture", null, activity.getCacheDir());
        try {
            copy(file, whole);
            Size size = sizeOf(whole);
            int half = 1;
            while (Math.max(size.getWidth(), size.getHeight()) / half > maxSize) {
                half *= 2;
            }
            return decode(whole, half);
        } finally {
            whole.delete();
        }
    }

    /** Write `picture` as file `number`, and let go of it. */
    private void write(int number, Bitmap picture, String type, int quality) throws IOException {
        Bitmap.CompressFormat format = type.equals("image/png") ? Bitmap.CompressFormat.PNG
                : type.equals("image/webp") ? Bitmap.CompressFormat.WEBP
                : Bitmap.CompressFormat.JPEG;
        try (OutputStream out = new FileOutputStream(PickedFiles.file(activity, number))) {
            picture.compress(format, quality, out);
        } finally {
            picture.recycle();
        }
    }

    /** Give the page the bytes `from` up to `to` of a file, as base64. */
    private String read(ReadableMap value) throws IOException {
        int from = value.getInt("from");
        byte[] bytes = new byte[value.getInt("to") - from];
        try (RandomAccessFile file = new RandomAccessFile(PickedFiles.file(activity, value.getInt("file")), "r")) {
            file.seek(from);
            file.readFully(bytes);
        }
        return Base64.encodeToString(bytes, Base64.NO_WRAP);
    }

    // ---- The page's canvas -----------------------------------------------------------------------

    /** `createImageBitmap`: how large a picture is, the right way up. */
    private JavaOnlyMap measure(int number) throws IOException {
        Size size = sizeOf(PickedFiles.file(activity, number));
        JavaOnlyMap answer = new JavaOnlyMap();
        answer.putInt("width", size.getWidth());
        answer.putInt("height", size.getHeight());
        return answer;
    }

    /** `convertToBlob`: a new picture with others drawn on it. */
    private JavaOnlyMap draw(ReadableMap value) throws IOException {
        int width = value.getInt("width");
        int height = value.getInt("height");
        if (width < 1 || height < 1 || width > LONGEST_SIDE || height > LONGEST_SIDE) {
            throw new IOException("a picture of " + width + " by " + height + " pixels cannot be made.");
        }

        Bitmap made = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(made);
        ReadableArray drawings = value.getArray("drawings");
        for (int index = 0; index < drawings.size(); index++) {
            ReadableMap drawing = drawings.getMap(index);
            drawPicture(canvas, PickedFiles.file(activity, drawing.getInt("file")), placeIn(drawing.getArray("from")), placeIn(drawing.getArray("to")));
        }

        String asked = value.getString("type");
        // As in a browser, a type it does not know gives a PNG.
        String type = asked.equals("image/jpeg") || asked.equals("image/webp") ? asked : "image/png";
        int number = PickedFiles.add(activity);
        write(number, made, type, value.getInt("quality"));
        return describe(number, "blob", type);
    }

    /** Draw the part `from` of the picture in `file` where `to` says, as large as that is. */
    private static void drawPicture(Canvas canvas, File file, RectF from, RectF to) throws IOException {
        if (from.isEmpty() || to.isEmpty()) {
            return;
        }
        // A camera's photo has many times the pixels it is drawn with. Taking every second one, or fourth, saves the memory.
        int half = 1;
        while (from.width() / (half * 2) >= to.width() && from.height() / (half * 2) >= to.height()) {
            half *= 2;
        }
        Size whole = sizeOf(file);
        Bitmap picture = decode(file, half);
        float acrossScale = (float) picture.getWidth() / whole.getWidth();
        float downScale = (float) picture.getHeight() / whole.getHeight();
        Rect part = new Rect(Math.round(from.left * acrossScale), Math.round(from.top * downScale),
                Math.round(from.right * acrossScale), Math.round(from.bottom * downScale));
        canvas.drawBitmap(picture, part, to, new Paint(Paint.FILTER_BITMAP_FLAG));
        picture.recycle();
    }

    /** `[left, top, width, height]` as a rectangle. */
    private static RectF placeIn(ReadableArray numbers) {
        float left = (float) numbers.getDouble(0);
        float top = (float) numbers.getDouble(1);
        return new RectF(left, top, left + (float) numbers.getDouble(2), top + (float) numbers.getDouble(3));
    }

    /** A picture's size in pixels, the right way up. */
    private static Size sizeOf(File file) throws IOException {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            Size[] size = new Size[1];
            // It says the size only on the way to the picture, so that one is made as small as can be.
            ImageDecoder.decodeBitmap(ImageDecoder.createSource(file), (decoder, info, source) -> {
                size[0] = info.getSize();
                decoder.setTargetSize(1, 1);
            }).recycle();
            return size[0];
        }
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inJustDecodeBounds = true;
        BitmapFactory.decodeFile(file.getPath(), options);
        if (options.outWidth < 1 || options.outHeight < 1) {
            throw new IOException("it is no picture this phone can read.");
        }
        return new Size(options.outWidth, options.outHeight);
    }

    /** The picture in `file`, with one pixel for each `half` across and down. */
    private static Bitmap decode(File file, int half) throws IOException {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return ImageDecoder.decodeBitmap(ImageDecoder.createSource(file), (decoder, info, source) -> {
                decoder.setTargetSampleSize(half);
                decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
            });
        }
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inSampleSize = half;
        Bitmap picture = BitmapFactory.decodeFile(file.getPath(), options);
        if (picture == null) {
            throw new IOException("it is no picture this phone can read.");
        }
        return picture;
    }
}
