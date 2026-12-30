package dev.auwla.host;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.Context;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.location.LocationRequest;
import android.os.Build;
import android.os.Bundle;
import android.os.Looper;
import android.os.SystemClock;

import com.lynx.react.bridge.JavaOnlyMap;
import com.lynx.react.bridge.ReadableMap;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Where the phone is: the page's `navigator.geolocation` (`apis/location/page.ts`). It uses Android's
 * own location service, so it works on phones without Google's too.
 */
@SuppressLint("MissingPermission") // Each use comes after the person has allowed it (`whenAllowed`).
final class LocationApi implements NativeApi {

    /** The least time between two places while watching, in milliseconds. */
    private static final long WATCH_EVERY = 1000;

    private static final String TURNED_OFF = "location is turned off on this phone.";

    private final AppScreen screen;
    private final LocationManager phone;

    /** The watches going on, by the page's number for each. */
    private final Map<Integer, LocationListener> watches = new HashMap<>();

    LocationApi(AppScreen screen) {
        this.screen = screen;
        this.phone = (LocationManager) screen.activity().getSystemService(Context.LOCATION_SERVICE);
    }

    @Override
    public void call(String method, ReadableMap call, Answer answer) {
        ReadableMap value = call.getMap("value");
        switch (method) {
            case "allow":
                whenAllowed(value, answer, () -> answer.give(null));
                break;
            case "now":
                whenAllowed(value, answer, () -> now(value, answer));
                break;
            case "watch":
                whenAllowed(value, answer, () -> watch(value, answer));
                break;
            case "stop":
                stop(value.getInt("watch"));
                answer.give(null);
                break;
            default:
                answer.refuse("NotSupportedError", "there is no location." + method + ".");
        }
    }

    @Override
    public void close() {
        for (LocationListener watch : watches.values()) {
            phone.removeUpdates(watch);
        }
        watches.clear();
    }

    /** Ask the person first, when they have not said yet. */
    private void whenAllowed(ReadableMap value, Answer answer, Runnable use) {
        Runnable go = () -> {
            if (allowed()) {
                use.run();
            } else {
                answer.refuse("NotAllowedError", "the person did not allow the app to know where they are.");
            }
        };

        // Someone who allowed the rough place, before anything wanted the exact one, is asked once more.
        boolean precise = value.getBoolean("precise") && !screen.hasAsked(Manifest.permission.ACCESS_FINE_LOCATION);
        if (allowedExact() || (allowed() && !precise)) {
            go.run();
        } else {
            // Android wants both asked for together when the exact place is wanted. The person may
            // still give only the rough one, which does.
            screen.ask("location", value.getBoolean("precise")
                    ? new String[] {Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION}
                    : new String[] {Manifest.permission.ACCESS_COARSE_LOCATION}, go);
        }
    }

    private boolean allowed() {
        return screen.allows(Manifest.permission.ACCESS_COARSE_LOCATION) || allowedExact();
    }

    private boolean allowedExact() {
        return screen.allows(Manifest.permission.ACCESS_FINE_LOCATION);
    }

