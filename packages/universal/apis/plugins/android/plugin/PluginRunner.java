package dev.auwla.plugin;

import android.content.Intent;
import android.content.pm.PackageManager;
import android.util.Log;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Runs one plugin, on a thread of its own. The app's part of a plugin (`dev.auwla.host.PluginsApi`), and none of a plugin's. */
public final class PluginRunner {

    private static final String TAG = "Auwla";

    /** The app waits for `isHere()` as it starts. A slower one is named in the log. */
    private static final long LONGEST_START_MS = 5;

    /** How Android names one in its errors. */
    private static final Pattern PERMISSION = Pattern.compile("\\bandroid\\.permission\\.([A-Z0-9_]+)");

    interface Work {
        void run() throws Exception;
    }

    final PluginHost host;
    private final String name;
    private final Plugin plugin;
    private final ExecutorService thread;
    private final Map<String, Method> methods = new HashMap<>();
    /** The call whose method runs now, for one that answers later. Empty on every thread but the plugin's own. */
    private final ThreadLocal<Answer> answering = new ThreadLocal<>();
    private boolean paused = false;

    public PluginRunner(String name, Plugin plugin, PluginHost host) {
        this.name = name;
        this.plugin = plugin;
        this.host = host;
        this.thread = Executors.newSingleThreadExecutor((run) -> new Thread(run, "plugin-" + name));
        for (Method method : plugin.getClass().getMethods()) {
            if (method.isAnnotationPresent(FromPage.class) && !Modifier.isStatic(method.getModifiers())) {
                methods.put(method.getName(), method);
            }
        }
        plugin.runsIn(this);
    }

    /** Whether this device can do it. Asked once, as the app starts. */
    public boolean isHere() {
        long start = System.nanoTime();
        try {
            return plugin.isHere();
        } catch (Exception error) {
            Log.w(TAG, "The plugin " + name + " is taken as not here: its isHere() failed.", error);
            return false;
        } finally {
            long took = (System.nanoTime() - start) / 1_000_000;
            if (took > LONGEST_START_MS) {
                Log.w(TAG, "The app waited " + took + " ms for isHere() of the plugin " + name + " as it started. What takes longer than "
                        + LONGEST_START_MS + " ms belongs in a method.");
            }
        }
    }

    /** Run `method` with what the page gave, and answer with what it returns, unless it answers itself. */
    public void call(String called, List<?> given, Answer to) {
        Answer answer = onlyOnce(to);
        Method method = methods.get(called);
        if (method == null) {
            answer.fail("NotSupportedError", "the plugin " + name + " has no method " + called + " for the page. Mark it @FromPage, and make it public.");
            return;
        }

        run(() -> {
            Class<?>[] types = method.getParameterTypes();
            boolean answersItself = types.length > 0 && types[types.length - 1] == Answer.class;
            int taken = types.length - (answersItself ? 1 : 0);
            Object[] arguments = new Object[types.length];
            try {
                if (given.size() > taken) {
                    throw new IllegalArgumentException("it takes " + taken + " values, and was given " + given.size());
                }
                for (int index = 0; index < taken; index++) {
                    Object value = index < given.size() ? given.get(index) : null;
                    arguments[index] = PlainData.as(value, types[index], "value " + (index + 1));
                }
            } catch (IllegalArgumentException error) {
                answer.fail("TypeError", name + "." + called + ": " + error.getMessage() + ".");
                return;
            }
            if (answersItself) {
                arguments[taken] = answer;
                answering.set(answer);
            }

            try {
                Object result = method.invoke(plugin, arguments);
                if (!answersItself) {
                    answer.ok(result);
                }
            } catch (InvocationTargetException failed) {
                failed(answer, failed.getCause());
            } finally {
                answering.remove();
            }
        }, (error) -> failed(answer, error));
    }

    private void failed(Answer answer, Throwable error) {
        Log.w(TAG, "A call of the plugin " + name + " failed", error);
        answer.fail(error instanceof SecurityException ? "NotAllowedError" : "OperationError", messageOf(error) + lacking(error));
    }

