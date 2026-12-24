package dev.auwla.host;

import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.ui.LynxUI;

/**
 * In a released app, nothing: it runs on phones, where Lynx's own `<svg>` draws. The class that draws on the
 * emulator is in `debug/`, and is no part of a release.
 */
final class EmulatorSvg {

    private EmulatorSvg() {}

    static boolean isNeeded() {
        return false;
    }

    static LynxUI create(LynxContext context) {
        throw new IllegalStateException("A released app draws with Lynx's own <svg>.");
    }
}
