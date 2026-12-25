package dev.auwla.host;

import android.graphics.Rect;
import android.text.GetChars;
import android.text.Spanned;
import android.text.SpannedString;
import android.text.TextUtils;
import android.text.method.PasswordTransformationMethod;
import android.text.method.TransformationMethod;
import android.view.View;
import android.widget.TextView;

import com.lynx.tasm.behavior.StylesDiffMap;

/**
 * `text-transform` in a text field: it shows other letters than were typed, and the text itself stays as it is. That is how a
 * browser has it, so what the form sends is what the person typed.
 *
 * The page says which in the attribute `letters` (`elements/form/fields.ts`).
 */
final class FieldLetters implements TransformationMethod {

    private final String letters;

    /** What Android itself has a field show, such as one line for a text that has several. */
    private final TransformationMethod before;

    private FieldLetters(String letters, TransformationMethod before) {
        this.letters = letters;
        this.before = before;
    }

    /** The letters that a field is to show after `changes`, null for those that were typed. `known` is what it was. */
    static String read(StylesDiffMap changes, String known) {
        if (changes == null || !changes.hasKey("letters")) {
            return known;
        }
        String letters = changes.getString("letters");
        return "none".equals(letters) ? null : letters;
    }

    /** Have `field` show them. Android forgets it as the type of the field changes, so this is asked each time. */
    static void show(TextView field, String letters) {
        TransformationMethod now = field.getTransformationMethod();
        FieldLetters ours = now instanceof FieldLetters ? (FieldLetters) now : null;
        if (TextUtils.equals(letters, ours == null ? null : ours.letters) || now instanceof PasswordTransformationMethod) {
            return;
        }
        TransformationMethod before = ours == null ? now : ours.before;
        field.setTransformationMethod(letters == null ? before : new FieldLetters(letters, before));
    }

    @Override
    public CharSequence getTransformation(CharSequence source, View view) {
        return new Shown(before == null ? source : before.getTransformation(source, view), letters);
    }

    @Override
    public void onFocusChanged(View view, CharSequence source, boolean focused, int direction, Rect previouslyFocused) {
        if (before != null) {
            before.onFocusChanged(view, source, focused, direction, previouslyFocused);
        }
    }

    /** A text with other letters, one for each of its own: Android finds the cursor's place by that. It follows the text. */
    private static final class Shown implements Spanned, GetChars {

        private final CharSequence text;
        private final String letters;

        Shown(CharSequence text, String letters) {
            this.text = text;
            this.letters = letters;
        }

        @Override
        public char charAt(int index) {
            char typed = text.charAt(index);
            switch (letters) {
                case "uppercase":
                    return Character.toUpperCase(typed);
                case "lowercase":
                    return Character.toLowerCase(typed);
                default:
                    return index == 0 || isBeforeWord(text.charAt(index - 1)) ? Character.toUpperCase(typed) : typed;
            }
        }

        /** As the page has it for any other text (`changeLetters` in `lynx/styles/style-notes.ts`). */
        private static boolean isBeforeWord(char character) {
            return Character.isWhitespace(character) || "([{\"'“‘-".indexOf(character) >= 0;
        }

        @Override
        public int length() {
            return text.length();
        }

        @Override
        public void getChars(int start, int end, char[] into, int at) {
            for (int index = start; index < end; index++) {
                into[at + index - start] = charAt(index);
            }
        }

        @Override
        public String toString() {
            char[] all = new char[length()];
            getChars(0, all.length, all, 0);
            return new String(all);
        }

        @Override
        public CharSequence subSequence(int start, int end) {
            return new SpannedString(this).subSequence(start, end);
        }

        // ---- The marks on the text, such as the keyboard's line under a word, are those of the text itself ----

        private Spanned marks() {
            return text instanceof Spanned ? (Spanned) text : new SpannedString(text);
        }

        @Override
        public <Mark> Mark[] getSpans(int start, int end, Class<Mark> type) {
            return marks().getSpans(start, end, type);
        }

        @Override
        public int getSpanStart(Object mark) {
            return marks().getSpanStart(mark);
        }

        @Override
        public int getSpanEnd(Object mark) {
            return marks().getSpanEnd(mark);
        }

        @Override
        public int getSpanFlags(Object mark) {
            return marks().getSpanFlags(mark);
        }

        @Override
        public int nextSpanTransition(int start, int limit, Class type) {
            return marks().nextSpanTransition(start, limit, type);
        }
    }
}
