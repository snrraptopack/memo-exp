package dev.auwla.host;

import android.app.Application;

import com.facebook.drawee.backends.pipeline.Fresco;
import com.facebook.imagepipeline.core.ImagePipelineConfig;
import com.facebook.imagepipeline.memory.PoolConfig;
import com.facebook.imagepipeline.memory.PoolFactory;
import com.lynx.service.http.LynxHttpService;
import com.lynx.service.image.LynxImageService;
import com.lynx.service.log.LynxLogService;
import com.lynx.tasm.LynxEnv;
import com.lynx.tasm.service.LynxServiceCenter;

/**
 * The app as a whole: it starts Lynx once, before the screen (`MainActivity`) shows the page.
 *
 * Lynx's engine does no loading of its own: pictures, requests and its log are services the app
 * registers. This app registers the three an Auwla app uses.
 */
public final class AuwlaApplication extends Application {

    @Override
    public void onCreate() {
        super.onCreate();
        registerServices();

        // Lynx itself. Each LynxView brings its own bundle loader and elements (`MainActivity`),
        // so none are given here.
        LynxEnv.inst().init(this, null, null, null);
    }

    /** The services Lynx asks for: pictures, `fetch` on the background thread, and its log. */
    private void registerServices() {
        // Pictures (`Image`) are loaded with Fresco, which must start first.
        PoolFactory pools = new PoolFactory(PoolConfig.newBuilder().build());
        ImagePipelineConfig pictures = ImagePipelineConfig.newBuilder(getApplicationContext())
                .setPoolFactory(pools)
                .build();
        Fresco.initialize(getApplicationContext(), pictures);
        LynxServiceCenter.inst().registerService(LynxImageService.getInstance());

        // The page's requests: its server's data (`lynx/network/background.ts`).
        LynxServiceCenter.inst().registerService(LynxHttpService.INSTANCE);

        // Where the page's `console` and Lynx's own messages go: `adb logcat`.
        LynxServiceCenter.inst().registerService(LynxLogService.INSTANCE);
    }
}
