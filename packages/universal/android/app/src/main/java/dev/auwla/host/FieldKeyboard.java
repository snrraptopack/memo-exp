package dev.auwla.host;

import android.content.Context;
import android.text.InputType;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;

import com.lynx.tasm.behavior.StylesDiffMap;

/**
 * Which keyboard opens for a text field, and what it does to the words by itself, as in a browser: a sentence begins with a
 * capital, mistakes are corrected, and `type`, `autocapitalize`, `autocorrect` and `spellcheck` have their say.
 *
 * Lynx tells the keyboard to suggest nothing in any field with a `type`. For an address or a password it leaves out that the
 * field is for text at all, without which Android does not know the rest. The page gives the attributes in
 * `elements/form/text-field.ts`.
 */
final class FieldKeyboard {

    private String type = "text";
    private String capitals = "sentences";
    private boolean corrects = true;
    private boolean checks = true;

    /** Take what `changes` says, and have `field` ask for the keyboard that goes with it. Lynx sets its own at some changes. */
    void follow(StylesDiffMap changes, EditText field) {
        if (changes != null) {
            type = changes.hasKey("type") ? changes.getString("type") : type;
            capitals = changes.hasKey("autocapitalize") ? changes.getString("autocapitalize") : capitals;
            // Lynx's names for them, which only its field on an iPhone knows by itself.
            corrects = changes.hasKey("ios-auto-correct") ? changes.getBoolean("ios-auto-correct", true) : corrects;
            checks = changes.hasKey("ios-spell-check") ? changes.getBoolean("ios-spell-check", true) : checks;
        }

        int before = field.getInputType();
        int now = keyboardFor(before);
        if (now != before) {
            // The raw one: the other would also change how the field shows its text, and what it takes.
            field.setRawInputType(now);
            if (field.isFocused()) {
                InputMethodManager keyboards = (InputMethodManager) field.getContext().getSystemService(Context.INPUT_METHOD_SERVICE);
                keyboards.restartInput(field);
            }
        }
    }

    /** Lynx's choice `before`, put right. */
    private int keyboardFor(int before) {
        switch (type == null ? "text" : type) {
            case "number":
            case "digit":
            case "tel":
                return before;
            case "password":
                return InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS;
            case "email":
                return InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS;
            case "url":
                return InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI;
            default:
                // Several lines or one stays as it is: with `enterkeyhint`, a `<textarea>` is for one here, so its Enter sends.
                return InputType.TYPE_CLASS_TEXT | (before & InputType.TYPE_TEXT_FLAG_MULTI_LINE) | capitals() | help();
        }
    }

    private int capitals() {
        switch (capitals == null ? "sentences" : capitals) {
            case "none":
            case "off":
                return 0;
            case "words":
                return InputType.TYPE_TEXT_FLAG_CAP_WORDS;
            case "characters":
                return InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS;
            default:
                return InputType.TYPE_TEXT_FLAG_CAP_SENTENCES;
        }
    }

    /** Android has one switch for the red lines and the suggestions. Without the lines there are no suggestions either. */
    private int help() {
        if (!checks) {
            return InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS;
        }
        return corrects ? InputType.TYPE_TEXT_FLAG_AUTO_CORRECT : 0;
    }
}
