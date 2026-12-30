package dev.auwla.host;

import com.lynx.tasm.behavior.Behavior;
import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.LynxProp;
import com.lynx.tasm.behavior.shadow.LayoutNode;
import com.lynx.tasm.behavior.shadow.MeasureMode;
import com.lynx.tasm.behavior.shadow.MeasureOutput;
import com.lynx.tasm.behavior.shadow.ShadowNode;
import com.lynx.tasm.behavior.ui.LynxFlattenUI;
import com.lynx.tasm.behavior.ui.LynxUI;
import com.lynx.tasm.behavior.ui.image.FlattenUIImage;
import com.lynx.tasm.behavior.ui.image.UIImage;
import com.lynx.tasm.behavior.ui.image.UIImage$$MethodInvoker;
import com.lynx.tasm.behavior.ui.image.UIImage$$PropsSetter;
import com.lynx.tasm.group.BitmapSize;
import com.lynx.tasm.group.ILynxViewRuntimeCacheManager;
import com.lynx.tasm.image.AutoSizeImage;

/**
 * Lynx's `<image>`, which has its room before the picture has loaded, where its size is known (`PictureSizes`).
 *
 * Lynx means to do so itself, but its part in the layout hears of `auto-size` only from the picture that has loaded. Until
 * then it does not look at the size, and then it finds that nothing is new and leaves the picture without a height.
 */
final class PictureBehavior extends Behavior {

    PictureBehavior() {
        // As Lynx registers its own: drawn by the view it is in where that will do, and made on any thread.
        super("image", true, true);
    }

    @Override
    public LynxUI createUIWithParams(LynxContext context, Object params) {
        return new MaskedPicture(context, params);
    }

    @Override
    public LynxFlattenUI createFlattenUIWithParams(LynxContext context, Object params) {
        return new FlattenUIImage(context, params);
    }

    @Override
    public ShadowNode createShadowNode() {
        return new KnownSize();
    }

    static final class MaskedPicture extends UIImage {

        MaskedPicture(LynxContext context, Object params) {
            super(context, params);
            // To Lynx a picture is a view too.
            setLynxMask(Mask.inView(this, mDrawableCallback));
        }

        // Found by the name of the class: `PropsSetter` for its styles, `MethodInvoker` for its methods.

        public static final class $PropsSetter extends UIImage$$PropsSetter {
        }

        public static final class $MethodInvoker extends UIImage$$MethodInvoker {
        }
    }

    private static final class KnownSize extends AutoSizeImage {

        /** As large as Lynx lets anything be. */
        private static final float NO_LIMIT = 65535;

        private String address;
        private boolean isAutoSize = false;

        @LynxProp(name = "src")
        @Override
        public void setSrc(String address) {
            super.setSrc(address);
            this.address = address;
        }

        @LynxProp(name = "auto-size")
        public void setAutoSize(boolean isAutoSize) {
            this.isAutoSize = isAutoSize;
        }

        @Override
        public long measure(LayoutNode node, float width, MeasureMode widthMode, float height, MeasureMode heightMode) {
            // First Lynx's own. It keeps what it saw, and lays out again when the picture turns out to have another size.
            long measured = super.measure(node, width, widthMode, height, heightMode);
            boolean isGiven = widthMode == MeasureMode.EXACTLY && heightMode == MeasureMode.EXACTLY;
            boolean hasNoRoom = (width == 0 && widthMode != MeasureMode.UNDEFINED) || (height == 0 && heightMode != MeasureMode.UNDEFINED);
            BitmapSize size = isAutoSize && !isGiven && !hasNoRoom ? known() : null;
            return size == null ? measured : fit(size, width, widthMode, height, heightMode);
        }

        private BitmapSize known() {
            ILynxViewRuntimeCacheManager sizes = getContext() == null ? null : getContext().getRuntimeCacheManager();
            return sizes == null ? null : sizes.getBitmapSizeCache(address);
        }

        /** The picture in the room there is, as Lynx fits one that has loaded. */
        private static long fit(BitmapSize size, float width, MeasureMode widthMode, float height, MeasureMode heightMode) {
            float tallness = (float) size.getHeight() / size.getWidth();
            float mostWidth = widthMode == MeasureMode.UNDEFINED ? NO_LIMIT : width;
            float mostHeight = heightMode == MeasureMode.UNDEFINED ? NO_LIMIT : height;

            if (widthMode == MeasureMode.EXACTLY) {
                float wanted = width * tallness;
                return MeasureOutput.make(width, heightMode == MeasureMode.UNDEFINED ? wanted : Math.min(wanted, height));
            }
            if (heightMode == MeasureMode.EXACTLY) {
                return MeasureOutput.make(Math.min(height / tallness, mostWidth), height);
            }
            if (size.getWidth() <= mostWidth && size.getHeight() <= mostHeight) {
                return MeasureOutput.make(size.getWidth(), size.getHeight());
            }
            boolean isLimitedByHeight = mostHeight / mostWidth < tallness;
            return isLimitedByHeight
                    ? MeasureOutput.make(mostHeight / tallness, mostHeight)
                    : MeasureOutput.make(mostWidth, mostWidth * tallness);
        }
    }
}
