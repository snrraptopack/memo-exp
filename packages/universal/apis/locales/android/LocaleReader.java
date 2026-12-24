package dev.auwla.host;

import android.icu.text.CompactDecimalFormat;
import android.icu.text.DateFormat;
import android.icu.text.DateFormatSymbols;
import android.icu.text.DateTimePatternGenerator;
import android.icu.text.DecimalFormat;
import android.icu.text.DecimalFormatSymbols;
import android.icu.text.DisplayContext;
import android.icu.text.NumberFormat;
import android.icu.text.PluralRules;
import android.icu.text.RelativeDateTimeFormatter;
import android.icu.text.SimpleDateFormat;
import android.icu.util.Currency;
import android.icu.util.ULocale;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * What a page must know of a language to write dates and numbers in it (`LocaleData`,
 * `lynx/locales/data.ts`), from Android's own library of languages. `apis/locales/locale-data.js` gives the same
 * on a desktop.
 */
final class LocaleReader {

    /** What `read` gives is saved (`LocalesApi`). Count this up when it gives something else. */
    static final int VERSION = 1;

    /** The currencies whose symbols a page gets. Any other is written by its code. */
    private static final String[] CURRENCIES = (
            "AED ARS AUD BDT BRL CAD CDF CHF CLP CNY COP CZK DKK DZD EGP ETB EUR GBP GHS HKD HUF IDR ILS INR JPY KES "
            + "KRW KWD LKR MAD MXN MYR NGN NOK NZD PEN PHP PKR PLN QAR RON RUB RWF SAR SEK SGD THB TND TRY TWD TZS UAH "
            + "UGX USD VND XAF XOF ZAR ZMW").split(" ");

    private static final String[] STYLES = {"full", "long", "medium", "short"};
    private static final int[] STYLE_CODES = {DateFormat.FULL, DateFormat.LONG, DateFormat.MEDIUM, DateFormat.SHORT};

    /** The page's names for the units of time, with Android's two for each. The first three have no word such as "tomorrow". */
    private static final String[] UNITS = {"second", "minute", "hour", "day", "week", "month", "year"};
    private static final RelativeDateTimeFormatter.RelativeUnit[] RELATIVE_UNITS = {
        RelativeDateTimeFormatter.RelativeUnit.SECONDS, RelativeDateTimeFormatter.RelativeUnit.MINUTES,
        RelativeDateTimeFormatter.RelativeUnit.HOURS, RelativeDateTimeFormatter.RelativeUnit.DAYS,
        RelativeDateTimeFormatter.RelativeUnit.WEEKS, RelativeDateTimeFormatter.RelativeUnit.MONTHS,
        RelativeDateTimeFormatter.RelativeUnit.YEARS,
    };
    private static final RelativeDateTimeFormatter.AbsoluteUnit[] ABSOLUTE_UNITS = {
        null, null, null, RelativeDateTimeFormatter.AbsoluteUnit.DAY, RelativeDateTimeFormatter.AbsoluteUnit.WEEK,
        RelativeDateTimeFormatter.AbsoluteUnit.MONTH, RelativeDateTimeFormatter.AbsoluteUnit.YEAR,
    };

    /** From two units ago to two ahead. */
    private static final RelativeDateTimeFormatter.Direction[] NEAR = {
        RelativeDateTimeFormatter.Direction.LAST_2, RelativeDateTimeFormatter.Direction.LAST,
        RelativeDateTimeFormatter.Direction.THIS,
        RelativeDateTimeFormatter.Direction.NEXT, RelativeDateTimeFormatter.Direction.NEXT_2,
    };

    private final ULocale locale;
    private final DateTimePatternGenerator patterns;
    private final PluralRules plurals;

    private LocaleReader(ULocale locale) {
        // The page writes Gregorian dates, whichever calendar the language prefers.
        this.locale = locale.setKeywordValue("calendar", "gregorian");
        this.patterns = DateTimePatternGenerator.getInstance(this.locale);
        this.plurals = PluralRules.forLocale(this.locale);
    }

    static JSONObject read(ULocale locale) throws JSONException {
        LocaleReader reader = new LocaleReader(locale);
        return new JSONObject()
                .put("locale", new ULocale(locale.getBaseName()).toLanguageTag())
                .put("names", reader.names())
                .put("dayPeriods", new JSONArray(Arrays.asList(new DateFormatSymbols(reader.locale).getAmPmStrings())))
                .put("patterns", reader.patterns())
                .put("dateStyles", reader.dateStyles())
                .put("joins", reader.joins())
                .put("hour12", reader.countsToTwelve())
                .put("number", reader.number())
                .put("currencies", reader.currencies())
                .put("narrowCurrencies", reader.narrowCurrencies())
                .put("plurals", new JSONObject()
                        .put("cardinal", kinds(reader.plurals))
                        .put("ordinal", kinds(PluralRules.forLocale(reader.locale, PluralRules.PluralType.ORDINAL))))
                .put("relative", new JSONObject()
                        .put("long", reader.relative(RelativeDateTimeFormatter.Style.LONG))
                        .put("short", reader.relative(RelativeDateTimeFormatter.Style.SHORT)));
    }

