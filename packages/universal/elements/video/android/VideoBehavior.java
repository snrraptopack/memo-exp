package dev.auwla.host;

import com.lynx.tasm.behavior.Behavior;
import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.ui.LynxUI;
import com.lynx.xelement.video.LynxUIVideo;

/** Lynx's `<video>`, which an app's `<video>` is (`elements/video/playback.ts`). It plays with Android's ExoPlayer. */
final class VideoBehavior extends Behavior {

    VideoBehavior() {
        super("video");
    }

    @Override
    public LynxUI createUI(LynxContext context) {
        return new LynxUIVideo(context);
    }
}
