package dev.auwla.host;

import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import com.lynx.tasm.LynxEngine;
import com.lynx.tasm.TemplateBundle;
import com.lynx.tasm.group.BitmapSize;
import com.lynx.tasm.group.ILynxViewRuntimeCacheManager;

import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * How large each picture is that the app has shown, by its address, also from one start to the next.
 *
 * A picture that the CSS gives no size is as large as its file says, and that is known only once it has
 * loaded. Until then it is a flat line, and everything below it jumps as it comes: a chat with photos did
 * so each time it was opened. A browser has the same the first time, but then has the picture at hand.
 *
 * Lynx has a place for this. It tells the view's cache how large each picture is as it loads, and asks the
 * cache as it lays one out (`AutoSizeImage`). Only a view in a group has such a cache, and only until the
 * app closes, so the page is given this one.
 */
final class PictureSizes implements ILynxViewRuntimeCacheManager {

    private static final String TAG = "AuwlaPictureSizes";

    /** How many are kept: those shown last. */
    private static final int MOST = 2000;

    /** An address longer than this is a picture itself (`data:`), and is not kept. */
    private static final int LONGEST_ADDRESS = 2000;

    /** How long after a new one the file is written, in milliseconds. Pictures come many at once. */
    private static final long WRITE_AFTER = 2000;

    private final File file;

    /** By address, the one asked for last at the end. */
    private final LinkedHashMap<String, BitmapSize> sizes = new LinkedHashMap<String, BitmapSize>(64, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, BitmapSize> eldest) {
            return size() > MOST;
        }
    };

    /** Reads and writes the file, one after the other. */
    private final ExecutorService disk = Executors.newSingleThreadExecutor();
    private final Handler later = new Handler(Looper.getMainLooper());
    private final Runnable write = () -> disk.execute(this::write);

    /** Whether there is something that the file does not have. */
    private boolean isNew = false;
    private boolean isClosed = false;

    private PictureSizes(File file) {
        this.file = file;
    }

    /** The sizes in `file`. They are read beside the app's start, and are there well before its first page. */
    static PictureSizes open(File file) {
        PictureSizes sizes = new PictureSizes(file);
        sizes.disk.execute(sizes::read);
        return sizes;
    }

    /** The screen has gone: write what is new. */
    synchronized void close() {
        isClosed = true;
        later.removeCallbacks(write);
        disk.execute(this::write);
        disk.shutdown();
    }

    // ---- What Lynx asks for ----------------------------------------------------------------------

    @Override
    public synchronized BitmapSize getBitmapSizeCache(String address) {
        return address == null ? null : sizes.get(address);
    }

    /** A picture has loaded. One whose file has changed has its new size from here on, and Lynx lays it out again. */
    @Override
    public synchronized void setBitmapSizeCache(String address, int width, int height) {
        if (address == null || address.length() > LONGEST_ADDRESS || width <= 0 || height <= 0) {
            return;
        }
        BitmapSize known = sizes.get(address);
        if (known == null || known.getWidth() != width || known.getHeight() != height) {
            sizes.put(address, new BitmapSize(address, width, height));
            isNew = true;
            if (!isClosed) {
                later.removeCallbacks(write);
                later.postDelayed(write, WRITE_AFTER);
            }
        }
    }

    // The same cache can hold a page's bundle and its engine for the next view. This app has one view.

    @Override
    public void setTemplateBundle(TemplateBundle bundle) {}

    @Override
    public TemplateBundle getTemplateBundle() {
        return null;
    }

    @Override
    public void setLynxEngine(LynxEngine engine) {}

    @Override
    public LynxEngine getLynxEngine() {
        return null;
    }

    @Override
    public boolean isEngineCacheEnabled() {
        return false;
    }

    // ---- The file: a line for each, `width height address` ---------------------------------------

    private void read() {
        if (!file.exists()) {
            return;
        }
        List<BitmapSize> found = new ArrayList<>();
        try (BufferedReader reader = Files.newBufferedReader(file.toPath(), StandardCharsets.UTF_8)) {
            String line;
            while ((line = reader.readLine()) != null) {
                String[] parts = line.split(" ", 3);
                found.add(new BitmapSize(parts[2], Integer.parseInt(parts[0]), Integer.parseInt(parts[1])));
            }
        } catch (IOException | RuntimeException error) {
            // Without them a picture has its size when it has loaded.
            Log.w(TAG, "Could not read the sizes of pictures in " + file + ".", error);
            return;
        }
        synchronized (this) {
            for (BitmapSize size : found) {
                // One that has loaded meanwhile is newer.
                sizes.putIfAbsent(size.getSource(), size);
            }
        }
    }

    private void write() {
        List<BitmapSize> all;
        synchronized (this) {
            if (!isNew) {
                return;
            }
            isNew = false;
            all = new ArrayList<>(sizes.values());
        }
        File written = new File(file.getPath() + ".new");
        try (BufferedWriter writer = Files.newBufferedWriter(written.toPath(), StandardCharsets.UTF_8)) {
            for (BitmapSize size : all) {
                if (size.getSource().indexOf('\n') < 0) {
                    writer.write(size.getWidth() + " " + size.getHeight() + " " + size.getSource());
                    writer.newLine();
                }
            }
        } catch (IOException error) {
            Log.w(TAG, "Could not write the sizes of pictures to " + written + ".", error);
            return;
        }
        if (!written.renameTo(file)) {
            Log.w(TAG, "Could not move the sizes of pictures into " + file + ".");
        }
    }
}
