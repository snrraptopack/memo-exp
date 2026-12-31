package dev.auwla.host;

import android.content.Context;
import android.view.View;

import com.lynx.react.bridge.Callback;
import com.lynx.react.bridge.JavaOnlyMap;
import com.lynx.react.bridge.ReadableArray;
import com.lynx.react.bridge.ReadableMap;
import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.LynxUIMethod;
import com.lynx.tasm.behavior.ui.LynxUI;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

/**
 * Takes what a page draws with WebGL, and gives it to the thread that draws (`GlThread`). The page's side of this is
 * `elements/webgl/element-device.ts`.
 *
 * The class and its method are public because Lynx calls them by their names.
 */
public final class GlUI extends LynxUI<View> {

    private static final int DONE = 0;

    /** The canvases of this page that have a context. They go with it. */
    private final Set<String> canvases = new HashSet<>();

    GlUI(LynxContext context) {
        super(context);
    }

    @Override
    protected View createView(Context context) {
        return new View(context);
    }

    @Override
    public void destroy() {
        GlThread.lose(new HashSet<>(canvases));
        CanvasUI.forget(canvases);
        canvases.clear();
        super.destroy();
    }

    /**
     * Do these commands of the context on `canvas`. With a question in `ask`, this waits until they are done and answers it.
     * Without one it does not wait.
     */
    @LynxUIMethod
    public void auwlaGl(ReadableMap question, Callback callback) {
        String canvas = question.getString("canvas");
        String ask = question.getString("ask");
        if (ask.equals("behind")) {
            // Answered here: the thread that draws is busy.
            callback.invoke(DONE, behind(canvas));
            return;
        }
        GlWork work = new GlWork(
            bytes(question.getString("commands")), strings(question.getArray("texts")), pictures(question.getArray("pictures")),
            question.getBoolean("isFrame"), ask, numbers(question.getArray("numbers")), strings(question.getArray("words")));

        if (ask.isEmpty()) {
            GlThread.tell(canvas, work);
            callback.invoke(DONE, work.isFrame ? behind(canvas) : new JavaOnlyMap());
            return;
        }
        if (ask.equals("begin")) {
            canvases.add(canvas);
        } else if (ask.equals("lose")) {
            canvases.remove(canvas);
            GlThread.ask(canvas, work, null);
            // Its last picture goes too. A view that still shows it has it itself.
            CanvasUI.forget(Collections.singleton(canvas));
            callback.invoke(DONE, new JavaOnlyMap());
            return;
        }
        Object said = GlThread.ask(canvas, work, CanvasUI.named(canvas, getLynxContext()));
        JavaOnlyMap answer = new JavaOnlyMap();
        if (said instanceof byte[]) {
            byte[] bytes = (byte[]) said;
            answer.putString("words", words(bytes));
            answer.putInt("size", bytes.length);
        } else if (said != null) {
            answer.putString("json", (String) said);
        }
        callback.invoke(DONE, answer);
    }

    /** `1` where a frame of this canvas waits for the one before it. */
    private static JavaOnlyMap behind(String canvas) {
        JavaOnlyMap answer = new JavaOnlyMap();
        answer.putString("json", GlThread.isBehind(canvas) ? "1" : "0");
        return answer;
    }

    /** The bytes that the page wrote as a text, one in the low bits of each character. */
    private static byte[] bytes(String text) {
        char[] characters = text.toCharArray();
        byte[] bytes = new byte[characters.length];
        for (int index = 0; index < bytes.length; index++) {
            bytes[index] = (byte) characters[index];
        }
        return bytes;
    }

    /** The same the other way: `[1,-20]`, a whole number for each four bytes, as the page reads JSON quicker than characters. */
    private static String words(byte[] bytes) {
        ByteBuffer whole = ByteBuffer.wrap(Arrays.copyOf(bytes, (bytes.length + 3) / 4 * 4)).order(ByteOrder.LITTLE_ENDIAN);
        StringBuilder words = new StringBuilder(whole.capacity() * 2 + 2).append('[');
        while (whole.hasRemaining()) {
            words.append(words.length() == 1 ? "" : ",").append(whole.getInt());
        }
        return words.append(']').toString();
    }

    private static String[] strings(ReadableArray array) {
        String[] strings = new String[array.size()];
        for (int index = 0; index < strings.length; index++) {
            strings[index] = array.getString(index);
        }
        return strings;
    }

    private static double[] numbers(ReadableArray array) {
        double[] numbers = new double[array.size()];
        for (int index = 0; index < numbers.length; index++) {
            numbers[index] = array.getDouble(index);
        }
        return numbers;
    }

    /** The pictures by these names, null for one that is not there. Looked up here, as the page may let go of one right after this. */
    private static PictureStore.Picture[] pictures(ReadableArray names) {
        PictureStore.Picture[] pictures = new PictureStore.Picture[names.size()];
        for (int index = 0; index < pictures.length; index++) {
            pictures[index] = PictureStore.ALL.get(names.getString(index), 1);
        }
        return pictures;
    }
}
