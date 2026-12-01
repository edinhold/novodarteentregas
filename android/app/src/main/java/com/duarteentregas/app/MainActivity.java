package com.duarteentregas.app;

import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PedidoAlertaPlugin.class);
        super.onCreate(savedInstanceState);
        handlePedidoIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handlePedidoIntent(intent);
    }

    private void handlePedidoIntent(Intent intent) {
        if (intent == null) {
            return;
        }
        String pedidoId = intent.getStringExtra("pedido_id");
        if ((pedidoId == null || pedidoId.trim().isEmpty()) && intent.getData() != null) {
            Uri data = intent.getData();
            pedidoId = data.getQueryParameter("pedido");
        }
        if (pedidoId == null || pedidoId.trim().isEmpty()) {
            return;
        }

        try {
            NotificationManager nm =
                (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.cancelAll();
            }
        } catch (Exception ignored) {
        }

        final String safeId = pedidoId.trim().replaceAll("[^a-zA-Z0-9_-]", "");
        if (safeId.isEmpty()) {
            return;
        }

        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView webView = getBridge().getWebView();
            webView.postDelayed(() -> {
                try {
                    String js = "if (window.location && window.location.pathname !== '/entregador') { window.location.href = '/entregador?pedido=" + safeId + "'; } else if (window.location) { window.location.search = '?pedido=" + safeId + "'; }";
                    webView.evaluateJavascript(js, null);
                } catch (Exception ignored) {
                }
            }, 600);
        }
    }
}
