import { Capacitor, registerPlugin } from "@capacitor/core";

interface PedidoAlertaPlugin {
  pararToque(): Promise<void>;
  verificarPermissoesCriticas(): Promise<{
    batteryOptimizationIgnored: boolean;
    canDrawOverlays: boolean;
  }>;
}

const PedidoAlerta = registerPlugin<PedidoAlertaPlugin>("PedidoAlerta");

export async function verificarPermissoesCriticasAlerta(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await PedidoAlerta.verificarPermissoesCriticas();
  } catch {
    // Execução silenciosa
  }
}

export async function pararToqueAlerta(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await PedidoAlerta.pararToque();
  } catch {
    // Execução silenciosa
  }
}