    /**
     * The best source that is turned on, or null for none. From Android 12 the phone has one that
     * picks among the others by itself.
     */
    private String provider(boolean precise) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && phone.isProviderEnabled(LocationManager.FUSED_PROVIDER)) {
            return LocationManager.FUSED_PROVIDER;
        }
        boolean satellites = allowedExact() && phone.isProviderEnabled(LocationManager.GPS_PROVIDER);
        if (precise && satellites) {
            return LocationManager.GPS_PROVIDER;
        }
        if (phone.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
            return LocationManager.NETWORK_PROVIDER;
        }
        return satellites ? LocationManager.GPS_PROVIDER : null;
    }

    /** The source to wait for while all of them are turned off, or null on a phone that has none. */
    private String providerToWaitFor() {
        List<String> all = phone.getAllProviders();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && all.contains(LocationManager.FUSED_PROVIDER)) {
            return LocationManager.FUSED_PROVIDER;
        }
        if (allowedExact() && all.contains(LocationManager.GPS_PROVIDER)) {
            return LocationManager.GPS_PROVIDER;
        }
        return all.contains(LocationManager.NETWORK_PROVIDER) ? LocationManager.NETWORK_PROVIDER : null;
    }

    /** The place now, or one known already that is no older than the page takes. */
    private void now(ReadableMap value, Answer answer) {
        String provider = provider(value.getBoolean("precise"));
        if (provider == null) {
            answer.refuse("NotReadableError", TURNED_OFF);
            return;
        }
        Location known = phone.getLastKnownLocation(provider);
        if (known != null && ageOf(known) <= value.getDouble("maximumAge")) {
            answer.give(position(known));
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            phone.getCurrentLocation(provider, request(value.getBoolean("precise"), 0), null,
                    screen.activity().getMainExecutor(), (location) -> give(location, answer));
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            phone.getCurrentLocation(provider, null, screen.activity().getMainExecutor(),
                    (location) -> give(location, answer));
        } else {
            onceBeforeAndroid11(provider, answer);
        }
    }

    @SuppressWarnings("deprecation")
    private void onceBeforeAndroid11(String provider, Answer answer) {
        phone.requestSingleUpdate(provider, new Listener() {
            @Override
            public void onLocationChanged(Location location) {
                give(location, answer);
            }
        }, Looper.getMainLooper());
    }

    private void give(Location location, Answer answer) {
        if (location == null) {
            answer.refuse("NotReadableError", "the phone could not tell where it is.");
        } else {
            answer.give(position(location));
        }
    }

    /**
     * Tell the page of each new place, until it stops the watch. While the person has location turned off for the whole phone there
     * is none. The page hears that, and gets places once they turn it on.
     */
    private void watch(ReadableMap value, Answer answer) {
        String turnedOn = provider(value.getBoolean("precise"));
        String provider = turnedOn == null ? providerToWaitFor() : turnedOn;
        if (provider == null) {
            answer.refuse("NotReadableError", "this phone cannot tell where it is.");
            return;
        }
        int number = value.getInt("watch");
        stop(number);

        Watch watch = new Watch(number);
        watches.put(number, watch);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            phone.requestLocationUpdates(provider, request(value.getBoolean("precise"), WATCH_EVERY),
                    screen.activity().getMainExecutor(), watch);
        } else {
            phone.requestLocationUpdates(provider, WATCH_EVERY, 0, watch, Looper.getMainLooper());
        }
        answer.give(null);
        if (turnedOn == null) {
            // Not every Android says so of itself as a watch begins.
            watch.onProviderDisabled(provider);
        }
    }

    /** Tells the page what one of its watches finds. */
    private final class Watch extends Listener {

        private final int number;
        /** Whether the page has heard that location is turned off, since the last place. */
        private boolean saidOff = false;

        Watch(int number) {
            this.number = number;
        }

        @Override
        public void onLocationChanged(Location location) {
            saidOff = false;
            JavaOnlyMap event = new JavaOnlyMap();
            event.putInt("watch", number);
            event.putMap("position", position(location));
            screen.tell("location", event);
        }

        @Override
        public void onProviderDisabled(String provider) {
            if (saidOff) {
                return;
            }
            saidOff = true;
            JavaOnlyMap event = new JavaOnlyMap();
            event.putInt("watch", number);
            event.putString("problem", TURNED_OFF);
            screen.tell("location", event);
        }
    }

    private void stop(int number) {
        LocationListener watch = watches.remove(number);
        if (watch != null) {
            phone.removeUpdates(watch);
        }
    }

    /** How exact, and how often. From Android 12. */
    private static LocationRequest request(boolean precise, long every) {
        return new LocationRequest.Builder(every)
                .setQuality(precise ? LocationRequest.QUALITY_HIGH_ACCURACY : LocationRequest.QUALITY_BALANCED_POWER_ACCURACY)
                .build();
    }

    /** How long ago the phone was there, in milliseconds. */
    private static double ageOf(Location location) {
        return (SystemClock.elapsedRealtimeNanos() - location.getElapsedRealtimeNanos()) / 1e6;
    }

    /** A place as the web gives it. What the phone does not know is left out. */
    private static JavaOnlyMap position(Location location) {
        JavaOnlyMap position = new JavaOnlyMap();
        position.putDouble("latitude", location.getLatitude());
        position.putDouble("longitude", location.getLongitude());
        position.putDouble("accuracy", location.getAccuracy());
        position.putDouble("timestamp", location.getTime());
        if (location.hasAltitude()) {
            position.putDouble("altitude", location.getAltitude());
        }
        if (location.hasVerticalAccuracy()) {
            position.putDouble("altitudeAccuracy", location.getVerticalAccuracyMeters());
        }
        if (location.hasBearing()) {
            position.putDouble("heading", location.getBearing());
        }
        if (location.hasSpeed()) {
            position.putDouble("speed", location.getSpeed());
        }
        return position;
    }

    /** Hears of new places. Before Android 11, a listener had to have the rest of these too. */
    private abstract static class Listener implements LocationListener {
        @Override
        public void onStatusChanged(String provider, int status, Bundle extras) {}

        @Override
        public void onProviderEnabled(String provider) {}

        @Override
        public void onProviderDisabled(String provider) {}
    }
}
