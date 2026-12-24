package dev.auwla.host;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;

import com.lynx.react.bridge.ReadableMap;

/** Copying and pasting text: the page's `navigator.clipboard` (`apis/clipboard/page.ts`). */
final class ClipboardApi implements NativeApi {

    private final Activity activity;

    ClipboardApi(AppScreen screen) {
        this.activity = screen.activity();
    }

    @Override
    public void call(String method, ReadableMap call, Answer answer) {
        ClipboardManager clipboard = activity.getSystemService(ClipboardManager.class);
        if (method.equals("write")) {
            clipboard.setPrimaryClip(ClipData.newPlainText("", call.getString("value")));
            answer.give(null);
        } else {
            answer.give(textIn(clipboard.getPrimaryClip()));
        }
    }

    /** What the clipboard holds as text, or an empty text when it is empty. */
    private String textIn(ClipData clip) {
        if (clip == null || clip.getItemCount() == 0) {
            return "";
        }
        CharSequence text = clip.getItemAt(0).coerceToText(activity);
        return text == null ? "" : text.toString();
    }
}
