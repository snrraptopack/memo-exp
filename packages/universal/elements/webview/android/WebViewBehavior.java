package dev.auwla.host;

import android.content.Context;
import android.graphics.Canvas;
import android.webkit.WebSettings;

import com.lynx.tasm.behavior.Behavior;
import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.ui.LynxUI;
import com.lynx.xelement.webview.LynxUIWebView;
import com.lynx.xelement.webview.LynxWebViewContainer;

/** Lynx's `<webview>`, which an app's `<iframe>` is: a web page inside the app. */
final class WebViewBehavior extends Behavior {

    WebViewBehavior() {
        super("webview");
    }

    @Override
    public LynxUI createUI(LynxContext context) {
        return new WebPage(context);
    }

    /**
     * Lynx's element, which makes Android's web view a little later.
     *
     * The first web view of an app starts a whole browser engine, on the screen's own thread. Lynx's makes it
     * while it builds the page, so the app stayed blank until the engine was there, however far down the page
     * the web view was. Here the page shows first. The engine is read from disk on a thread of its own, and
     * the web view is made once that is done.
     */
    private static final class WebPage extends LynxUIWebView<Container> {

        /** Whether the web view may be made. */
        private boolean ready = false;
        /** Whether that is on its way. */
        private boolean preparing = false;
        private boolean destroyed = false;

        WebPage(LynxContext context) {
            super(context);
            setLynxMask(Mask.over(this, mDrawableCallback));
        }

        /** Lynx calls this after each change of the element. The first time, it makes the web view in here. */
        @Override
        public void onNodeReady() {
            if (ready) {
                super.onNodeReady();
            } else if (!preparing) {
                preparing = true;
                Container view = mView;
                // With the next frame, and then behind it: the page has been drawn by then.
                view.postOnAnimation(() -> view.post(() -> loadEngine(view)));
            }
        }

        private void loadEngine(Container view) {
            Context app = view.getContext().getApplicationContext();
            new Thread(() -> {
                try {
                    // Asks nothing we need: it is Android's one call that loads the engine on any thread.
                    WebSettings.getDefaultUserAgent(app);
                } finally {
                    view.post(this::showPage);
                }
            }, "auwla-web-engine").start();
        }

        /** Make the web view, with all that the element was given so far. */
        private void showPage() {
            if (!destroyed) {
                ready = true;
                super.onNodeReady();
            }
        }

        @Override
        public void destroy() {
            destroyed = true;
            super.destroy();
        }

        @Override
        protected Container createWebViewContainer(Context context) {
            return new Container(context);
        }
    }

    /**
     * What holds the web page. It shows it on the screen only: a view that blurs what is behind it
     * (`RestingBlurView`) draws that into a picture first, which takes a web page far too long.
     */
    private static final class Container extends LynxWebViewContainer {

        Container(Context context) {
            super(context);
        }

        @Override
        protected void dispatchDraw(Canvas canvas) {
            if (canvas.isHardwareAccelerated()) {
                super.dispatchDraw(canvas);
            }
        }
    }
}
