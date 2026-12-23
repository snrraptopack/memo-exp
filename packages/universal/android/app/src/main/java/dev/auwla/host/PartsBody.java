package dev.auwla.host;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.util.List;

import okhttp3.MediaType;
import okhttp3.RequestBody;
import okio.BufferedSink;

/**
 * A request's body in parts, one after the other: bytes the page sent, and parts of files the person picked. The files are
 * read as they are sent, so a large one is never in memory whole.
 */
final class PartsBody extends RequestBody {

    /** How much of a file is read at once, in bytes. */
    private static final int CHUNK_SIZE = 64 * 1024;

    /** One part: `bytes`, or when that is null, the bytes `from` up to `to` of `file`. */
    static final class Part {
        final byte[] bytes;
        final File file;
        final long from;
        final long to;

        Part(byte[] bytes) {
            this.bytes = bytes;
            this.file = null;
            this.from = 0;
            this.to = bytes.length;
        }

        Part(File file, long from, long to) {
            this.bytes = null;
            this.file = file;
            this.from = from;
            this.to = to;
        }
    }

    private final List<Part> parts;

    PartsBody(List<Part> parts) {
        this.parts = parts;
    }

    /** None: its type is among the request's headers already. */
    @Override
    public MediaType contentType() {
        return null;
    }

    @Override
    public long contentLength() {
        long length = 0;
        for (Part part : parts) {
            length += part.to - part.from;
        }
        return length;
    }

    @Override
    public void writeTo(BufferedSink sink) throws IOException {
        for (Part part : parts) {
            if (part.bytes != null) {
                sink.write(part.bytes);
            } else {
                writeFile(part, sink);
            }
        }
    }

    private static void writeFile(Part part, BufferedSink sink) throws IOException {
        try (FileInputStream file = new FileInputStream(part.file)) {
            file.getChannel().position(part.from);
            byte[] chunk = new byte[CHUNK_SIZE];
            long left = part.to - part.from;
            while (left > 0) {
                int read = file.read(chunk, 0, (int) Math.min(chunk.length, left));
                if (read == -1) {
                    throw new IOException("the picked file ended early.");
                }
                sink.write(chunk, 0, read);
                left -= read;
            }
        }
    }
}
