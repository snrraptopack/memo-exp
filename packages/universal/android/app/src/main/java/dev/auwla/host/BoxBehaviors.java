package dev.auwla.host;

import android.content.Context;

import com.lynx.tasm.behavior.Behavior;
import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.ui.LynxFlattenUI;
import com.lynx.tasm.behavior.ui.LynxUI;
import com.lynx.tasm.behavior.ui.scroll.UIScrollView;
import com.lynx.tasm.behavior.ui.scroll.UIScrollView$$MethodInvoker;
import com.lynx.tasm.behavior.ui.scroll.UIScrollView$$PropsSetter;
import com.lynx.tasm.behavior.ui.view.AndroidView;
import com.lynx.tasm.behavior.ui.view.UIView;
import com.lynx.tasm.behavior.ui.view.UIView$$MethodInvoker;
import com.lynx.tasm.behavior.ui.view.UIView$$PropsSetter;

import java.util.Arrays;
import java.util.List;

/** Lynx's `<view>` and `<scroll-view>`, with a mask as a browser has it (`Mask`), and a box that fades as one (`BoxView`). */
final class BoxBehaviors {

    static List<Behavior> all() {
        // As Lynx registers its own: a `<view>` is drawn by the one it is in where that will do, and both are made on any thread.
        return Arrays.asList(new Behavior("view", true, true) {
            @Override
            public LynxUI createUIWithParams(LynxContext context, Object params) {
                return new Box(context, params);
            }

            @Override
            public LynxFlattenUI createFlattenUIWithParams(LynxContext context, Object params) {
                return new LynxFlattenUI(context, params);
            }
        }, new Behavior("scroll-view", false, true) {
            @Override
            public LynxUI createUIWithParams(LynxContext context, Object params) {
                return new Scroller(context, params);
            }
        });
    }

    private BoxBehaviors() {}

    // Lynx looks for the two classes in each of these by the name of the class around them, and goes through all its
    // methods where there are none.

    static class Box extends UIView {

        Box(LynxContext context, Object params) {
            super(context, params);
            setLynxMask(Mask.inView(this, mDrawableCallback));
        }

        @Override
        protected AndroidView onCreateView(Context context) {
            return new BoxView(context, this);
        }

        public static class $PropsSetter extends UIView$$PropsSetter {
        }

        public static class $MethodInvoker extends UIView$$MethodInvoker {
        }
    }

    static final class Scroller extends UIScrollView {

        Scroller(LynxContext context, Object params) {
            super(context, params);
            setLynxMask(Mask.over(this, mDrawableCallback));
        }

        public static final class $PropsSetter extends UIScrollView$$PropsSetter {
        }

        public static final class $MethodInvoker extends UIScrollView$$MethodInvoker {
        }
    }
}