    /**
     * Go on with what a method began, once the person or another app has answered. An error in it ends the method's call, which
     * the page would wait for without end.
     */
    private void goOn(Answer of, Work then) {
        run(() -> {
            answering.set(of);
            try {
                then.run();
            } finally {
                answering.remove();
            }
        }, (error) -> {
            if (of == null) {
                Log.e(TAG, "The plugin " + name + " failed", error);
            } else {
                failed(of, error);
            }
        });
    }

    public void listen(String event) {
        later(() -> plugin.onListening(event));
    }

    public void unlisten(String event) {
        later(() -> plugin.onStoppedListening(event));
    }

    public void pause() {
        paused = true;
        later(plugin::onPause);
    }

    /** Android says so as the app opens too, when nothing was left. */
    public void resume() {
        if (paused) {
            paused = false;
            later(plugin::onResume);
        }
    }

    public void close() {
        later(plugin::onDestroy);
        thread.shutdown();
    }

    void emit(String event, Object value) {
        host.emit(name, event, PlainData.toPage(value, name + ": what it tells of " + event));
    }

    void ask(String[] permissions, Runnable then) {
        Answer of = answering.get();
        for (String permission : permissions) {
            if (!isDeclared(permission)) {
                String known = permission.replaceFirst("^android\\.permission\\.", "");
                throw new IllegalStateException("the app does not have the permission " + known + ", so Android asks nobody for it. " + fixFor(known));
            }
        }
        if (Arrays.stream(permissions).allMatch(host::allows)) {
            goOn(of, then::run);
            return;
        }
        host.activity().runOnUiThread(() -> host.ask(name, permissions, () -> goOn(of, then::run)));
    }

    void startActivity(Intent intent, Plugin.Result then) {
        Answer of = answering.get();
        host.activity().runOnUiThread(() -> host.startActivity(intent, (done, data) -> goOn(of, () -> then.give(done, data))));
    }

    void later(Work work) {
        run(work, (error) -> Log.e(TAG, "The plugin " + name + " failed", error));
    }

    private interface Failure {
        void tell(Throwable error);
    }

    /** On the plugin's thread. A mistake in a plugin ends the call, and not the app. */
    private void run(Work work, Failure failure) {
        if (thread.isShutdown()) {
            return;
        }
        thread.execute(() -> {
            try {
                work.run();
            } catch (Exception | LinkageError error) {
                failure.tell(error);
            }
        });
    }

    private static String fixFor(String permission) {
        return "Fix: add this to native.config.ts: android: { permissions: ['" + permission + "'] }";
    }

    /** What to do about `error` when Android refused because the app lacks a permission, which the plugin's code never named. */
    private String lacking(Throwable error) {
        Matcher named = error instanceof SecurityException && error.getMessage() != null ? PERMISSION.matcher(error.getMessage()) : null;
        return named != null && named.find() && !isDeclared(named.group()) ? "\n" + fixFor(named.group(1)) : "";
    }

    /** Whether the app's manifest has `permission`. Asked for one it lacks, Android says no without a question. */
    private boolean isDeclared(String permission) {
        try {
            String[] declared = host.activity().getPackageManager()
                    .getPackageInfo(host.activity().getPackageName(), PackageManager.GET_PERMISSIONS).requestedPermissions;
            return declared != null && Arrays.asList(declared).contains(permission);
        } catch (PackageManager.NameNotFoundException error) {
            throw new IllegalStateException(error);
        }
    }

    private static String messageOf(Throwable error) {
        return error.getMessage() == null ? error.getClass().getSimpleName() : error.getMessage();
    }

    /** `to`, which hears only the first answer, and of an answer that cannot cross. */
    private Answer onlyOnce(Answer to) {
        AtomicBoolean answered = new AtomicBoolean();
        return new Answer() {
            @Override
            public void ok(Object value) {
                Object plain;
                try {
                    plain = PlainData.toPage(value, "what it gives");
                } catch (IllegalArgumentException error) {
                    fail("DataCloneError", name + ": " + error.getMessage() + ".");
                    return;
                }
                if (answered.compareAndSet(false, true)) {
                    to.ok(plain);
                }
            }

            @Override
            public void fail(String error, String message) {
                if (answered.compareAndSet(false, true)) {
                    to.fail(error, message);
                }
            }
        };
    }
}