    // ---- Dates --------------------------------------------------------------------------------------

    private JSONObject names() throws JSONException {
        DateFormatSymbols symbols = new DateFormatSymbols(locale);
        int inDate = DateFormatSymbols.FORMAT;
        int alone = DateFormatSymbols.STANDALONE;
        int wide = DateFormatSymbols.WIDE;
        int shorter = DateFormatSymbols.ABBREVIATED;
        int narrow = DateFormatSymbols.NARROW;
        return new JSONObject()
                .put("MMMM", months(symbols.getMonths(inDate, wide)))
                .put("MMM", months(symbols.getMonths(inDate, shorter)))
                .put("MMMMM", months(symbols.getMonths(alone, narrow)))
                .put("LLLL", months(symbols.getMonths(alone, wide)))
                .put("LLL", months(symbols.getMonths(alone, shorter)))
                .put("EEEE", days(symbols.getWeekdays(inDate, wide)))
                .put("EEE", days(symbols.getWeekdays(inDate, shorter)))
                .put("EEEEE", days(symbols.getWeekdays(alone, narrow)))
                .put("cccc", days(symbols.getWeekdays(alone, wide)))
                .put("ccc", days(symbols.getWeekdays(alone, shorter)));
    }

    /** Some calendars have a thirteenth. */
    private static JSONArray months(String[] names) {
        return new JSONArray(Arrays.asList(names).subList(0, 12));
    }

    /** Android's list starts with an empty one, and then Sunday. */
    private static JSONArray days(String[] names) {
        return new JSONArray(Arrays.asList(names).subList(1, 8));
    }

    private JSONObject patterns() throws JSONException {
        JSONObject found = new JSONObject();
        for (String weekday : new String[] {"", "E", "EEEE"}) {
            for (String year : new String[] {"", "y"}) {
                for (String month : new String[] {"", "M", "MMM", "MMMM"}) {
                    for (String day : new String[] {"", "d"}) {
                        String key = weekday + year + month + day;
                        if (!key.isEmpty()) {
                            found.put(key, patterns.getBestPattern(key));
                        }
                    }
                }
            }
        }
        for (String key : new String[] {"h", "hm", "hms", "H", "Hm", "Hms", "ms"}) {
            found.put(key, patterns.getBestPattern(key));
        }
        return found;
    }

    private boolean countsToTwelve() {
        // Without its texts, as German writes `HH 'Uhr'`.
        String pattern = patterns.getBestPattern("j").replaceAll("'[^']*'", "");
        return pattern.contains("h") || pattern.contains("K");
    }

    private JSONObject dateStyles() throws JSONException {
        JSONObject styles = new JSONObject();
        for (int style = 0; style < STYLES.length; style++) {
            styles.put(STYLES[style], ((SimpleDateFormat) DateFormat.getDateInstance(STYLE_CODES[style], locale)).toPattern());
        }
        return styles;
    }

    /** What is around a date and a time, where a pattern has both. */
    private JSONObject joins() throws JSONException {
        String time = ((SimpleDateFormat) DateFormat.getTimeInstance(DateFormat.SHORT, locale)).toPattern();
        JSONObject joins = new JSONObject();
        for (int style = 0; style < STYLES.length; style++) {
            String date = ((SimpleDateFormat) DateFormat.getDateInstance(STYLE_CODES[style], locale)).toPattern();
            String both = ((SimpleDateFormat) DateFormat.getDateTimeInstance(STYLE_CODES[style], DateFormat.SHORT, locale)).toPattern();
            String join = both.replace(date, "{1}").replace(time, "{0}");
            joins.put(STYLES[style], join.contains("{1}") && join.contains("{0}") ? join : "{1} {0}");
        }
        return joins;
    }

    // ---- Numbers ------------------------------------------------------------------------------------

    private JSONObject number() throws JSONException {
        DecimalFormat format = (DecimalFormat) NumberFormat.getNumberInstance(locale);
        DecimalFormatSymbols symbols = format.getDecimalFormatSymbols();
        int last = format.getGroupingSize();
        int others = format.getSecondaryGroupingSize();
        String group = String.valueOf(symbols.getGroupingSeparator());

        StringBuilder digits = new StringBuilder();
        for (int digit = 0; digit < 10; digit++) {
            digits.append((char) (symbols.getZeroDigit() + digit));
        }
        return new JSONObject()
                .put("digits", digits.toString())
                .put("decimal", String.valueOf(symbols.getDecimalSeparator()))
                .put("group", group)
                .put("minus", String.valueOf(symbols.getMinusSign()))
                .put("groups", new JSONArray(Arrays.asList(last, others > 0 ? others : last)))
                .put("firstGroup", format.format(1234).contains(group) ? 1 : 2)
                .put("percent", aroundDigits(NumberFormat.getPercentInstance(locale), symbols))
                .put("currency", aroundDigits(NumberFormat.getCurrencyInstance(locale), symbols))
                .put("compact", compact());
    }

