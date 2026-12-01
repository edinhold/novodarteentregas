package com.duarteentregas.app;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.onesignal.Continue;
import com.onesignal.OneSignal;

@CapacitorPlugin(name = "PedidoAlerta")
public class PedidoAlertaPlugin extends Plugin {

    private static final int REQ_POST_NOTIFICATIONS = 9101;

    @PluginMethod
    public void pararToque(PluginCall call) {
        try {
            NotificationManager notificationManager =
                (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
            if (notificationManager != null) {
                notificationManager.cancelAll();
            }
        } catch (Exception ignored) {
        }
        call.resolve();
    }

    @PluginMethod
    public void registrarUsuario(PluginCall call) {
        String userId = call.getString("userId");
        String subscriptionId = null;
        boolean optedIn = false;
        boolean permission = false;

        try {
            if (userId != null && !userId.trim().isEmpty()) {
                OneSignal.login(userId.trim());
                OneSignal.getUser().addTag("role", "driver");
                OneSignal.getUser().addTag("profile_type", "motorista");
                OneSignal.getUser().addTag("is_driver", "true");
                OneSignal.getUser().addTag("driver_user_id", userId.trim());
            }
            OneSignal.getUser().getPushSubscription().optIn();
            subscriptionId = OneSignal.getUser().getPushSubscription().getId();
            optedIn = OneSignal.getUser().getPushSubscription().getOptedIn();
            permission = OneSignal.getNotifications().getPermission();
        } catch (Exception ignored) {
        }

        JSObject result = new JSObject();
        result.put("subscriptionId", subscriptionId != null ? subscriptionId : "");
        result.put("optedIn", optedIn);
        result.put("permission", permission);
        call.resolve(result);
    }

    @PluginMethod
    public void verificarPermissoesCriticas(PluginCall call) {
        Context context = getContext();
        Activity activity = getActivity();
        String packageName = context.getPackageName();

        boolean notificationsGranted = true;
        boolean batteryOptimizationIgnored = true;
        boolean canDrawOverlays = true;
        boolean canUseFullScreenIntent = true;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            notificationsGranted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED;

            if (!notificationsGranted && activity != null) {
                ActivityCompat.requestPermissions(
                    activity,
                    new String[]{Manifest.permission.POST_NOTIFICATIONS},
                    REQ_POST_NOTIFICATIONS
                );
                try {
                    OneSignal.getNotifications().requestPermission(true, Continue.none());
                } catch (Exception ignored) {
                }
            }
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            NotificationManager nm =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            canUseFullScreenIntent = nm == null || nm.canUseFullScreenIntent();
            if (!canUseFullScreenIntent) {
                try {
                    Intent fsiIntent = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT);
                    fsiIntent.setData(Uri.parse("package:" + packageName));
                    fsiIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    context.startActivity(fsiIntent);
                } catch (Exception ignored) {
                }
            }
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PowerManager powerManager = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
            batteryOptimizationIgnored =
                powerManager == null || powerManager.isIgnoringBatteryOptimizations(packageName);

            canDrawOverlays = Settings.canDrawOverlays(context);

            if (!batteryOptimizationIgnored) {
                try {
                    Intent batteryIntent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                    batteryIntent.setData(Uri.parse("package:" + packageName));
                    batteryIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    context.startActivity(batteryIntent);
                } catch (Exception ignored) {
                }
            } else if (!canDrawOverlays) {
                try {
                    Intent overlayIntent = new Intent(
                        Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                        Uri.parse("package:" + packageName)
                    );
                    overlayIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    context.startActivity(overlayIntent);
                } catch (Exception ignored) {
                }
            }
        }

        JSObject result = new JSObject();
        result.put("notificationsGranted", notificationsGranted);
        result.put("canUseFullScreenIntent", canUseFullScreenIntent);
        result.put("batteryOptimizationIgnored", batteryOptimizationIgnored);
        result.put("canDrawOverlays", canDrawOverlays);
        call.resolve(result);
    }
}
