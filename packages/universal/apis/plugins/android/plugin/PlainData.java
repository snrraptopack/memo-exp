package dev.auwla.plugin;

import java.lang.reflect.Array;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** What crosses between the page and a plugin: texts, numbers, booleans, null, and lists and maps of them. */
final class PlainData {

    private PlainData() {}

    /** `value` from the page, as a parameter of the type `type` takes it. */
    static Object as(Object value, Class<?> type, String what) {
        if (value == null) {
            if (type.isPrimitive()) {
                throw new IllegalArgumentException(what + " is missing, and should be " + nameOf(type));
            }
            return null;
        }
        if (type == Object.class) {
            return value;
        }
        if (type == String.class && value instanceof String
                || (type == boolean.class || type == Boolean.class) && value instanceof Boolean
                || type == Map.class && value instanceof Map
                || (type == List.class || type == Collection.class) && value instanceof List) {
            return value;
        }
        if (value instanceof Number) {
            Number number = (Number) value;
            if (type == double.class || type == Double.class || type == Number.class) {
                return number.doubleValue();
            }
            if (type == float.class || type == Float.class) {
                return number.floatValue();
            }
            if (type == int.class || type == Integer.class || type == long.class || type == Long.class) {
                double whole = number.doubleValue();
                boolean isInt = type == int.class || type == Integer.class;
                if (whole != Math.rint(whole) || isInt && whole != (int) whole) {
                    throw new IllegalArgumentException(what + " is " + number + ", and should be a whole number");
                }
                return isInt ? (Object) (int) whole : (Object) (long) whole;
            }
        }
        throw new IllegalArgumentException(what + " is " + nameOf(value.getClass()) + ", and should be " + nameOf(type));
    }

    /** `value`, once it is all plain data, with its lists as `List` and its maps as `Map`. */
    static Object toPage(Object value, String what) {
        if (value == null || value instanceof String || value instanceof Boolean || value instanceof Integer || value instanceof Double) {
            return value;
        }
        if (value instanceof Number) {
            // The page has only doubles.
            return ((Number) value).doubleValue();
        }
        if (value instanceof Character) {
            return value.toString();
        }
        if (value instanceof Map) {
            Map<String, Object> plain = new HashMap<>();
            for (Map.Entry<?, ?> entry : ((Map<?, ?>) value).entrySet()) {
                plain.put(String.valueOf(entry.getKey()), toPage(entry.getValue(), what));
            }
            return plain;
        }
        if (value instanceof Collection) {
            List<Object> plain = new ArrayList<>();
            for (Object item : (Collection<?>) value) {
                plain.add(toPage(item, what));
            }
            return plain;
        }
        if (value.getClass().isArray()) {
            List<Object> plain = new ArrayList<>();
            for (int index = 0; index < Array.getLength(value); index++) {
                plain.add(toPage(Array.get(value, index), what));
            }
            return plain;
        }
        throw new IllegalArgumentException(what + " is a " + value.getClass().getName()
                + ", which can't cross to the page: only texts, numbers, booleans, null, lists and maps do");
    }

    /** What a developer calls it. */
    private static String nameOf(Class<?> type) {
        if (type == String.class) {
            return "a text";
        }
        if (type == boolean.class || type == Boolean.class) {
            return "true or false";
        }
        if (type.isPrimitive() || Number.class.isAssignableFrom(type)) {
            return "a number";
        }
        if (Map.class.isAssignableFrom(type)) {
            return "a map";
        }
        if (Collection.class.isAssignableFrom(type)) {
            return "a list";
        }
        return "a " + type.getName() + ", which the page has none of";
    }
}
