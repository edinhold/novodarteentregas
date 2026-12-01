import { Capacitor, registerPlugin } from "@capacitor/core";

interface PedidoAlertaPlugin {
  pararToque(): Promise<void>;
  registrarUsuario(options: { userId: string }): Promise<{
    subscriptionId: string;
    optedIn: boolean;
    permission: boolean;
  }>;
  verificarPermissoesCriticas(): Promise<{
    notificationsGranted: boolean;
    canUseFullScreenIntent: boolean;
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

export async function registrarUsuarioAlertaNativo(userId: string): Promise<{
  subscriptionId: string;
  optedIn: boolean;
  permission: boolean;
} | null> {
  if (!Capacitor.isNativePlatform() || !userId) return null;
  try {
    return await PedidoAlerta.registrarUsuario({ userId });
  } catch {
    return null;
  }
}
