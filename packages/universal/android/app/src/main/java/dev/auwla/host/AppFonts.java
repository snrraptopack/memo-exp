package dev.auwla.host;

import android.content.res.AssetManager;
import android.graphics.Typeface;
import android.util.Log;

import com.lynx.tasm.behavior.shadow.text.TypefaceCache;

import java.io.IOException;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/**
 * The web fonts the app links to, which its build put in the app's assets: `fonts/<family>.ttf` (`src/build/google-fonts.ts`).
 *
 * Lynx asks for a font by the name of its family, as `font-family` has it, and keeps what it gets. A font in the page's
 * own CSS would work too, but Lynx knows such a one by the whole of its text, and compares that for each piece of text
 * it draws, which had the app stand still.
 */
final class AppFonts implements TypefaceCache.LazyProvider {

    private static final String FOLDER = "fonts";
    private static final String ENDING = ".ttf";

    private final AssetManager assets;

    /** The families there are. Lynx asks for every name in a `font-family`, also for the phone's own. */
    private final Set<String> families = new HashSet<>();

    /** Each font as it is in its file, once it was asked for. */
    private final Map<String, Typeface> fonts = new HashMap<>();

    AppFonts(AssetManager assets) {
        this.assets = assets;
        try {
            for (String file : assets.list(FOLDER)) {
                if (file.endsWith(ENDING)) {
                    families.add(file.substring(0, file.length() - ENDING.length()));
                }
            }
        } catch (IOException error) {
            Log.w("Auwla", "The app's fonts cannot be read, so its texts are in the phone's own.", error);
        }
    }

    /** The font of `family` in `style`, bold or italic, or null for one the app does not have. */
    @Override
    public synchronized Typeface getTypeface(String family, int style) {
        if (!families.contains(family)) {
            return null;
        }
        Typeface font = fonts.get(family);
        if (font == null) {
            font = Typeface.createFromAsset(assets, FOLDER + "/" + family + ENDING);
            fonts.put(family, font);
        }
        return style == Typeface.NORMAL ? font : Typeface.create(font, style);
    }
}
