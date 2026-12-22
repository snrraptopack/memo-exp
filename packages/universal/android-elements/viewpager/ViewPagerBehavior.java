package dev.auwla.host;

import com.lynx.tasm.behavior.Behavior;
import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.ui.LynxUI;
import com.lynx.xelement.viewpager.viewpager.LynxUIViewPager;

/** Lynx's `<viewpager>`: pages to swipe between, which `<ScrollView pages>` is (`lynx/pages.ts`). */
final class ViewPagerBehavior extends Behavior {

    ViewPagerBehavior() {
        super("viewpager");
    }

    @Override
    public LynxUI createUI(LynxContext context) {
        return new LynxUIViewPager(context);
    }
}
