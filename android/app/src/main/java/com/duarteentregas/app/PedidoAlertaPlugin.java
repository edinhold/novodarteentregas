package com.duarteentregas.app;

import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "PedidoAlerta")
public class PedidoAlertaPlugin extends Plugin {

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
    public void verificarPermissoesCriticas(PluginCall call) {
        Context context = getContext();
        String packageName = context.getPackageName();

        boolean batteryOptimizationIgnored = true;
        boolean canDrawOverlays = true;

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
        result.put("batteryOptimizationIgnored", batteryOptimizationIgnored);
        result.put("canDrawOverlays", canDrawOverlays);
        call.resolve(result);
    }
}
