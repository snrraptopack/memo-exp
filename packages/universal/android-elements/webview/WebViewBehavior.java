package dev.auwla.host;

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
        return new LynxUIWebView<LynxWebViewContainer>(context);
    }
}
