package dev.auwla.host;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

/**
 * Says to Android that the app goes on for the person while it is hidden, and to the person what it does (`HiddenLocationApi`). It
 * does nothing else: as long as it is there, Android gives the app the phone's place and the network, and does not end it.
 */
public final class HiddenLocationService extends Service {

    /** What to show the person. */
    static final String TEXT = "dev.auwla.text";

    private static final String CHANNEL = "location-hidden";
    private static final int NOTIFICATION = 1;

    @Override
    public int onStartCommand(Intent intent, int flags, int start) {
        getSystemService(NotificationManager.class).createNotificationChannel(
                new NotificationChannel(CHANNEL, "Location while the app is hidden", NotificationManager.IMPORTANCE_LOW));

        PendingIntent press = PendingIntent.getActivity(this, 0, AppScreen.opening(this, null),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        String text = intent.getStringExtra(TEXT);
        Notification.Builder notification = new Notification.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(text)
                .setStyle(new Notification.BigTextStyle().setBigContentTitle(text))
                .setCategory(Notification.CATEGORY_SERVICE)
                .setContentIntent(press)
                .setOngoing(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            // Android would wait ten seconds, in case it is over by then.
            notification.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        }

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION, notification.build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            } else {
                startForeground(NOTIFICATION, notification.build());
            }
        } catch (RuntimeException error) {
            // The app was left in the moment it began, or the person took the permission away.
            Log.w("Auwla", "The app cannot know where the phone is while it is hidden: " + error.getMessage());
            stopSelf();
        }
        // The page it works for is gone when Android has ended the app, so there is nothing to start again.
        return START_NOT_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
