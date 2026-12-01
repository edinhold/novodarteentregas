package com.duarteentregas.app;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;

import com.onesignal.notifications.INotification;
import com.onesignal.notifications.INotificationReceivedEvent;
import com.onesignal.notifications.INotificationServiceExtension;

import org.json.JSONObject;

public class PedidoNotificationExtension implements INotificationServiceExtension {

    public static final String CHANNEL_ID = "427c58c3-215f-491b-8fbe-8a5c8f94ebe2";
    private static final int PEDIDO_NOTIFICATION_ID = 9001;
    private static final long WAKE_LOCK_TIMEOUT_MS = 15_000L;

    @Override
    public void onNotificationReceived(@NonNull INotificationReceivedEvent event) {
        Context context = event.getContext();
        INotification notification = event.getNotification();

        if (!isNovoPedidoNotification(notification)) {
            return;
        }

        wakeScreen(context);

        NotificationManager notificationManager =
            (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (notificationManager == null) {
            return;
        }

        Uri soundUri = Uri.parse(
            ContentResolver.SCHEME_ANDROID_RESOURCE
                + "://"
                + context.getPackageName()
                + "/"
                + R.raw.toque_pedido
        );

        ensureAlertChannel(notificationManager, soundUri);

        Intent fullScreenIntent = new Intent(context, MainActivity.class);
        fullScreenIntent.setFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
                | Intent.FLAG_ACTIVITY_SINGLE_TOP
        );

        JSONObject additionalData = notification.getAdditionalData();
        if (additionalData != null && additionalData.has("pedido_id")) {
            fullScreenIntent.putExtra("pedido_id", additionalData.optString("pedido_id"));
        }

        int pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            pendingFlags |= PendingIntent.FLAG_IMMUTABLE;
        }

        PendingIntent fullScreenPendingIntent = PendingIntent.getActivity(
            context,
            PEDIDO_NOTIFICATION_ID,
            fullScreenIntent,
            pendingFlags
        );

        String title = notification.getTitle();
        if (title == null || title.trim().isEmpty()) {
            title = "Novo pedido disponível!";
        }
        String body = notification.getBody();
        if (body == null || body.trim().isEmpty()) {
            body = "Toque para abrir e aceitar o chamado.";
        }

        long[] vibrationPattern = new long[]{0, 600, 300, 600, 300, 800};

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(context.getApplicationInfo().icon)
            .setContentTitle(title)
            .setContentText(body)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setSound(soundUri)
            .setVibrate(vibrationPattern)
            .setAutoCancel(true)
            .setOngoing(true)
            .setContentIntent(fullScreenPendingIntent)
            .setFullScreenIntent(fullScreenPendingIntent, true)
            .addAction(0, "Abrir e Aceitar", fullScreenPendingIntent);

        Notification builtNotification = builder.build();
        builtNotification.flags |= Notification.FLAG_INSISTENT;

        event.preventDefault();
        notificationManager.notify(PEDIDO_NOTIFICATION_ID, builtNotification);
    }

    private boolean isNovoPedidoNotification(INotification notification) {
        JSONObject additionalData = notification.getAdditionalData();
        if (additionalData != null && "novo_pedido".equals(additionalData.optString("tipo"))) {
            return true;
        }

        String rawPayload = notification.getRawPayload();
        return rawPayload != null && rawPayload.contains(CHANNEL_ID);
    }

    @SuppressLint("WakelockTimeout")
    private void wakeScreen(Context context) {
        try {
            PowerManager powerManager = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
            if (powerManager == null) {
                return;
            }
            @SuppressWarnings("deprecation")
            int flags = PowerManager.FULL_WAKE_LOCK
                | PowerManager.ACQUIRE_CAUSES_WAKEUP
                | PowerManager.ON_AFTER_RELEASE;
            PowerManager.WakeLock wakeLock = powerManager.newWakeLock(
                flags,
                context.getPackageName() + ":PedidoAlertWakeLock"
            );
            wakeLock.setReferenceCounted(false);
            wakeLock.acquire(WAKE_LOCK_TIMEOUT_MS);
        } catch (Exception ignored) {
        }
    }

    private void ensureAlertChannel(NotificationManager notificationManager, Uri soundUri) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }

        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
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

        notificationManager.createNotificationChannel(channel);
    }
}
