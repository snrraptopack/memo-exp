package dev.auwla.host;

import com.lynx.tasm.behavior.Behavior;
import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.shadow.ShadowNode;
import com.lynx.tasm.behavior.ui.LynxUI;
import com.lynx.xelement.refresh.LynxUIRefresh;
import com.lynx.xelement.refresh.LynxUIRefreshShadowNode;

/** Lynx's `<refresh>`, which goes around an element that scrolls and has `onRefresh` (`elements/refresh/refresh.ts`). */
final class RefreshBehavior extends Behavior {

    RefreshBehavior() {
        super("refresh");
    }

    @Override
    public LynxUI createUI(LynxContext context) {
        return new LynxUIRefresh(context);
    }

    /** Its part in the layout. */
    @Override
    public ShadowNode createShadowNode() {
        return new LynxUIRefreshShadowNode();
    }
}
