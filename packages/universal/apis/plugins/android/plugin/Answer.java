package dev.auwla.plugin;

/**
 * An answer that comes later: the last parameter of a method marked `@FromPage`. Only the first `ok` or `fail`
 * counts. It may be given on any thread.
 */
public interface Answer {

    /** It is done, with what the page gets: a text, a number, a boolean, null, or a list or a map of them. */
    void ok(Object value);

    /** It is done, and there is nothing to give. */
    default void ok() {
        ok(null);
    }

    /** It could not be done. `name` is what a browser would call the error: `NotAllowedError`, `NotFoundError`. */
    void fail(String name, String message);
}
