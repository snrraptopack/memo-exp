package dev.auwla.host;

import android.content.res.AssetManager;
import android.graphics.Typeface;
import android.util.Log;

import com.lynx.tasm.behavior.shadow.text.TypefaceCache;

import java.io.IOException;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * The fonts a page can name: the web fonts the app links to, which its build put in the app's assets
 * (`fonts/<family>.ttf`, `src/build/google-fonts.ts`), and the phone's own.
 *
 * Lynx asks for each name in a `font-family` in turn, until it is given a font, and keeps what it gets. It knows none by
 * itself, not even `serif`, and shows its one font where nobody does. A font in the page's own CSS would work too, but
 * Lynx knows such a one by the whole of its text, and compares that for each piece of text it draws, which had the app
 * stand still.
 */
final class AppFonts implements TypefaceCache.LazyProvider {

    private static final String FOLDER = "fonts";
    private static final String ENDING = ".ttf";

    /** The names of CSS and of Apple's and Windows' fonts that are the phone's usual font here, as in Chrome. */
    private static final Set<String> USUAL = new HashSet<>(Arrays.asList(
            "sans-serif", "system-ui", "ui-sans-serif", "roboto", "arial", "helvetica", "tahoma", "verdana"));

    private final AssetManager assets;

    /** The families the app brings. */
    private final Set<String> families = new HashSet<>();

    /** Each font by its name, once it was asked for. A name that is no font here has a null. */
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

    /** The font of `family` in `style`, bold or italic, or null for one that is neither the app's nor the phone's. */
    @Override
    public synchronized Typeface getTypeface(String family, int style) {
        if (!fonts.containsKey(family)) {
            fonts.put(family, families.contains(family)
                    ? Typeface.createFromAsset(assets, FOLDER + "/" + family + ENDING)
                    : phoneFont(family.toLowerCase(Locale.ROOT)));
        }
        Typeface font = fonts.get(family);
        return font == null || style == Typeface.NORMAL ? font : Typeface.create(font, style);
    }

    /**
     * The phone's font of this name. Android knows the usual names of the web and what comes closest to each: `georgia` is
     * its serif font.
     */
    private static Typeface phoneFont(String family) {
        if (USUAL.contains(family)) {
            return Typeface.DEFAULT;
        }
        switch (family) {
            case "ui-serif":
                return Typeface.SERIF;
            case "ui-monospace":
                return Typeface.MONOSPACE;
            default:
                // For a name it does not know, Android gives its usual font.
                Typeface font = Typeface.create(family, Typeface.NORMAL);
                return font.equals(Typeface.DEFAULT) ? null : font;
        }
    }
}
