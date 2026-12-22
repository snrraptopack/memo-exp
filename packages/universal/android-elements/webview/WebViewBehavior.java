package dev.auwla.host;

import android.content.Context;
import android.graphics.Canvas;

import com.lynx.tasm.behavior.Behavior;
import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.ui.LynxUI;
import com.lynx.xelement.webview.LynxUIWebView;
import com.lynx.xelement.webview.LynxWebViewContainer;

/** Lynx's `<webview>`, which `<WebView>` is: a web page inside the app. */
final class WebViewBehavior extends Behavior {

    WebViewBehavior() {
        super("webview");
    }

    @Override
    public LynxUI createUI(LynxContext context) {
        return new WebPage(context);
    }

    private static final class WebPage extends LynxUIWebView<Container> {

        WebPage(LynxContext context) {
            super(context);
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
