package dev.auwla.host;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.ContactsContract.CommonDataKinds.Email;
import android.provider.ContactsContract.CommonDataKinds.Phone;
import android.provider.ContactsContract.Contacts;

import com.lynx.react.bridge.JavaOnlyMap;
import com.lynx.react.bridge.ReadableMap;

/**
 * Someone the person chooses in the phone's own list: the page's `navigator.contacts` (`apis/contacts/page.ts`). Android lets the
 * app read that one alone, without a permission.
 */
final class ContactsApi implements NativeApi {

    private final AppScreen screen;
    private final Activity activity;

    ContactsApi(AppScreen screen) {
        this.screen = screen;
        this.activity = screen.activity();
    }

    /** `value` is what to choose by: `tel`, `email` or `name`. */
    @Override
    public void call(String method, ReadableMap call, Answer answer) {
        String by = call.getString("value");
        Uri list = by.equals("tel") ? Phone.CONTENT_URI : by.equals("email") ? Email.CONTENT_URI : Contacts.CONTENT_URI;
        boolean opened = screen.open(new Intent(Intent.ACTION_PICK, list), (done, data) -> {
            if (!done || data == null || data.getData() == null) {
                answer.give(null);
                return;
            }
            try {
                answer.give(read(data.getData(), by));
            } catch (RuntimeException error) {
                // Another app's list, which may not let this one read what it gave.
                answer.refuse("NotReadableError", String.valueOf(error.getMessage()));
            }
        });
        if (!opened) {
            answer.refuse("NotSupportedError", "this phone has no list of contacts to choose from.");
        }
    }

    private JavaOnlyMap read(Uri chosen, String by) {
        // The three lists name these columns alike.
        String[] columns = by.equals("name") ? new String[] {Contacts.DISPLAY_NAME} : new String[] {Phone.DISPLAY_NAME, by.equals("tel") ? Phone.NUMBER : Email.ADDRESS};
        try (Cursor found = activity.getContentResolver().query(chosen, columns, null, null, null)) {
            if (found == null || !found.moveToFirst()) {
                return null;
            }
            JavaOnlyMap contact = new JavaOnlyMap();
            contact.putString("name", found.getString(0));
            if (!by.equals("name")) {
                contact.putString(by, found.getString(1));
            }
            return contact;
        }
    }
}