    /** A pattern such as `#,##0.00 ¤` as `# ¤`, which is what the page needs of it. */
    private static String aroundDigits(NumberFormat format, DecimalFormatSymbols symbols) {
        String positive = ((DecimalFormat) format).toPattern().split(";")[0];
        return positive
                .replaceAll("[#0][#0,.]*", "#")
                .replace("%", symbols.getPercentString())
                .replace("'", "");
    }

    /** How it shortens 10^3 to 10^14: how many of the zeros go, and what is said instead. */
    private JSONArray compact() {
        CompactDecimalFormat format = CompactDecimalFormat.getInstance(locale, CompactDecimalFormat.CompactStyle.SHORT);
        format.setGroupingUsed(false);
        JSONArray found = new JSONArray();
        long value = 1000;
        for (int power = 3; power <= 14; power++) {
            String text = format.format(value);
            int kept = 0;
            for (int index = 0; index < text.length(); index++) {
                if (Character.isDigit(text.charAt(index))) {
                    kept++;
                }
            }
            found.put(new JSONArray(Arrays.asList(power - (kept - 1), text.replaceFirst("\\p{Nd}+", "#").replace("'", ""))));
            value *= 10;
        }
        return found;
    }

    private JSONObject currencies() throws JSONException {
        JSONObject found = new JSONObject();
        for (String code : CURRENCIES) {
            String symbol = Currency.getInstance(code).getSymbol(locale);
            if (!symbol.equals(code)) {
                found.put(code, symbol);
            }
        }
        return found;
    }

    /** The narrow symbols, where they are others: `GH₵` for `GHS`. Android has them from version 11. */
    private JSONObject narrowCurrencies() throws JSONException {
        JSONObject found = new JSONObject();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            return found;
        }
        for (String code : CURRENCIES) {
            Currency currency = Currency.getInstance(code);
            String narrow = currency.getName(locale, Currency.NARROW_SYMBOL_NAME, null);
            if (!narrow.equals(currency.getSymbol(locale))) {
                found.put(code, narrow);
            }
        }
        return found;
    }

    // ---- Words --------------------------------------------------------------------------------------

    /** The kind of each whole number to 199, and of the fractions 0.5, 1.5 and 2.5, a letter for each. */
    private static JSONObject kinds(PluralRules rules) throws JSONException {
        StringBuilder whole = new StringBuilder();
        for (int value = 0; value < 200; value++) {
            whole.append(letterOf(rules.select(value)));
        }
        return new JSONObject()
                .put("whole", whole.toString())
                .put("fractions", "" + letterOf(rules.select(0.5)) + letterOf(rules.select(1.5)) + letterOf(rules.select(2.5)));
    }

    private static char letterOf(String kind) {
        switch (kind) {
            case "zero": return 'z';
            case "one": return 'o';
            case "two": return 't';
            case "few": return 'f';
            case "many": return 'm';
            default: return 'x';
        }
    }

    private JSONObject relative(RelativeDateTimeFormatter.Style style) throws JSONException {
        RelativeDateTimeFormatter format = RelativeDateTimeFormatter.getInstance(
                locale, NumberFormat.getNumberInstance(locale), style, DisplayContext.CAPITALIZATION_NONE);

        // A number of each kind, to hear the words that go with it. Polish has a kind for fractions alone.
        Map<String, Double> samples = new LinkedHashMap<>();
        for (int value = 1; value < 200; value++) {
            samples.putIfAbsent(plurals.select(value), (double) value);
        }
        samples.putIfAbsent(plurals.select(2.5), 2.5);

        JSONObject units = new JSONObject();
        for (int unit = 0; unit < UNITS.length; unit++) {
            JSONObject past = new JSONObject();
            JSONObject future = new JSONObject();
            for (Map.Entry<String, Double> sample : samples.entrySet()) {
                double value = sample.getValue();
                past.put(sample.getKey(), withoutNumber(format.format(value, RelativeDateTimeFormatter.Direction.LAST, RELATIVE_UNITS[unit]), value));
                future.put(sample.getKey(), withoutNumber(format.format(value, RelativeDateTimeFormatter.Direction.NEXT, RELATIVE_UNITS[unit]), value));
            }

            JSONObject near = new JSONObject();
            if (unit == 0) {
                near.put("0", format.format(RelativeDateTimeFormatter.Direction.PLAIN, RelativeDateTimeFormatter.AbsoluteUnit.NOW));
            } else if (ABSOLUTE_UNITS[unit] != null) {
                for (int distance = -2; distance <= 2; distance++) {
                    String words = format.format(NEAR[distance + 2], ABSOLUTE_UNITS[unit]);
                    // Null or empty where the language has no word for it: "in 2 days".
                    if (words != null && !words.isEmpty()) {
                        near.put(String.valueOf(distance), words);
                    }
                }
            }
            units.put(UNITS[unit], new JSONObject().put("past", past).put("future", future).put("near", near));
        }
        return units;
    }

    /** `in 5 days` as `in # days`. */
    private String withoutNumber(String text, double value) {
        return text.replace(NumberFormat.getNumberInstance(locale).format(value), "#");
    }
}
