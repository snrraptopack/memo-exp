package dev.auwla.host;

import com.lynx.react.bridge.Dynamic;
import com.lynx.react.bridge.PiperData;
import com.lynx.react.bridge.ReadableArray;
import com.lynx.react.bridge.ReadableMap;
import com.lynx.react.bridge.ReadableType;

import java.util.ArrayList;

/** `length` items of one of Lynx's lists, from `from` on, as a list. Nothing is copied: Lynx has several sorts of lists. */
final class Part implements ReadableArray {

    private final ReadableArray whole;
    private final int from;
    private final int length;

    Part(ReadableArray whole, int from, int length) {
        this.whole = whole;
        this.from = from;
        this.length = Math.max(0, Math.min(length, whole.size() - from));
    }

    @Override
    public int size() {
        return length;
    }

    @Override
    public boolean isNull(int index) {
        return whole.isNull(from + index);
    }

    @Override
    public boolean getBoolean(int index) {
        return whole.getBoolean(from + index);
    }

    @Override
    public double getDouble(int index) {
        return whole.getDouble(from + index);
    }

    @Override
    public byte getByte(int index) {
        return whole.getByte(from + index);
    }

    @Override
    public short getShort(int index) {
        return whole.getShort(from + index);
    }

    @Override
    public long getLong(int index) {
        return whole.getLong(from + index);
    }

    @Override
    public char getChar(int index) {
        return whole.getChar(from + index);
    }

    @Override
    public int getInt(int index) {
        return whole.getInt(from + index);
    }

    @Override
    public String getString(int index) {
        return whole.getString(from + index);
    }

    @Override
    public ReadableArray getArray(int index) {
        return whole.getArray(from + index);
    }

    @Override
    public ReadableMap getMap(int index) {
        return whole.getMap(from + index);
    }

    @Override
    public byte[] getByteArray(int index) {
        return whole.getByteArray(from + index);
    }

    @Override
    public PiperData getPiperData(int index) {
        return whole.getPiperData(from + index);
    }

    @Override
    public Dynamic getDynamic(int index) {
        return whole.getDynamic(from + index);
    }

    @Override
    public ReadableType getType(int index) {
        return whole.getType(from + index);
    }

    @Override
    public ArrayList<Object> toArrayList() {
        return new ArrayList<>(whole.toArrayList().subList(from, from + length));
    }

    @Override
    public ArrayList<Object> asArrayList() {
        return new ArrayList<>(whole.asArrayList().subList(from, from + length));
    }
}
