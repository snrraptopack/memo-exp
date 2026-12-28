package dev.auwla.host;

import android.graphics.Typeface;

import com.lynx.react.bridge.JavaOnlyArray;
import com.lynx.react.bridge.ReadableArray;
import com.lynx.tasm.behavior.Behavior;
import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.shadow.ShadowNode;
import com.lynx.tasm.behavior.shadow.text.InlineTextShadowNode;
import com.lynx.tasm.behavior.shadow.text.InlineTextShadowNode$$PropsSetter;
import com.lynx.tasm.behavior.shadow.text.TextAttributes;
import com.lynx.tasm.behavior.shadow.text.TextShadowNode;
import com.lynx.tasm.behavior.shadow.text.TextShadowNode$$PropsSetter;
import com.lynx.tasm.behavior.ui.LynxFlattenUI;
import com.lynx.tasm.behavior.ui.LynxUI;
import com.lynx.tasm.behavior.ui.text.FlattenUIText;
import com.lynx.tasm.behavior.ui.text.UIText;
import com.lynx.tasm.behavior.ui.text.UIText$$MethodInvoker;
import com.lynx.tasm.behavior.ui.text.UIText$$PropsSetter;

import java.util.Arrays;
import java.util.List;

/**
 * Lynx's `<text>` and the texts inside one, whose italic letters stay so beside upright ones of the same font.
 *
 * Where a style has `font-variation-settings`, as every text of an app with web fonts does (`weightByAxis`,
 * `src/css/css-companions.ts`), Lynx keeps each font that it has made ready, and finds it again by these settings, the
 * family and the size (`FontSettingsKey`). Whether it was an italic one is not among them, so a text got whichever of the
 * two was shown first. So an italic text has settings of its own here: with one more axis, which no font has and so
 * changes nothing.
 */
final class TextBehaviors {

    /** The name of that axis. Those in capitals are for one font alone, so it is never one that others have (`ital`). */
    private static final String ITALIC = "AWIT";

    static List<Behavior> all() {
        // As Lynx registers its own: `<text>` is drawn by the view it is in where that will do, and both are made on any thread.
        return Arrays.asList(new Behavior("text", true, true) {
            @Override
            public LynxUI createUIWithParams(LynxContext context, Object params) {
                return new MaskedText(context, params);
            }

            @Override
            public LynxFlattenUI createFlattenUIWithParams(LynxContext context, Object params) {
                return new FlattenUIText(context, params);
            }

            @Override
            public ShadowNode createShadowNode() {
                return new Text();
            }
        }, new Behavior("inline-text", false, true) {
            @Override
            public ShadowNode createShadowNode() {
                return new InlineText();
            }
        });
    }

    /**
     * What a style says of the axes, a name and then its value for each, with one more for italic letters. Where it says
     * none, Lynx keeps no font, and needs none.
     */
    private static ReadableArray withStyle(ReadableArray axes, TextAttributes attributes) {
        if (axes == null || axes.size() == 0 || attributes.getFontStyle() == Typeface.NORMAL) {
            return axes;
        }
        JavaOnlyArray all = new JavaOnlyArray();
        for (int index = 0; index + 1 < axes.size(); index += 2) {
            all.pushString(axes.getString(index));
            all.pushDouble(axes.getDouble(index + 1));
        }
        all.pushString(ITALIC);
        all.pushDouble(1);
        return all;
    }

    static final class MaskedText extends UIText {

        MaskedText(LynxContext context, Object params) {
            super(context, params);
            setLynxMask(Mask.over(this, mDrawableCallback));
        }

        // Found by the name of the class, as those below: `PropsSetter` for its styles, `MethodInvoker` for its methods.

        public static final class $PropsSetter extends UIText$$PropsSetter {
        }

        public static final class $MethodInvoker extends UIText$$MethodInvoker {
        }
    }

    private static final class Text extends TextShadowNode {

        private ReadableArray axes;

        @Override
        public void setFontStyle(int style) {
            super.setFontStyle(style);
            if (axes != null) {
                super.setFontVariationSettings(withStyle(axes, getTextAttributes()));
            }
        }

        @Override
        public void setFontVariationSettings(ReadableArray axes) {
            this.axes = axes;
            super.setFontVariationSettings(withStyle(axes, getTextAttributes()));
        }
    }

    private static final class InlineText extends InlineTextShadowNode {

        private ReadableArray axes;

        @Override
        public void setFontStyle(int style) {
            super.setFontStyle(style);
            if (axes != null) {
                super.setFontVariationSettings(withStyle(axes, getTextAttributes()));
            }
        }

        @Override
        public void setFontVariationSettings(ReadableArray axes) {
            this.axes = axes;
            super.setFontVariationSettings(withStyle(axes, getTextAttributes()));
        }
    }

    // How a style reaches them. Lynx looks for a class of this name, and sets each property by reflection where there is none.

    public static final class Text$$PropsSetter extends TextShadowNode$$PropsSetter {
    }

    public static final class InlineText$$PropsSetter extends InlineTextShadowNode$$PropsSetter {
    }
}
