package dev.auwla.host;

import android.os.Handler;
import android.os.HandlerThread;
import android.util.Log;

import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;

/**
 * The thread that draws for all WebGL contexts, in the order that the page asked for it. The page goes on meanwhile.
 *
 * A page whose canvas has a frame waiting asks for no other until the one before that is drawn (`isBehind`), as in a browser.
 * It does so by not running `requestAnimationFrame` (`lynx/web-platform/frames.ts`), so that it has time for the person. One
 * that draws at other times, as from a timer, is stopped here once too many wait: they would fill the phone's memory.
 */
final class GlThread {

    /** Longer than any program takes to be made ready. */
    private static final long LONGEST_WAIT = 20;

    private static Handler handler;

    /** The contexts, by the names of their canvases. Only that thread uses this. */
    private static final Map<String, GlContext> CONTEXTS = new HashMap<>();

    /** How many frames of a canvas there can be, with the one being drawn. */
    private static final int MOST_FRAMES = 3;

    /** For each canvas, how many more frames it can have. */
    private static final Map<String, Semaphore> ROOM = new ConcurrentHashMap<>();

    private GlThread() {}

    private static synchronized void run(Runnable work) {
        if (handler == null) {
            HandlerThread thread = new HandlerThread("auwla-webgl");
            thread.start();
            handler = new Handler(thread.getLooper());
        }
        handler.post(work);
    }

    static void tell(String canvas, GlWork work) {
        Semaphore room = work.isFrame ? ROOM.computeIfAbsent(canvas, name -> new Semaphore(MOST_FRAMES)) : null;
        if (room != null) {
            waitFor(() -> room.tryAcquire(LONGEST_WAIT, TimeUnit.SECONDS));
        }
        run(() -> {
            try {
                doIt(canvas, work, null);
            } catch (RuntimeException error) {
                Log.e("Auwla", "WebGL could not draw.", error);
            } finally {
                if (room != null) {
                    room.release();
                }
            }
        });
    }

    /** Whether a frame of this canvas waits for the one before it. */
    static boolean isBehind(String canvas) {
        Semaphore room = ROOM.get(canvas);
        return room != null && MOST_FRAMES - room.availablePermits() > 1;
    }

    /** What it says to the question in `work`: a `String` with JSON, a `byte[]`, or null. `picture` is what the canvas shows. */
    static Object ask(String canvas, GlWork work, CanvasPicture picture) {
        CountDownLatch done = new CountDownLatch(1);
        Object[] said = new Object[1];
        run(() -> {
            try {
                said[0] = doIt(canvas, work, picture);
            } catch (RuntimeException error) {
                Log.e("Auwla", "WebGL could not answer: " + work.ask, error);
            } finally {
                done.countDown();
            }
        });
        waitFor(() -> done.await(LONGEST_WAIT, TimeUnit.SECONDS));
        return said[0];
    }

    /** The page with these is gone. */
    static void lose(Set<String> canvases) {
        if (!canvases.isEmpty()) {
            run(() -> canvases.forEach(GlThread::loseOne));
        }
    }

    private static void loseOne(String canvas) {
        ROOM.remove(canvas);
        GlContext context = CONTEXTS.remove(canvas);
        if (context != null) {
            context.lose();
        }
    }

    private static Object doIt(String canvas, GlWork work, CanvasPicture picture) {
        if (work.ask.equals("begin")) {
            loseOne(canvas);
            GlContext context = new GlContext(picture, work.numbers);
            String problem = context.problem();
            if (problem != null) {
                context.lose();
                return GlAnswers.problem(problem);
            }
            CONTEXTS.put(canvas, context);
            return GlAnswers.beginning();
        }
        if (work.ask.equals("lose")) {
            loseOne(canvas);
            return null;
        }

        GlContext context = CONTEXTS.get(canvas);
        if (context == null) {
            return null;
        }
        boolean hasCommands = work.commands != null && work.commands.length > 0;
        if (work.ask.equals("rest") && context.isResting() && !hasCommands) {
            return null;
        }
        context.enter();
        if (hasCommands) {
            GlCommands.run(context, work);
        }
        if (work.ask.equals("rest")) {
            context.rest();
            return null;
        }
        if (work.isFrame) {
            context.show();
        }
        return work.ask.isEmpty() ? null : GlAnswers.answer(context, work);
    }

    private interface Waiting {
        boolean forIt() throws InterruptedException;
    }

    private static void waitFor(Waiting waiting) {
        try {
            if (!waiting.forIt()) {
                Log.e("Auwla", "WebGL did not answer in " + LONGEST_WAIT + " seconds.");
            }
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
        }
    }
}
