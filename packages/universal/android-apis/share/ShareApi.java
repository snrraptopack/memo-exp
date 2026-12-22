package dev.auwla.host;

import android.app.Activity;
import android.content.Intent;

import com.lynx.react.bridge.ReadableMap;

/**
 * Handing text or a link to another app: the page's `navigator.share` (`lynx/apis/share.ts`). The
 * phone shows the apps that take text, and the person picks one.
 */
final class ShareApi implements NativeApi {

    private final Activity activity;

    ShareApi(AppScreen screen) {
        this.activity = screen.activity();
    }

    @Override
    public void call(String method, ReadableMap call, Answer answer) {
        ReadableMap data = call.getMap("value");
        String title = data.getString("title");
        String text = data.getString("text");
        String url = data.getString("url");

        // Android's share has one text, so a link follows the words, on a line of its own.
        String words = text.isEmpty() || url.isEmpty() ? text + url : text + "\n" + url;

        Intent share = new Intent(Intent.ACTION_SEND).setType("text/plain");
        share.putExtra(Intent.EXTRA_TEXT, words.isEmpty() ? title : words);
        if (!title.isEmpty()) {
            // The subject, when the person picks their mail; the heading of the choice itself.
            share.putExtra(Intent.EXTRA_SUBJECT, title);
            share.putExtra(Intent.EXTRA_TITLE, title);
        }
        activity.startActivity(Intent.createChooser(share, null));
        answer.give(null);
    }
}
