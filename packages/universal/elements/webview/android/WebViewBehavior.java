package dev.auwla.host;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Path;
import android.view.View;
import android.webkit.WebSettings;
import android.webkit.WebView;

import com.lynx.tasm.behavior.Behavior;
import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.ui.LynxUI;
import com.lynx.tasm.behavior.ui.utils.BackgroundDrawable;
import com.lynx.tasm.behavior.ui.utils.LynxBackground;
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
                // The border may be another one, in a box of the same size.
                mView.placePage();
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
                if (mView.getChildAt(0) instanceof WebView) {
                    layOutAsWideAsItIs((WebView) mView.getChildAt(0));
                }
            }
        }

        /**
         * A page is as wide in here as the element, whatever it says in a `<meta name="viewport">`: that is for a page of
         * its own. Lynx has one that says nothing laid out 980 wide and made smaller until it fits, so words of 16 pixels
         * were 6 high. What the element is to show is only loaded after this.
         */
        private static void layOutAsWideAsItIs(WebView web) {
            web.getSettings().setUseWideViewPort(false);
            web.getSettings().setLoadWithOverviewMode(false);
        }

        @Override
        public void destroy() {
            destroyed = true;
            super.destroy();
        }

        @Override
        protected Container createWebViewContainer(Context context) {
            return new Container(context, this);
        }
    }

    /**
     * What holds the web page, within the element's border, its padding and its round corners. Lynx's own has the page
     * fill the box to its corners, over all of that.
     *
     * It shows the page on the screen only: a view that blurs what is behind it (`RestingBlurView`) draws that into a
     * picture first, which takes a web page far too long.
     */
    private static final class Container extends LynxWebViewContainer {

        private final LynxUI<?> element;

        Container(Context context, LynxUI<?> element) {
            super(context);
            this.element = element;
        }

        @Override
        protected void onLayout(boolean changed, int left, int top, int right, int bottom) {
            super.onLayout(changed, left, top, right, bottom);
            placePage();
        }

        void placePage() {
            View page = getChildAt(0);
            if (page == null || getWidth() == 0) {
                return;
            }
            int left = element.getBorderLeftWidth() + element.getPaddingLeft();
            int top = element.getBorderTopWidth() + element.getPaddingTop();
            int right = Math.max(left, getWidth() - element.getBorderRightWidth() - element.getPaddingRight());
            int bottom = Math.max(top, getHeight() - element.getBorderBottomWidth() - element.getPaddingBottom());
            if (page.getLeft() != left || page.getTop() != top || page.getRight() != right || page.getBottom() != bottom) {
                page.measure(MeasureSpec.makeMeasureSpec(right - left, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(bottom - top, MeasureSpec.EXACTLY));
                page.layout(left, top, right, bottom);
            }
        }

        @Override
        protected void dispatchDraw(Canvas canvas) {
            if (!canvas.isHardwareAccelerated()) {
                return;
            }
            LynxBackground look = element.getLynxBackground();
            BackgroundDrawable box = look == null ? null : look.getDrawable();
            // Null for a box whose corners are square.
            Path inside = box == null ? null : box.getInnerClipPathForBorderRadius();
            if (inside == null) {
                super.dispatchDraw(canvas);
                return;
            }
            int before = canvas.save();
            canvas.clipPath(inside);
            super.dispatchDraw(canvas);
            canvas.restoreToCount(before);
        }
    }
}
