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
import java.util.Map;

/**
 * Where the phone is: the page's `navigator.geolocation` (`apis/location/page.ts`). It uses Android's
 * own location service, so it works on phones without Google's too.
 */
@SuppressLint("MissingPermission") // Each use comes after the person has allowed it (`whenAllowed`).
final class LocationApi implements NativeApi {

    /** The least time between two places while watching, in milliseconds. */
    private static final long WATCH_EVERY = 1000;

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
                whenAllowed(value, answer, (provider) -> answer.give(null));
                break;
            case "now":
                whenAllowed(value, answer, (provider) -> now(value, provider, answer));
                break;
            case "watch":
                whenAllowed(value, answer, (provider) -> watch(value, provider, answer));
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

    /** What to do with the source of places to use. */
    private interface Use {
        void with(String provider);
    }

    /** Ask the person first, when they have not said yet, and find out where places come from. */
    private void whenAllowed(ReadableMap value, Answer answer, Use use) {
        boolean precise = value.getBoolean("precise");
        Runnable go = () -> {
            if (!allowed()) {
                answer.refuse("NotAllowedError", "the person did not allow the app to know where they are.");
                return;
            }
            String provider = provider(precise);
            if (provider == null) {
                answer.refuse("NotReadableError", "location is turned off on this phone.");
                return;
            }
            use.with(provider);
        };

        if (allowed()) {
            go.run();
        } else {
            // Android wants both asked for together when the exact place is wanted. The person may
            // still give only the rough one, which does.
            screen.ask("location", precise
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

    /** The place now, or one known already that is no older than the page takes. */
    private void now(ReadableMap value, String provider, Answer answer) {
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

    /** Tell the page of each new place, until it stops the watch. */
    private void watch(ReadableMap value, String provider, Answer answer) {
        int number = value.getInt("watch");
        stop(number);

        LocationListener watch = new Listener() {
            @Override
            public void onLocationChanged(Location location) {
                JavaOnlyMap event = new JavaOnlyMap();
                event.putInt("watch", number);
                event.putMap("position", position(location));
                screen.tell("location", event);
            }
        };
        watches.put(number, watch);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            phone.requestLocationUpdates(provider, request(value.getBoolean("precise"), WATCH_EVERY),
                    screen.activity().getMainExecutor(), watch);
        } else {
            phone.requestLocationUpdates(provider, WATCH_EVERY, 0, watch, Looper.getMainLooper());
        }
        answer.give(null);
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
