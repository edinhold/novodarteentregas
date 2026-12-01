package com.duarteentregas.app;

import android.app.Application;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;

import com.onesignal.OneSignal;

import org.json.JSONObject;

public class DuarteApplication extends Application {

    public static final String ONESIGNAL_APP_ID = "4f68f47f-63ee-4326-8f98-e63514f2b154";

    @Override
    public void onCreate() {
        super.onCreate();
        ensureAlertChannel();
        try {
            OneSignal.initWithContext(this, ONESIGNAL_APP_ID);
            OneSignal.getNotifications().addClickListener(event -> {
                try {
                    NotificationManager nm =
                        (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                    if (nm != null) {
                        nm.cancelAll();
                    }
                    Intent launchIntent = new Intent(this, MainActivity.class);
                    launchIntent.setFlags(
                        Intent.FLAG_ACTIVITY_NEW_TASK
                            | Intent.FLAG_ACTIVITY_CLEAR_TOP
                            | Intent.FLAG_ACTIVITY_SINGLE_TOP
                    );
                    JSONObject data = event.getNotification().getAdditionalData();
                    if (data != null && data.has("pedido_id")) {
                        launchIntent.putExtra("pedido_id", data.optString("pedido_id"));
                    }
                    startActivity(launchIntent);
                } catch (Exception ignored) {
                }
            });
        } catch (Exception ignored) {
        }
    }

    private void ensureAlertChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        try {
            NotificationManager nm =
                (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) {
                return;
            }
            Uri soundUri = Uri.parse(
                ContentResolver.SCHEME_ANDROID_RESOURCE
                    + "://"
                    + getPackageName()
                    + "/"
                    + R.raw.toque_pedido
            );
            NotificationChannel channel = new NotificationChannel(
                PedidoNotificationExtension.CHANNEL_ID,
                "Novos Pedidos (Alerta Contínuo)",
                NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("Alertas sonoros contínuos de novos chamados de entrega");
            channel.setBypassDnd(true);
            channel.enableVibration(true);
            channel.setVibrationPattern(new long[]{0, 600, 300, 600, 300, 800});
            channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);

            AudioAttributes audioAttributes = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();
            channel.setSound(soundUri, audioAttributes);

            nm.createNotificationChannel(channel);
        } catch (Exception ignored) {
        }
    }
}
