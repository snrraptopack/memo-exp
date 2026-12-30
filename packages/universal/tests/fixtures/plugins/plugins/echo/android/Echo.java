package plugins.echo;

import android.os.Handler;
import android.os.Looper;

import dev.auwla.plugin.Answer;
import dev.auwla.plugin.FromPage;
import dev.auwla.plugin.Plugin;

import java.util.Map;

public final class Echo extends Plugin {

    private final Handler clock = new Handler(Looper.getMainLooper());
    private int count = 0;

    @FromPage
    public String say(String text, Map<String, Object> more) {
        return text + " " + more;
    }

    @FromPage
    public int add(int a, int b) {
        return a + b;
    }

    @FromPage
    public void later(Answer answer) {
        clock.postDelayed(() -> answer.ok("later"), 20);
    }

    @FromPage
    public void fail() {
        throw new IllegalStateException("it fails");
    }

    public void hidden() {}

    @Override
    public void onListening(String event) {
        clock.postDelayed(this::tick, 50);
    }

    @Override
    public void onStoppedListening(String event) {
        clock.removeCallbacksAndMessages(null);
    }

    @Override
    public void onDestroy() {
        clock.removeCallbacksAndMessages(null);
    }

    private void tick() {
        emit("tick", ++count);
        clock.postDelayed(this::tick, 50);
    }
}
