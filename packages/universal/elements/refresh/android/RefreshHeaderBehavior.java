package dev.auwla.host;

import com.lynx.tasm.behavior.Behavior;
import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.ui.LynxUI;
import com.lynx.xelement.refresh.LynxUIRefreshHeader;

/** Lynx's `<refresh-header>`: what pulling a `<refresh>` down uncovers (`elements/refresh/refresh.ts`). */
final class RefreshHeaderBehavior extends Behavior {

    RefreshHeaderBehavior() {
        super("refresh-header");
    }

    @Override
    public LynxUI createUI(LynxContext context) {
        return new LynxUIRefreshHeader(context);
    }
}
