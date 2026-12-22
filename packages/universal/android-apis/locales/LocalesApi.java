package dev.auwla.host;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.icu.util.ULocale;
import android.os.Build;
import android.os.LocaleList;
import android.text.format.DateFormat;
import android.util.Log;

import com.lynx.react.bridge.ReadableMap;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.TimeZone;

/**
 * The person's languages, for the page's `Intl` and `toLocaleString` (`lynx/apis/locales.ts`): how each
 * writes dates and numbers, and where the phone's clock is.
 */
final class LocalesApi implements NativeApi {

    /** A person may list many languages. An app shows the first it can. */
    private static final int MOST_LANGUAGES = 3;

    /** Where what was read last is kept, as reading it takes a moment the app should not start with. */
    private static final String SAVED = "locales";
    private static final String SAVED_FOR = "locales-for";

    private final Activity activity;
    private final SharedPreferences saved;

    LocalesApi(AppScreen screen) {
        this.activity = screen.activity();
        this.saved = activity.getSharedPreferences("auwla", Context.MODE_PRIVATE);
    }

    @Override
    public Object state() {
        try {
            JSONArray languages = languages();
            // The phone has a setting of its own for 24 hours, which goes before what a language does.
            boolean hour12 = !DateFormat.is24HourFormat(activity);
            for (int index = 0; index < languages.length(); index++) {
                languages.getJSONObject(index).put("hour12", hour12);
            }
            return new JSONObject()
                    .put("languages", languages)
                    .put("timeZone", TimeZone.getDefault().getID());
        } catch (JSONException error) {
            // The page then writes in the languages it carries.
            Log.e("auwla", "The phone's languages could not be read.", error);
            return null;
        }
    }

    private JSONArray languages() throws JSONException {
        LocaleList chosen = activity.getResources().getConfiguration().getLocales();
        // They change with the languages, with Android, and with this app.
        String readFor = chosen.toLanguageTags() + " " + Build.FINGERPRINT + " " + updatedAt();
        if (readFor.equals(saved.getString(SAVED_FOR, null))) {
            return new JSONArray(saved.getString(SAVED, "[]"));
        }

        JSONArray languages = new JSONArray();
        for (int index = 0; index < Math.min(chosen.size(), MOST_LANGUAGES); index++) {
            languages.put(LocaleReader.read(ULocale.forLocale(chosen.get(index))));
        }
        saved.edit().putString(SAVED, languages.toString()).putString(SAVED_FOR, readFor).apply();
        return languages;
    }

    private long updatedAt() {
        try {
            return activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0).lastUpdateTime;
        } catch (PackageManager.NameNotFoundException error) {
            return 0;
        }
    }

    @Override
    public void call(String method, ReadableMap call, Answer answer) {
        answer.refuse("NotSupportedError", "there is no locales." + method + ".");
    }
}
