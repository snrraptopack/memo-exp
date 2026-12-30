package dev.auwla.host;

import android.app.Application;

import com.facebook.drawee.backends.pipeline.Fresco;
import com.facebook.imagepipeline.core.ImagePipelineConfig;
import com.facebook.imagepipeline.memory.PoolConfig;
import com.facebook.imagepipeline.memory.PoolFactory;
import com.lynx.service.image.LynxImageService;
import com.lynx.service.log.LynxLogService;
import com.lynx.tasm.LynxEnv;
import com.lynx.tasm.behavior.shadow.text.TypefaceCache;
import com.lynx.tasm.service.LynxServiceCenter;

/**
 * The app as a whole: it starts Lynx once, before the screen (`MainActivity`) shows the page. Android also starts the app with no
 * screen, to take a message from its server (`PushReceiver`) or for a plugin's alarm. That needs none of Lynx, which takes most of
 * the time an app needs to start.
 *
 * Lynx's engine does no loading of its own: pictures, requests and its log are services the app
 * registers. This app registers the two an Auwla app uses, and makes the page's requests itself
 * (`PageNetwork`).
 */
public final class AuwlaApplication extends Application {

    private boolean hasLynx = false;

    /** Called as a screen is made, before anything of it. */
    void startLynx() {
        if (hasLynx) {
            return;
        }
        hasLynx = true;
        registerServices();

        // Lynx itself. Each LynxView brings its own bundle loader and elements (`MainActivity`),
        // so none are given here.
        LynxEnv.inst().init(this, null, null, null);
        TypefaceCache.addLazyProvider(new AppFonts(getAssets()));
    }

    /** The services Lynx asks for: pictures, and its log. */
    private void registerServices() {
        // Pictures (`<img>`) are loaded with Fresco, which must start first.
        // It shows a picture with 2048 pixels on its longer side at most. An `<img>` as large as its picture has Lynx ask for
        // all of them, and a photo of 50 megapixels then takes 200 MB, more than Android draws: the app would close. The
        // file itself stays as it is.
        PoolFactory pools = new PoolFactory(PoolConfig.newBuilder().build());
        ImagePipelineConfig pictures = ImagePipelineConfig.newBuilder(getApplicationContext())
                .setPoolFactory(pools)
                .setDownsampleEnabled(true)
                .build();
        Fresco.initialize(getApplicationContext(), pictures);
        LynxServiceCenter.inst().registerService(LynxImageService.getInstance());

        // Where the page's `console` and Lynx's own messages go: `adb logcat`.
        LynxServiceCenter.inst().registerService(LynxLogService.INSTANCE);
    }
}
