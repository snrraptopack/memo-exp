package dev.auwla.host;

import com.lynx.tasm.behavior.Behavior;
import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.ui.LynxUI;
import com.lynx.xelement.viewpager.childitem.LynxViewpagerItem;

/** Lynx's `<viewpager-item>`: what holds each page of a `<viewpager>` (`lynx/pages.ts`). */
final class ViewPagerItemBehavior extends Behavior {

    ViewPagerItemBehavior() {
        super("viewpager-item");
    }

    @Override
    public LynxUI createUI(LynxContext context) {
        return new LynxViewpagerItem(context);
    }
}
