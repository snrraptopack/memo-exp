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
 * The fonts a page can name: the app's web fonts, which its build put in the app's assets (`src/build/google-fonts.ts`), and
 * the phone's own. A family is in `fonts/<family>.ttf`, and may have files of its own for bold and italic letters beside it:
 * `<family>_bold.ttf`, `<family>_italic.ttf` and `<family>_bold_italic.ttf`.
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

    /** The files the app brings, without their ending: `Syne`, `Syne_bold`. */
    private final Set<String> files = new HashSet<>();

    /** Each font by its name, once it was asked for. A name that is no font here has a null. */
    private final Map<String, Typeface> fonts = new HashMap<>();

    AppFonts(AssetManager assets) {
        this.assets = assets;
        try {
            for (String file : assets.list(FOLDER)) {
                if (file.endsWith(ENDING)) {
                    files.add(file.substring(0, file.length() - ENDING.length()));
                }
            }
        } catch (IOException error) {
            Log.w("Auwla", "The app's fonts cannot be read, so its texts are in the phone's own.", error);
        }
    }

    /** The font of `family` in `style`, bold or italic, or null for one that is neither the app's nor the phone's. */
    @Override
    public synchronized Typeface getTypeface(String family, int style) {
        Typeface font = fontAt(files.contains(family) ? nearest(family, style) : family);
        // What the font does not have of the style, Android makes itself.
        return font == null || style == Typeface.NORMAL ? font : Typeface.create(font, style);
    }

    /** The file of the app's `family` that looks most like `style`. */
    private String nearest(String family, int style) {
        boolean isItalic = (style & Typeface.ITALIC) != 0;
        boolean isBold = (style & Typeface.BOLD) != 0;
        if (isBold && isItalic && files.contains(family + "_bold_italic")) {
            return family + "_bold_italic";
        }
        if (isItalic && files.contains(family + "_italic")) {
            return family + "_italic";
        }
        return isBold && files.contains(family + "_bold") ? family + "_bold" : family;
    }

    /** The font in the app's file `name`, or the phone's font of that name. */
    private Typeface fontAt(String name) {
        if (!fonts.containsKey(name)) {
            fonts.put(name, files.contains(name)
                    ? Typeface.createFromAsset(assets, FOLDER + "/" + name + ENDING)
                    : phoneFont(name.toLowerCase(Locale.ROOT)));
        }
        return fonts.get(name);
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
