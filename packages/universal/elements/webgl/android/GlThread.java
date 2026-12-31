package dev.auwla.host;

import android.os.Handler;
import android.os.HandlerThread;
import android.util.Log;

import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;

/**
 * The thread that draws for all WebGL contexts, in the order that the page asked for it. The page goes on meanwhile.
 *
 * It is at most one frame behind. When the next one comes before the last is drawn, the page waits, as a browser would not
 * ask it for the next one yet.
 */
final class GlThread {

    /** Longer than any program takes to be made ready. */
    private static final long LONGEST_WAIT = 20;

    private static Handler handler;

    /** The contexts, by the names of their canvases. Only that thread uses this. */
    private static final Map<String, GlContext> CONTEXTS = new HashMap<>();

    /** Taken while a frame is on its way. */
    private static final Semaphore FRAME = new Semaphore(1);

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
        if (work.isFrame) {
            waitFor(() -> FRAME.tryAcquire(LONGEST_WAIT, TimeUnit.SECONDS));
        }
        run(() -> {
            try {
                doIt(canvas, work, null);
            } catch (RuntimeException error) {
                Log.e("Auwla", "WebGL could not draw.", error);
            } finally {
                if (work.isFrame) {
                    FRAME.release();
                }
            }
        });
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
        context.enter();
        if (work.commands != null && work.commands.length > 0) {
            GlCommands.run(context, work);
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
