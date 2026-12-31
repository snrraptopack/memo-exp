package dev.auwla.host;

/** What a page has one of its WebGL contexts do: its commands with what goes beside them, and a question after them. */
final class GlWork {

    /** As `elements/webgl/commands.ts` writes them. */
    final byte[] commands;
    final String[] texts;
    /** Null for one that could not be loaded. */
    final PictureStore.Picture[] pictures;
    /** Whether what is drawn then comes on the screen. */
    final boolean isFrame;

    /** Empty for none. */
    final String ask;
    final double[] numbers;
    final String[] words;

    GlWork(byte[] commands, String[] texts, PictureStore.Picture[] pictures, boolean isFrame, String ask, double[] numbers, String[] words) {
        this.commands = commands;
        this.texts = texts;
        this.pictures = pictures;
        this.isFrame = isFrame;
        this.ask = ask;
        this.numbers = numbers;
        this.words = words;
    }
}
