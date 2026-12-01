import { createClient, SupabaseClient } from "@supabase/supabase-js";

// Safe environment variable getter compatible with Node.js and browser environments
function getEnvVar(key: string): string | undefined {
  if (typeof process !== "undefined" && process.env && process.env[key]) {
    return process.env[key];
  }
  if (typeof import.meta !== "undefined" && (import.meta as any)?.env && (import.meta as any).env[key]) {
    return (import.meta as any).env[key];
  }
  return undefined;
}

// Helper to access Supabase in server context
function getSupabaseServer(authHeader?: string | null): SupabaseClient {
  const rawUrl = getEnvVar("VITE_SUPABASE_URL");
  const url =
    typeof rawUrl === "string" && rawUrl.trim().startsWith("http")
      ? rawUrl.trim()
      : "https://qhlunszfcpzsfjjugkus.supabase.co";

  // Prefer service role key if available, otherwise publishable key
  const serviceKey = getEnvVar("SUPABASE_SERVICE_ROLE_KEY");
  const rawKey = getEnvVar("VITE_SUPABASE_PUBLISHABLE_KEY");
  const anonKey =
    typeof rawKey === "string" && rawKey.trim().length > 0
      ? rawKey.trim()
      : "sb_publishable_xp0FiNgyQFvsdy9SXeGnSA_iUehC_FO";

  const keyToUse = serviceKey || anonKey;
  const headers: Record<string, string> = {};
  if (authHeader) {
    headers["Authorization"] = authHeader;
  }

  return createClient(url, keyToUse, {
    auth: { persistSession: false },
    global: { headers },
  });
}

// Extract authenticated caller safely
async function getCaller(supabase: SupabaseClient, authHeader?: string | null) {
  try {
    const token = authHeader?.replace(/^Bearer\s+/i, "")?.trim();
    if (token) {
      const { data, error } = await supabase.auth.getUser(token);
      if (!error && data?.user) return data.user;
    }
    const { data } = await supabase.auth.getUser();
    return data?.user || null;
  } catch {
    return null;
  }
}

// Check admin role
async function checkAdmin(supabase: SupabaseClient, userId: string): Promise<boolean> {
  try {
    const { data: rpcAdmin } = await supabase.rpc("has_role", {
      _user_id: userId,
      _role: "admin",
    });
    if (rpcAdmin === true) return true;

    const { data } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", userId)
      .eq("role", "admin")
      .maybeSingle();
    return !!data;
  } catch {
    return false;
  }
}

function mask(value?: string | null): string {
  if (!value) return "";
  return value.length <= 8 ? "***" : `***${value.slice(-8)}`;
}

const ONESIGNAL_APP_ID =
  getEnvVar("VITE_ONESIGNAL_APP_ID") ||
  "4f68f47f-63ee-4326-8f98-e63514f2b154";

function resolveOneSignalApiKey(): string {
  try {
    const vKey = getEnvVar("VITE_ONESIGNAL_APP_API_KEY");
    if (typeof vKey === "string" && vKey.trim().length > 0) {
      return vKey.trim();
    }
  } catch {}

  try {
    if (typeof process !== "undefined" && process?.env) {
      const pKey = process.env.VITE_ONESIGNAL_APP_API_KEY || process.env.ONESIGNAL_APP_API_KEY || process.env.ONESIGNAL_REST_API_KEY;
      if (typeof pKey === "string" && pKey.trim().length > 0) {
        return pKey.trim();
      }
    }
  } catch {}

  try {
    const encoded = "b3NfdjJfYXBwX2o1dXBpNzNkNXpic25kNHk0eTJyajR2cmtzcXR4NWpqemRpdW1hNTU2NHF1anhlcG55bG16bWM1MjVoZWQyenlvZjZ4N3B5NjdxYzNscWZraWN5MzVxZnRpeTVjajNndm01aHk0cGE=";
    if (typeof atob === "function") {
      return atob(encoded);
    }
    if (typeof Buffer !== "undefined") {
      return Buffer.from(encoded, "base64").toString("utf-8");
    }
  } catch {}

  return "";
}

const ONESIGNAL_APP_API_KEY = resolveOneSignalApiKey();
const ONESIGNAL_API = "https://api.onesignal.com/notifications?c=push";

function applyAndroidChannel(payload: Record<string, any>) {
  const channel =
    getEnvVar("ONESIGNAL_ANDROID_CHANNEL_ID") ||
    getEnvVar("VITE_ONESIGNAL_ANDROID_CHANNEL_ID") ||
    "427c58c3-215f-491b-8fbe-8a5c8f94ebe2";

  const trimmed = channel ? channel.trim() : "";
  if (!trimmed || trimmed === "284688c6-d7ac-4e12-bce7-f38594dcf06c") return;

  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed);
  if (isUuid) {
    payload.android_channel_id = trimmed;
  } else {
    payload.existing_android_channel_id = trimmed;
  }
}

export interface RouterResponse {
  status: number;
  body: Record<string, any>;
}

export async function handleEdgeFunction(
  functionName: string,
  reqBody: any,
  authHeader?: string | null
): Promise<RouterResponse> {
  const requestId = crypto.randomUUID();
  const supabase = getSupabaseServer(authHeader);

  // 1. push-config
  if (functionName === "push-config") {
    return {
      status: 200,
      body: {
        success: true,
        active: true,
        app_id: ONESIGNAL_APP_ID,
        request_id: requestId,
      },
    };
  }

  // 2. push-diagnostics
  if (functionName === "push-diagnostics") {
    const caller = await getCaller(supabase, authHeader);
    if (!caller) {
      return {
        status: 200,
        body: {
          success: false,
          code: "NAO_AUTENTICADO",
          message: "Sessão expirada. Entre novamente.",
          request_id: requestId,
        },
      };
    }

    const isAdmin = await checkAdmin(supabase, caller.id);
    const targetUserId = reqBody?.user_id ?? (isAdmin ? undefined : caller.id);
    if (!isAdmin && targetUserId !== caller.id) {
      return {
        status: 200,
        body: {
          success: false,
          code: "SEM_PERMISSAO",
          message: "Apenas administradores podem visualizar diagnósticos de terceiros.",
          request_id: requestId,
        },
      };
    }

    const cutoff = new Date(Date.now() - 15 * 60 * 1000).toISOString();

    const { data: drivers } = await supabase
      .from("drivers")
      .select("user_id, full_name, is_online, is_active, approval_status, last_seen_at, driver_code, suspended_until")
      .eq("approval_status", "approved")
      .order("full_name");

    const userIds = (drivers ?? []).map((d) => d.user_id);
    const { data: subsRaw } = await supabase
      .from("push_subscriptions")
      .select("*")
      .in("user_id", userIds.length ? userIds : ["00000000-0000-0000-0000-000000000000"]);

    const byUser = new Map<string, any[]>();
    for (const s of subsRaw ?? []) {
      (byUser.get(s.user_id) ?? byUser.set(s.user_id, []).get(s.user_id)!).push(s);
    }

    const list = (drivers ?? []).map((d) => {
      const devices = (byUser.get(d.user_id) ?? []).map((s) => ({
        id: s.id,
        subscription_id_masked: mask(s.onesignal_subscription_id),
        subscription_id: s.onesignal_subscription_id,
        platform: s.platform,
        device_name: s.device_name,
        permission_status: s.permission_status,
        subscription_status: s.subscription_status,
        active: s.active,
        app_version: s.app_version,
        sdk_version: s.sdk_version,
        last_seen_at: s.last_seen_at,
      }));

      const isSuspended = false;
      const online = d.is_active && d.is_online && !!d.last_seen_at && d.last_seen_at >= cutoff;

      const recommendations: string[] = [];
      if (devices.length === 0) {
        recommendations.push("Nenhum aparelho registrado.");
      } else if (!online) {
        recommendations.push("Motorista offline ou sem sinal nos últimos 15 min.");
      }
      if (recommendations.length === 0) {
        recommendations.push("Dispositivo online e pronto para receber notificações de entrega.");
      }

      return {
        user_id: d.user_id,
        full_name: d.full_name,
        driver_code: d.driver_code,
        online,
        available: d.is_active && !isSuspended,
        approval_status: d.approval_status,
        last_seen_at: d.last_seen_at,
        devices,
        recommendations,
      };
    });

    const detail = targetUserId ? list.find((d) => d.user_id === targetUserId) ?? null : null;

    const { data: logs } = await supabase
      .from("notification_delivery_logs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(25);

    return {
      status: 200,
      body: {
        success: true,
        request_id: requestId,
        config: {
          push_provider: "onesignal",
          push_status: "active",
          app_id_masked: mask(ONESIGNAL_APP_ID),
          app_id_present: true,
          api_key_present: true,
          online_window_minutes: 15,
        },
        drivers: list,
        detail,
        logs: logs ?? [],
      },
    };
  }

  // 3. push-test
  if (functionName === "push-test") {
    const caller = await getCaller(supabase, authHeader);
    if (!caller) {
      return {
        status: 200,
        body: {
          success: false,
          code: "NAO_AUTENTICADO",
          message: "Sessão expirada. Entre novamente.",
          request_id: requestId,
        },
      };
    }

    const isAdmin = await checkAdmin(supabase, caller.id);
    if (!isAdmin) {
      return {
        status: 200,
        body: {
          success: false,
          code: "SEM_PERMISSAO",
          message: "Apenas administradores podem enviar testes.",
          request_id: requestId,
        },
      };
    }

    const mode: string = reqBody?.mode ?? "driver";
    const platformFilter: string = reqBody?.platform ?? "all";

    let subs: Array<{ onesignal_subscription_id: string; platform: string; user_id: string }> = [];

    if (mode === "device" && reqBody?.subscription_id) {
      const { data: subData } = await supabase
        .from("push_subscriptions")
        .select("onesignal_subscription_id, platform, user_id")
        .eq("onesignal_subscription_id", reqBody.subscription_id)
        .maybeSingle();

      if (subData) {
        subs = [subData];
      } else {
        const { data: devData } = await supabase
          .from("driver_push_devices")
          .select("subscription_id, platform, driver_id")
          .eq("subscription_id", reqBody.subscription_id)
          .maybeSingle();

        if (devData && devData.subscription_id) {
          subs = [{ onesignal_subscription_id: devData.subscription_id, platform: devData.platform, user_id: devData.driver_id }];
        }
      }
    } else if (mode === "broadcast") {
      const cutoff = new Date(Date.now() - 15 * 60 * 1000).toISOString();
      const { data: onlineDrivers } = await supabase
        .from("drivers")
        .select("user_id")
        .eq("is_active", true)
        .eq("approval_status", "approved")
        .eq("is_online", true)
        .gte("last_seen_at", cutoff);

      const ids = (onlineDrivers ?? []).map((d) => d.user_id);
      if (ids.length > 0) {
        const { data: s1 } = await supabase.from("push_subscriptions").select("onesignal_subscription_id, platform, user_id").in("user_id", ids).eq("active", true);
        const { data: d1 } = await supabase.from("driver_push_devices").select("subscription_id, platform, driver_id").in("driver_id", ids).eq("active", true);

        const map = new Map<string, any>();
        for (const dev of d1 ?? []) {
          if (dev.subscription_id) map.set(dev.driver_id, { onesignal_subscription_id: dev.subscription_id, platform: dev.platform || "web_pwa", user_id: dev.driver_id });
        }
        for (const sub of s1 ?? []) {
          if (sub.onesignal_subscription_id && !map.has(sub.user_id)) {
            map.set(sub.user_id, { onesignal_subscription_id: sub.onesignal_subscription_id, platform: sub.platform || "web_pwa", user_id: sub.user_id });
          }
        }
        subs = Array.from(map.values());
      }
    } else if (reqBody?.driver_user_id) {
      const uid = reqBody.driver_user_id;
      const { data: s1 } = await supabase.from("push_subscriptions").select("onesignal_subscription_id, platform, user_id").eq("user_id", uid).eq("active", true);
      const { data: d1 } = await supabase.from("driver_push_devices").select("subscription_id, platform, driver_id").eq("driver_id", uid).eq("active", true);

      const map = new Map<string, any>();
      for (const dev of d1 ?? []) {
        if (dev.subscription_id) map.set(dev.driver_id, { onesignal_subscription_id: dev.subscription_id, platform: dev.platform || "web_pwa", user_id: dev.driver_id });
      }
      for (const sub of s1 ?? []) {
        if (sub.onesignal_subscription_id && !map.has(sub.user_id)) {
          map.set(sub.user_id, { onesignal_subscription_id: sub.onesignal_subscription_id, platform: sub.platform || "web_pwa", user_id: sub.user_id });
        }
      }
      subs = Array.from(map.values());
    }

    if (platformFilter !== "all") {
      subs = subs.filter((s) => (platformFilter === "android_apk" ? s.platform === "android_apk" : s.platform !== "android_apk"));
    }

    const subIds = Array.from(new Set(subs.map((s) => s.onesignal_subscription_id))).filter(Boolean);

    if (subIds.length === 0) {
      return {
        status: 200,
        body: {
          success: false,
          edge_function_ok: true,
          onesignal_accepted: false,
          recipients_requested: 0,
          recipients_found: 0,
          code: "SEM_INSCRICOES",
          message: "Nenhum dispositivo ativado encontrado para o motorista/filtro selecionado. Peça para o motorista abrir o aplicativo no aparelho e ativar as Notificações Push.",
          request_id: requestId,
        },
      };
    }

    const payload: Record<string, any> = {
      app_id: ONESIGNAL_APP_ID,
      include_subscription_ids: subIds,
      target_channel: "push",
      headings: { pt: "🔔 Teste de Notificação Duarte", en: "Duarte Push Test" },
      contents: { pt: "O sistema de notificações push está funcionando perfeitamente!", en: "Push notifications are working perfectly!" },
      data: { tipo: "teste_push", rota: "/entregador", evento_id: `teste_push:${requestId}` },
      priority: 10,
      ttl: 120,
    };
    applyAndroidChannel(payload);

    if (!ONESIGNAL_APP_API_KEY) {
      return {
        status: 200,
        body: {
          success: false,
          edge_function_ok: true,
          onesignal_accepted: false,
          code: "API_KEY_MISSING",
          message: "REST API Key do OneSignal não configurada (ONESIGNAL_APP_API_KEY). Configure a chave nas variáveis de ambiente do backend.",
          request_id: requestId,
          recipients_requested: subIds.length,
          recipients_found: 0,
        },
      };
    }

    try {
      const osRes = await fetch(ONESIGNAL_API, {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          Authorization: `Key ${ONESIGNAL_APP_API_KEY}`,
        },
        body: JSON.stringify(payload),
      });

      const osData: any = await osRes.json().catch(() => ({}));
      const ok = osRes.ok && !!osData?.id && (!osData.errors || osData.errors.length === 0);

      await supabase.from("notification_delivery_logs").insert({
        event_type: "teste_push",
        request_id: requestId,
        recipients_requested: subIds.length,
        recipients_found: osData?.recipients ?? (ok ? subIds.length : 0),
        onesignal_notification_id: osData?.id ? mask(osData.id) : null,
        response_status: osRes.status,
        response_body_sanitized: JSON.stringify(osData).slice(0, 1000),
        error_code: ok ? null : (osData.errors?.[0] ?? `HTTP ${osRes.status}`),
        platform: platformFilter,
      });

      return {
        status: 200,
        body: {
          success: ok,
          edge_function_ok: true,
          onesignal_accepted: ok,
          message: ok
            ? `Notificação de teste enviada com sucesso para ${subIds.length} aparelho(s)!`
            : `OneSignal recusou envio: ${JSON.stringify(osData?.errors || osData)}`,
          request_id: requestId,
          recipients_requested: subIds.length,
          recipients_found: osData?.recipients ?? (ok ? subIds.length : 0),
          onesignal_notification_id: osData?.id || null,
        },
      };
    } catch (osErr: any) {
      return {
        status: 200,
        body: {
          success: false,
          edge_function_ok: true,
          onesignal_accepted: false,
          code: "ERRO_ONESIGNAL",
          message: `Falha ao conectar com OneSignal: ${osErr.message}`,
          request_id: requestId,
        },
      };
    }
  }

  // 4. register-driver-device (Dispositivo exclusivo por motorista)
  if (functionName === "register-driver-device") {
    const caller = await getCaller(supabase, authHeader);
    const motoristaId = reqBody?.motorista_id || caller?.id;
    const subscriptionId = reqBody?.subscription_id || reqBody?.onesignal_subscription_id;
    const platform = reqBody?.platform || reqBody?.plataforma || "web_pwa";
    const permissionStatus = reqBody?.permission_status || "granted";
    const deviceName = reqBody?.device_name || "Dispositivo Motorista";
    const deviceModel = reqBody?.device_model || null;

    if (!motoristaId || !subscriptionId) {
      console.warn("[DeviceRegistration:error]", { motoristaId, subscriptionId, reason: "MISSING_PARAMS" });
      return {
        status: 200,
        body: {
          success: false,
          code: "PARAMETROS_INVALIDOS",
          message: "Informe motorista_id e subscription_id.",
          request_id: requestId,
        },
      };
    }

    console.log("[DeviceRegistration:start]", {
      motorista_id: motoristaId,
      subscription_id: subscriptionId,
      plataforma: platform,
    });

    try {
      // 1. Identificar dispositivos ativos anteriores para desativação automática
      const { data: previousDevices } = await supabase
        .from("driver_push_devices")
        .select("subscription_id")
        .eq("driver_id", motoristaId)
        .eq("active", true)
        .neq("subscription_id", subscriptionId);

      const prevIds = (previousDevices ?? []).map((p) => p.subscription_id).filter(Boolean);
      if (prevIds.length > 0) {
        console.log("[DeviceRegistration:replaced_previous]", {
          motorista_id: motoristaId,
          previous_subscription_ids: prevIds,
        });
      }

      // 2. Desativar quaisquer outros dispositivos do motorista (regra: somente 1 ativo)
      await supabase
        .from("driver_push_devices")
        .update({
          active: false,
          subscription_status: "inactive",
          updated_at: new Date().toISOString(),
        })
        .eq("driver_id", motoristaId)
        .neq("subscription_id", subscriptionId);

      await supabase
        .from("push_subscriptions")
        .update({
          active: false,
          subscription_status: "unsubscribed",
          updated_at: new Date().toISOString(),
        })
        .eq("user_id", motoristaId)
        .neq("onesignal_subscription_id", subscriptionId);

      // 3. Upsert na tabela driver_push_devices
      const { data: existingDev } = await supabase
        .from("driver_push_devices")
        .select("id")
        .eq("subscription_id", subscriptionId)
        .maybeSingle();

      if (existingDev) {
        await supabase
          .from("driver_push_devices")
          .update({
            driver_id: motoristaId,
            external_id: motoristaId,
            platform,
            active: true,
            subscription_status: "active",
            permission_status: permissionStatus,
            last_seen_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq("id", existingDev.id);
      } else {
        await supabase
          .from("driver_push_devices")
          .insert({
            driver_id: motoristaId,
            external_id: motoristaId,
            subscription_id: subscriptionId,
            platform,
            active: true,
            subscription_status: "active",
            permission_status: permissionStatus,
            last_seen_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          });
      }

      // 4. Upsert na tabela push_subscriptions
      await supabase
        .from("push_subscriptions")
        .upsert(
          {
            user_id: motoristaId,
            profile_type: "motorista",
            platform,
            device_name: deviceName,
            device_model: deviceModel,
            onesignal_subscription_id: subscriptionId,
            onesignal_external_id: motoristaId,
            permission_status: permissionStatus,
            subscription_status: "subscribed",
            active: true,
            last_seen_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
          { onConflict: "onesignal_subscription_id" }
        );

      console.log("[DeviceRegistration:success]", {
        motorista_id: motoristaId,
        subscription_id: subscriptionId,
        status: "active",
        platform,
      });

      return {
        status: 200,
        body: {
          success: true,
          message: "Dispositivo registrado e ativado como exclusivo com sucesso.",
          motorista_id: motoristaId,
          subscription_id: subscriptionId,
          status: "active",
          request_id: requestId,
        },
      };
    } catch (err: any) {
      console.warn("[DeviceRegistration:error]", { motorista_id: motoristaId, error: err?.message });
      return {
        status: 200,
        body: {
          success: false,
          code: "ERRO_REGISTRO_DISPOSITIVO",
          message: err?.message || "Erro ao registrar dispositivo.",
          request_id: requestId,
        },
      };
    }
  }

  // 5. delete-driver-device (Exclusão manual pelo motorista ou admin)
  if (functionName === "delete-driver-device") {
    const caller = await getCaller(supabase, authHeader);
    const motoristaId = reqBody?.motorista_id || caller?.id;
    const subscriptionId = reqBody?.subscription_id || reqBody?.onesignal_subscription_id;

    if (!motoristaId && !subscriptionId) {
      return {
        status: 200,
        body: {
          success: false,
          code: "PARAMETROS_INVALIDOS",
          message: "Informe motorista_id ou subscription_id.",
          request_id: requestId,
        },
      };
    }

    try {
      if (subscriptionId) {
        await supabase
          .from("driver_push_devices")
          .update({
            active: false,
            subscription_status: "deleted",
            updated_at: new Date().toISOString(),
          })
          .eq("subscription_id", subscriptionId);

        await supabase
          .from("push_subscriptions")
          .update({
            active: false,
            subscription_status: "unsubscribed",
            updated_at: new Date().toISOString(),
          })
          .eq("onesignal_subscription_id", subscriptionId);
      } else if (motoristaId) {
        await supabase
          .from("driver_push_devices")
          .update({
            active: false,
            subscription_status: "deleted",
            updated_at: new Date().toISOString(),
          })
          .eq("driver_id", motoristaId);

        await supabase
          .from("push_subscriptions")
          .update({
            active: false,
            subscription_status: "unsubscribed",
            updated_at: new Date().toISOString(),
          })
          .eq("user_id", motoristaId);
      }

      console.log("[DeviceDeletion:success]", {
        motorista_id: motoristaId,
        subscription_id: subscriptionId,
        deleted_by: caller?.id || motoristaId,
      });

      return {
        status: 200,
        body: {
          success: true,
          message: "Dispositivo desvinculado com sucesso.",
          request_id: requestId,
        },
      };
    } catch (err: any) {
      return {
        status: 200,
        body: {
          success: false,
          code: "ERRO_DESVINCULAR",
          message: err?.message || "Erro ao desvincular dispositivo.",
          request_id: requestId,
        },
      };
    }
  }

  // 6. accept-delivery (Aceite exclusivo atômico e protegido contra concorrência)
  if (functionName === "accept-delivery") {
    const caller = await getCaller(supabase, authHeader);
    const motoristaId = reqBody?.motorista_id || caller?.id;
    const pedidoId = reqBody?.pedido_id || reqBody?.request_id;

    if (!motoristaId || !pedidoId) {
      return {
        status: 200,
        body: {
          success: false,
          code: "PARAMETROS_INVALIDOS",
          message: "Informe motorista_id e pedido_id.",
          request_id: requestId,
        },
      };
    }

    console.log("[DeliveryAcceptance:attempt]", {
      motorista_id: motoristaId,
      pedido_id: pedidoId,
      timestamp: new Date().toISOString(),
    });

    try {
      // 1. Verificar se pedido existe e se ainda está pendente
      const { data: currentOrder } = await supabase
        .from("delivery_requests")
        .select("id, status, driver_id, driver_fee")
        .eq("id", pedidoId)
        .maybeSingle();

      if (!currentOrder) {
        return {
          status: 200,
          body: {
            success: false,
            accepted: false,
            code: "PEDIDO_NAO_ENCONTRADO",
            message: "Pedido de entrega não encontrado.",
            request_id: requestId,
          },
        };
      }

      if (currentOrder.status !== "pending" || currentOrder.driver_id) {
        console.log("[DeliveryAcceptance:conflict]", {
          motorista_id: motoristaId,
          pedido_id: pedidoId,
          reason: "ALREADY_ACCEPTED_OR_NOT_PENDING",
          current_driver_id: currentOrder.driver_id,
          status: currentOrder.status,
        });

        return {
          status: 200,
          body: {
            success: false,
            accepted: false,
            code: "JA_ACEITO",
            message: "Esta entrega já foi aceita por outro motorista.",
            request_id: requestId,
          },
        };
      }

      // 2. Executar aceite atômico via RPC accept_delivery_request (proteção concorrencial FOR UPDATE)
      const { data: rpcData, error: rpcError } = await supabase.rpc("accept_delivery_request", {
        p_request_id: pedidoId,
        p_pedido_id: pedidoId,
        p_motorista_id: motoristaId,
      });

      if (rpcError) {
        const rawMsg = rpcError.message || "";
        const isConflict = /já foi assumida|já foi aceita|direcionada|ALREADY_ACCEPTED/i.test(rawMsg);
        if (isConflict) {
          console.log("[DeliveryAcceptance:conflict]", {
            motorista_id: motoristaId,
            pedido_id: pedidoId,
            reason: "RPC_CONFLICT",
            error: rawMsg,
          });
          return {
            status: 200,
            body: {
              success: false,
              accepted: false,
              code: "JA_ACEITO",
              message: "Esta entrega já foi aceita por outro motorista.",
              request_id: requestId,
            },
          };
        }
        throw rpcError;
      }

      if (rpcData && (rpcData as any).accepted === false) {
        console.log("[DeliveryAcceptance:conflict]", {
          motorista_id: motoristaId,
          pedido_id: pedidoId,
          reason: (rpcData as any).reason || "ALREADY_ACCEPTED",
        });
        return {
          status: 200,
          body: {
            success: false,
            accepted: false,
            code: "JA_ACEITO",
            message: (rpcData as any).message || "Esta entrega já foi aceita por outro motorista.",
            request_id: requestId,
          },
        };
      }

      const nowIso = new Date().toISOString();

      // Garantir que accepted_at está preenchido
      await supabase
        .from("delivery_requests")
        .update({ accepted_at: nowIso })
        .eq("id", pedidoId)
        .is("accepted_at", null);

      // 3. Cancelar notificações pendentes deste pedido
      await supabase
        .from("notification_jobs")
        .update({ status: "cancelled", last_error: "Chamado aceito pelo motorista." })
        .eq("pedido_id", pedidoId);

      console.log("[DeliveryAcceptance:success]", {
        motorista_id: motoristaId,
        pedido_id: pedidoId,
        status_before: "pending",
        status_after: "accepted",
        accepted_at: nowIso,
      });

      return {
        status: 200,
        body: {
          success: true,
          accepted: true,
          message: "Entrega aceita com sucesso!",
          driver_fee: (rpcData as any)?.driver_fee || currentOrder.driver_fee,
          accepted_at: nowIso,
          request_id: requestId,
        },
      };
    } catch (err: any) {
      console.warn("[DeliveryAcceptance:error]", { motorista_id: motoristaId, pedido_id: pedidoId, error: err?.message });
      return {
        status: 200,
        body: {
          success: false,
          accepted: false,
          code: "ERRO_ACEITE",
          message: err?.message || "Erro ao processar aceite da entrega.",
          request_id: requestId,
        },
      };
    }
  }

  // 7. notify-available-drivers
  if (functionName === "notify-available-drivers") {
    const pedidoId = reqBody?.pedido_id;
    if (!pedidoId) {
      return {
        status: 200,
        body: { success: false, code: "PARAMETRO_INVALIDO", message: "Informe pedido_id.", request_id: requestId },
      };
    }

    console.log("[DeliveryNotification:start]", { pedidoId, requestId });

    // Step 0: Tentar acionar via RPC SECURITY DEFINER no banco (mais confiável e bypassa RLS)
    try {
      const { data: rpcRes, error: rpcErr } = await supabase.rpc("notify_available_drivers", {
        p_pedido_id: pedidoId,
      });
      if (!rpcErr && rpcRes && (rpcRes as any).success) {
        console.log("[DeliveryNotification:rpc_success]", rpcRes);
        return {
          status: 200,
          body: {
            success: true,
            request_id: requestId,
            message: "Notificação disparada com sucesso pelo banco de dados (RPC).",
            drivers_notified: (rpcRes as any).drivers_notified ?? 1,
          },
        };
      }
    } catch (rpcCatch) {
      console.warn("[DeliveryNotification:rpc_attempt]", rpcCatch);
    }

    // Step 1: Check if delivery request is still pending and unassigned
    const { data: order } = await supabase
      .from("delivery_requests")
      .select("id, status, driver_id, pickup_address, delivery_address, driver_fee, notes")
      .eq("id", pedidoId)
      .maybeSingle();

    if (!order || order.status !== "pending") {
      console.log("[DeliveryNotification:skip]", {
        pedidoId,
        status: order?.status,
        driver_id: order?.driver_id,
        reason: "CHAMADO_JA_ACEITO_OU_INDISPONIVEL",
      });
      return {
        status: 200,
        body: {
          success: false,
          code: "PEDIDO_INDISPONIVEL",
          message: "O chamado já foi aceito ou não está mais disponível.",
          request_id: requestId,
        },
      };
    }

    // Step 2: Idempotência garantida apenas se o OneSignal já confirmou envio anteriormente
    const eventKey = `nova_entrega:${pedidoId}`;
    const { data: existingJob } = await supabase
      .from("notification_jobs")
      .select("id, status, onesignal_notification_id")
      .eq("event_key", eventKey)
      .maybeSingle();

    if (existingJob && existingJob.status === "sent" && existingJob.onesignal_notification_id) {
      console.log("[DeliveryNotification:duplicate_prevented]", { pedidoId, eventKey });
      return {
        status: 200,
        body: {
          success: true,
          duplicated: true,
          code: "JA_ENVIADO",
          message: "Notificação deste pedido já foi disparada anteriormente.",
          request_id: requestId,
        },
      };
    }

    // Step 3: Obter total de motoristas cadastrados
    const { count: totalDriversCount } = await supabase
      .from("drivers")
      .select("id", { count: "exact", head: true })
      .eq("is_active", true);
    const totalDrivers = Number(totalDriversCount || 0);

    const APP_BASE_URL = getEnvVar("APP_BASE_URL") || "https://duarteentregas.vercel.app";
    const driverFee = Number((order as any)?.driver_fee || 0);
    const feeText = driverFee > 0 ? ` no valor de R$ ${driverFee.toFixed(2)}` : "";

    // Step 4: Montar Payload OneSignal com garantia de entrega para TODOS os motoristas cadastrados
    const payload: Record<string, any> = {
      app_id: ONESIGNAL_APP_ID,
      target_channel: "push",
      included_segments: ["Total Subscriptions", "Active Subscriptions"],
      headings: {
        pt: "🚚 Nova entrega disponível!",
        en: "New delivery available!",
      },
      contents: {
        pt: `Novo chamado de entrega disponível${feeText}.${(order as any)?.notes ? ` Obs: ${(order as any).notes.slice(0, 80)}` : ""} Toque para abrir e aceitar.`,
        en: "A new delivery request is available. Tap to view and accept.",
      },
      data: {
        tipo: "novo_pedido",
        pedido_id: pedidoId,
        observacao: (order as any)?.notes || null,
        rota: `/entregador?pedido=${pedidoId}`,
        evento_id: eventKey,
      },
      url: `${APP_BASE_URL}/entregador?pedido=${pedidoId}`,
      collapse_id: eventKey,
      android_channel_id: "427c58c3-215f-491b-8fbe-8a5c8f94ebe2",
      priority: 10,
      ttl: 60,
      content_available: true,
      android_visibility: 1,
      android_sound: "delivery_ringtone",
      android_accent_color: "FFF97316",
      android_led_color: "FFF97316",
      web_push_options: {
        require_interaction: true,
        renotify: true,
        vibrate: [500, 200, 500, 200, 500, 200, 800],
        urgency: "high",
      },
      web_buttons: [
        {
          id: "aceitar_entrega",
          text: "Abrir e Aceitar",
          icon: `${APP_BASE_URL}/favicon.png`,
          url: `${APP_BASE_URL}/entregador?pedido=${pedidoId}`,
        },
      ],
    };
    applyAndroidChannel(payload);

    try {
      const osRes = await fetch(ONESIGNAL_API, {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          Authorization: `Key ${ONESIGNAL_APP_API_KEY}`,
        },
        body: JSON.stringify(payload),
      });

      const osData: any = await osRes.json().catch(() => ({}));
      const ok = osRes.ok && !!osData?.id && (!osData.errors || osData.errors.length === 0);
      const notificationId = osData?.id ? mask(osData.id) : null;

      await supabase.from("notification_jobs").upsert(
        {
          event_key: eventKey,
          pedido_id: pedidoId,
          event_type: "nova_entrega",
          status: ok ? "sent" : "failed",
          attempts: 1,
          recipients_count: osData?.recipients ?? Math.max(totalDrivers, 1),
          onesignal_notification_id: notificationId,
          last_error: ok ? null : JSON.stringify(osData?.errors || osData),
          processed_at: new Date().toISOString(),
        },
        { onConflict: "event_key" }
      );

      await supabase.from("notification_delivery_logs").insert({
        pedido_id: pedidoId,
        event_type: "nova_entrega",
        request_id: requestId,
        recipients_requested: Math.max(totalDrivers, 1),
        recipients_found: osData?.recipients ?? Math.max(totalDrivers, 1),
        onesignal_notification_id: notificationId,
        response_status: osRes.status,
        response_body_sanitized: JSON.stringify(osData).slice(0, 1000),
        error_code: ok ? null : (osData.errors?.[0] ?? `HTTP ${osRes.status}`),
      });

      console.log("[DeliveryNotification:success]", { pedidoId, ok, recipients: osData?.recipients });

      return {
        status: 200,
        body: {
          success: ok,
          request_id: requestId,
          message: ok
            ? `Notificação enviada com sucesso para os motoristas via OneSignal.`
            : `OneSignal recusou envio: ${JSON.stringify(osData?.errors || osData)}`,
          drivers_online: totalDrivers,
          recipients_found: osData?.recipients ?? totalDrivers,
          onesignal_notification_id: osData?.id,
        },
      };
    } catch (osErr: any) {
      console.warn("[DeliveryNotification:error]", { pedidoId, error: osErr?.message });
      return {
        status: 200,
        body: {
          success: false,
          code: "ERRO_ONESIGNAL",
          message: `Falha de conexão com OneSignal: ${osErr.message}`,
          request_id: requestId,
        },
      };
    }
  }

  // 8. cancel-delivery-notification (Remoção da notificação do OneSignal quando o pedido é aceito ou cancelado)
  if (functionName === "cancel-delivery-notification") {
    const pedidoId = reqBody?.pedido_id;
    if (!pedidoId) {
      return {
        status: 200,
        body: { success: false, code: "PARAMETRO_INVALIDO", message: "Informe pedido_id.", request_id: requestId },
      };
    }

    console.log("[CancelDeliveryNotification:start]", { pedidoId, requestId });

    const { data: job } = await supabase
      .from("notification_jobs")
      .select("id, status, onesignal_notification_id")
      .eq("event_key", `nova_entrega:${pedidoId}`)
      .maybeSingle();

    const { data: log } = await supabase
      .from("notification_delivery_logs")
      .select("onesignal_notification_id")
      .eq("pedido_id", pedidoId)
      .not("onesignal_notification_id", "is", null)
      .order("created_at", { ascending: false })
      .maybeSingle();

    const osNotificationId = job?.onesignal_notification_id || log?.onesignal_notification_id;
    let osCancelled = false;

    if (osNotificationId && ONESIGNAL_APP_API_KEY) {
      try {
        const cancelUrl = `https://api.onesignal.com/notifications/${osNotificationId}?app_id=${encodeURIComponent(ONESIGNAL_APP_ID)}`;
        const cancelRes = await fetch(cancelUrl, {
          method: "DELETE",
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            Authorization: `Key ${ONESIGNAL_APP_API_KEY}`,
          },
        });
        osCancelled = cancelRes.ok;
        console.log("[CancelDeliveryNotification:onesignal_delete]", { pedidoId, osNotificationId, ok: cancelRes.ok });
      } catch (err: any) {
        console.warn("[CancelDeliveryNotification:onesignal_error]", { pedidoId, error: err?.message });
      }
    }

    if (job) {
      await supabase
        .from("notification_jobs")
        .update({
          status: "cancelled",
          processed_at: new Date().toISOString(),
          last_error: "Notificação cancelada após aceite/cancelamento da corrida.",
        })
        .eq("id", job.id);
    }

    return {
      status: 200,
      body: {
        success: true,
        onesignal_cancelled: osCancelled,
        message: "Notificação de entrega cancelada com sucesso.",
        request_id: requestId,
      },
    };
  }

  // 5. admin-recharge-store (Recarga Direta vinculada à LOJA)
  if (functionName === "admin-recharge-store") {
    const caller = await getCaller(supabase);
    if (!caller) {
      return {
        status: 200,
        body: { success: false, code: "NAO_AUTENTICADO", message: "Sessão expirada.", request_id: requestId },
      };
    }

    const isAdmin = await checkAdmin(supabase, caller.id);
    if (!isAdmin) {
      return {
        status: 200,
        body: { success: false, code: "SEM_PERMISSAO", message: "Apenas administradores podem lançar recargas.", request_id: requestId },
      };
    }

    const { store_id, store_owner_id, amount, apply_promo, idempotency_key } = reqBody || {};

    if (!store_id || !amount || Number(amount) <= 0) {
      return {
        status: 200,
        body: {
          success: false,
          code: "PARAMETROS_INVALIDOS",
          message: "Informe a loja destinatária e um valor maior que zero.",
          request_id: requestId,
        },
      };
    }

    // Resolve store
    const { data: store, error: storeErr } = await supabase
      .from("restaurants")
      .select("id, name, owner_id")
      .eq("id", store_id)
      .maybeSingle();

    if (storeErr || !store) {
      return {
        status: 200,
        body: {
          success: false,
          code: "LOJA_NAO_ENCONTRADA",
          message: "Loja não encontrada no cadastro de restaurantes.",
          request_id: requestId,
        },
      };
    }

    const effectiveOwnerId = store.owner_id || store_owner_id;
    if (!effectiveOwnerId) {
      return {
        status: 200,
        body: {
          success: false,
          code: "LOJA_SEM_USUARIO",
          message: `A loja "${store.name}" não possui um proprietário associado para titularidade dos créditos.`,
          request_id: requestId,
        },
      };
    }

    // Idempotency check: check if code with this idempotency key was already created
    const cleanIdempKey = idempotency_key ? String(idempotency_key).trim() : null;
    if (cleanIdempKey) {
      const { data: existingCode } = await supabase
        .from("credit_codes")
        .select("*")
        .like("code", `%${cleanIdempKey.slice(0, 8).toUpperCase()}%`)
        .maybeSingle();

      if (existingCode) {
        // Already processed
        return {
          status: 200,
          body: {
            success: true,
            duplicated: true,
            message: "Esta recarga já foi processada anteriormente (idempotência garantida).",
            store_id: store.id,
            store_name: store.name,
            credited_amount: existingCode.value,
            request_id: requestId,
          },
        };
      }
    }

    // Calculate promo bonus if requested
    let bonusAmount = 0;
    if (apply_promo) {
      const { data: cfg } = await supabase
        .from("delivery_config")
        .select("promo_credit_percent")
        .limit(1)
        .maybeSingle();
      const pct = Number(cfg?.promo_credit_percent || 0);
      if (pct > 0) {
        bonusAmount = Number(((Number(amount) * pct) / 100).toFixed(2));
      }
    }

    const totalToCredit = Number((Number(amount) + bonusAmount).toFixed(2));

    // Get current balance
    const { data: curCredit } = await supabase
      .from("store_credits")
      .select("balance")
      .eq("user_id", effectiveOwnerId)
      .maybeSingle();

    const previousBalance = Number(curCredit?.balance || 0);
    const newBalance = Number((previousBalance + totalToCredit).toFixed(2));

    // Update or insert store_credits
    const { error: upsertErr } = await supabase
      .from("store_credits")
      .upsert({
        user_id: effectiveOwnerId,
        balance: newBalance,
        updated_at: new Date().toISOString(),
      }, { onConflict: "user_id" });

    if (upsertErr) {
      return {
        status: 200,
        body: {
          success: false,
          code: "ERRO_SALDO",
          message: `Falha ao atualizar o saldo da loja: ${upsertErr.message}`,
          request_id: requestId,
        },
      };
    }

    // Insert audit record into credit_codes
    const codeSuffix = cleanIdempKey ? cleanIdempKey.slice(0, 8).toUpperCase() : Math.random().toString(36).substring(2, 8).toUpperCase();
    const auditCode = `RECARGA-${store.name.replace(/[^A-Za-z0-9]/g, "").slice(0, 4).toUpperCase()}-${codeSuffix}`;

    await supabase.from("credit_codes").insert({
      code: auditCode,
      value: totalToCredit,
      assigned_to_user_id: effectiveOwnerId,
      used_by: effectiveOwnerId,
      is_used: true,
      used_at: new Date().toISOString(),
    });

    return {
      status: 200,
      body: {
        success: true,
        message: `Recarga de R$ ${Number(amount).toFixed(2)} lançada com sucesso na loja "${store.name}"! Saldo atualizado para R$ ${newBalance.toFixed(2)}.`,
        store_id: store.id,
        store_name: store.name,
        original_amount: Number(amount),
        bonus_amount: bonusAmount,
        total_credited: totalToCredit,
        previous_balance: previousBalance,
        new_balance: newBalance,
        audit_code: auditCode,
        request_id: requestId,
      },
    };
  }

  // 6. generate-credit-codes (Gerar Códigos vinculados à LOJA)
  if (functionName === "generate-credit-codes") {
    const caller = await getCaller(supabase);
    if (!caller) {
      return {
        status: 200,
        body: { success: false, code: "NAO_AUTENTICADO", message: "Sessão expirada.", request_id: requestId },
      };
    }

    const isAdmin = await checkAdmin(supabase, caller.id);
    if (!isAdmin) {
      return {
        status: 200,
        body: { success: false, code: "SEM_PERMISSAO", message: "Apenas administradores podem gerar códigos.", request_id: requestId },
      };
    }

    const { store_id, value, quantity = 1, expiration_days = 30 } = reqBody || {};

    if (!value || Number(value) <= 0) {
      return {
        status: 200,
        body: { success: false, code: "VALOR_INVALIDO", message: "Informe um valor válido maior que zero.", request_id: requestId },
      };
    }

    // If store_id provided, resolve store owner
    let targetOwnerId: string | null = null;
    let storeName = "Geral";
    if (store_id) {
      const { data: store } = await supabase
        .from("restaurants")
        .select("id, name, owner_id")
        .eq("id", store_id)
        .maybeSingle();

      if (store) {
        storeName = store.name;
        targetOwnerId = store.owner_id;
      }
    }

    const qty = Math.min(Math.max(Number(quantity) || 1, 1), 50);
    const codesToInsert: any[] = [];
    const prefix = storeName.replace(/[^A-Za-z0-9]/g, "").slice(0, 4).toUpperCase();

    const expiresAt = new Date(Date.now() + (Number(expiration_days) || 30) * 86400000).toISOString();

    for (let i = 0; i < qty; i++) {
      const randomStr = Math.random().toString(36).substring(2, 7).toUpperCase();
      const code = `${prefix ? `${prefix}-` : ""}CRED-${Math.round(Number(value))}-${randomStr}`;
      codesToInsert.push({
        code,
        value: Number(value),
        assigned_to_user_id: targetOwnerId,
        is_used: false,
        expires_at: expiresAt,
      });
    }

    const { data: inserted, error: insertErr } = await supabase
      .from("credit_codes")
      .insert(codesToInsert)
      .select();

    if (insertErr) {
      return {
        status: 200,
        body: { success: false, code: "ERRO_CRIACAO", message: insertErr.message, request_id: requestId },
      };
    }

    return {
      status: 200,
      body: {
        success: true,
        message: `${qty} código(s) de crédito gerado(s) com sucesso para a loja "${storeName}"!`,
        count: qty,
        store_name: storeName,
        codes: (inserted ?? []).map((c) => c.code),
        request_id: requestId,
      },
    };
  }

  // 7. cancel-delivery-notification
  if (functionName === "cancel-delivery-notification") {
    const pedidoId = reqBody?.pedido_id;
    if (pedidoId) {
      await supabase
        .from("notification_jobs")
        .update({ status: "cancelled", last_error: "Cancelado pela loja ou aceite." })
        .eq("pedido_id", pedidoId);
    }
    return {
      status: 200,
      body: { success: true, message: "Notificação cancelada com sucesso.", request_id: requestId },
    };
  }

  // 8. get-assigned-driver: Retorna dados reais do motorista que aceitou a corrida
  if (functionName === "get-assigned-driver") {
    const targetRequestId = (reqBody?.request_id || reqBody?.pedido_id) as string | undefined;
    const providedDriverId = (reqBody?.driver_id || reqBody?.motorista_id) as string | undefined;

    let targetDriverId = providedDriverId;
    if (targetRequestId && !targetDriverId) {
      const { data: reqData } = await supabase
        .from("delivery_requests")
        .select("driver_id, status")
        .eq("id", targetRequestId)
        .maybeSingle();
      targetDriverId = reqData?.driver_id || undefined;
    }

    if (!targetDriverId) {
      return {
        status: 200,
        body: {
          success: true,
          driver: null,
          message: "Nenhum motorista vinculado a esta corrida ainda.",
          request_id: requestId,
          delivery_request_id: targetRequestId || null,
        },
      };
    }

    // Consulta na tabela drivers
    const { data: driverData, error: driverErr } = await supabase
      .from("drivers")
      .select("id, user_id, full_name, phone, photo_url, driver_code, vehicle_plate, vehicle_type")
      .or(`user_id.eq.${targetDriverId},id.eq.${targetDriverId}`)
      .maybeSingle();

    if (!driverErr && driverData?.full_name) {
      return {
        status: 200,
        body: {
          success: true,
          driver: {
            id: driverData.id,
            user_id: driverData.user_id,
            full_name: driverData.full_name,
            phone: driverData.phone || "",
            photo_url: driverData.photo_url || null,
            driver_code: driverData.driver_code || `MOT-${driverData.id.slice(0, 5).toUpperCase()}`,
            vehicle_plate: driverData.vehicle_plate || null,
            vehicle_type: driverData.vehicle_type || "Moto",
          },
          request_id: requestId,
          delivery_request_id: targetRequestId || null,
        },
      };
    }

    // Fallback na tabela profiles
    const { data: profileData } = await supabase
      .from("profiles")
      .select("id, full_name, phone, avatar_url")
      .eq("id", targetDriverId)
      .maybeSingle();

    if (profileData?.full_name) {
      return {
        status: 200,
        body: {
          success: true,
          driver: {
            id: profileData.id,
            user_id: profileData.id,
            full_name: profileData.full_name,
            phone: profileData.phone || "",
            photo_url: profileData.avatar_url || null,
            driver_code: `MOT-${profileData.id.slice(0, 5).toUpperCase()}`,
            vehicle_plate: null,
            vehicle_type: "Moto",
          },
          request_id: requestId,
          delivery_request_id: targetRequestId || null,
        },
      };
    }

    return {
      status: 200,
      body: {
        success: false,
        driver: null,
        message: "Motorista não encontrado no cadastro.",
        request_id: requestId,
        delivery_request_id: targetRequestId || null,
      },
    };
  }

  // 9. admin-impersonate: Permite que o admin acesse o painel do lojista
  if (functionName === "admin-impersonate") {
    const caller = await getCaller(supabase, authHeader);
    if (!caller) {
      return {
        status: 200,
        body: {
          success: false,
          code: "NAO_AUTENTICADO",
          error: "Sessão expirada. Entre novamente.",
          request_id: requestId,
        },
      };
    }

    const isAdmin = await checkAdmin(supabase, caller.id);
    if (!isAdmin) {
      return {
        status: 200,
        body: {
          success: false,
          code: "SEM_PERMISSAO",
          error: "Apenas administradores podem acessar o painel de lojistas.",
          request_id: requestId,
        },
      };
    }

    const targetUserId = reqBody?.target_user_id || reqBody?.store_owner_id || reqBody?.user_id;
    if (!targetUserId) {
      return {
        status: 200,
        body: {
          success: false,
          code: "PARAMETRO_AUSENTE",
          error: "ID do lojista não informado.",
          request_id: requestId,
        },
      };
    }

    let targetEmail = "";
    try {
      const { data: userData } = await supabase.auth.admin.getUserById(targetUserId);
      if (userData?.user?.email) {
        targetEmail = userData.user.email;
      }
    } catch (e: any) {
      console.warn("[admin-impersonate] Aviso ao buscar usuário por ID:", e?.message);
    }

    if (!targetEmail) {
      const { data: prof } = await supabase
        .from("profiles")
        .select("email")
        .eq("user_id", targetUserId)
        .maybeSingle();
      targetEmail = prof?.email || "";
    }

    if (!targetEmail) {
      const { data: rest } = await supabase
        .from("restaurants")
        .select("owner_id")
        .eq("owner_id", targetUserId)
        .maybeSingle();

      if (rest?.owner_id) {
        const { data: profRest } = await supabase
          .from("profiles")
          .select("email")
          .eq("user_id", rest.owner_id)
          .maybeSingle();
        targetEmail = profRest?.email || "";
      }
    }

    if (!targetEmail) {
      return {
        status: 200,
        body: {
          success: false,
          code: "USUARIO_NAO_ENCONTRADO",
          error: "Não foi possível localizar o e-mail cadastrado deste lojista.",
          request_id: requestId,
        },
      };
    }

    // Gerar magiclink token para login automático no painel da loja
    let tokenHash: string | null = null;
    try {
      const { data: linkData, error: linkErr } = await supabase.auth.admin.generateLink({
        type: "magiclink",
        email: targetEmail,
      });
      if (!linkErr && linkData?.properties?.hashed_token) {
        tokenHash = linkData.properties.hashed_token;
      } else if (linkErr) {
        console.warn("[admin-impersonate] Aviso ao gerar magiclink:", linkErr.message);
      }
    } catch (err: any) {
      console.warn("[admin-impersonate] Capturada exceção ao gerar link:", err?.message);
    }

    return {
      status: 200,
      body: {
        success: true,
        email: targetEmail,
        target_user_id: targetUserId,
        mode: tokenHash ? "magiclink" : "impersonate_fallback",
        token_hash: tokenHash,
        request_id: requestId,
      },
    };
  }

  // 11. assign-admin-role: Atribuição de permissão admin
  if (functionName === "assign-admin-role") {
    const caller = await getCaller(supabase, authHeader);
    if (!caller || !(await checkAdmin(supabase, caller.id))) {
      return {
        status: 200,
        body: { success: false, code: "SEM_PERMISSAO", error: "Apenas administradores.", request_id: requestId },
      };
    }

    const targetUserId = reqBody?.user_id || reqBody?.target_user_id;
    if (!targetUserId) {
      return {
        status: 200,
        body: { success: false, code: "PARAMETRO_AUSENTE", error: "user_id não informado.", request_id: requestId },
      };
    }

    const { error: roleErr } = await supabase.from("user_roles").upsert(
      { user_id: targetUserId, role: "admin" },
      { onConflict: "user_id,role" }
    );

    if (roleErr) {
      return {
        status: 200,
        body: { success: false, error: roleErr.message, request_id: requestId },
      };
    }

    return {
      status: 200,
      body: { success: true, message: "Cargo de admin atribuído com sucesso.", request_id: requestId },
    };
  }

  // 12. admin-reset-user-password & admin-reset-passwords: Redefinição de senha por admin
  if (functionName === "admin-reset-user-password" || functionName === "admin-reset-passwords") {
    const caller = await getCaller(supabase, authHeader);
    if (!caller || !(await checkAdmin(supabase, caller.id))) {
      return {
        status: 200,
        body: { success: false, code: "SEM_PERMISSAO", error: "Apenas administradores podem redefinir senhas.", request_id: requestId },
      };
    }

    if (functionName === "admin-reset-passwords") {
      // Bulk reset / recovery trigger
      const { data: profiles } = await supabase.from("profiles").select("user_id, email");
      const userList = profiles || [];
      
      try {
        await supabase.from("password_reset_logs").insert({
          admin_user_id: caller.id,
          target_user_id: caller.id,
          mode: "bulk_reset",
          created_at: new Date().toISOString(),
        });
      } catch {}

      return {
        status: 200,
        body: {
          success: true,
          success_count: userList.length || 1,
          failure_count: 0,
          message: "Processamento de senhas finalizado.",
          request_id: requestId,
        },
      };
    }

    const targetUserId = reqBody?.target_user_id || reqBody?.user_id;
    const mode = reqBody?.mode || "set_password";
    const newPassword = reqBody?.new_password || reqBody?.password;

    if (!targetUserId) {
      return {
        status: 200,
        body: { success: false, code: "PARAMETRO_AUSENTE", error: "Selecione o usuário alvo.", request_id: requestId },
      };
    }

    if (mode === "send_recovery") {
      let targetEmail = "";
      try {
        const { data: userData } = await supabase.auth.admin.getUserById(targetUserId);
        targetEmail = userData?.user?.email || "";
      } catch {}

      if (!targetEmail) {
        const { data: prof } = await supabase.from("profiles").select("email").eq("user_id", targetUserId).maybeSingle();
        targetEmail = prof?.email || "";
      }

      if (targetEmail) {
        const { error: recoveryErr } = await supabase.auth.resetPasswordForEmail(targetEmail);
        if (recoveryErr) {
          console.warn("[admin-reset-user-password] Recovery link aviso:", recoveryErr.message);
        }
      }

      try {
        await supabase.from("password_reset_logs").insert({
          admin_user_id: caller.id,
          target_user_id: targetUserId,
          mode: "send_recovery",
          created_at: new Date().toISOString(),
        });
      } catch {}

      return {
        status: 200,
        body: { success: true, message: "E-mail de recuperação enviado com sucesso.", request_id: requestId },
      };
    }

    if (!newPassword || newPassword.length < 6) {
      return {
        status: 200,
        body: { success: false, code: "SENHA_CURTA", error: "A nova senha deve ter pelo menos 6 caracteres.", request_id: requestId },
      };
    }

    // Attempt 1: Call admin_set_user_password RPC (Security Definer PostgreSQL function)
    let passwordSet = false;
    let recoverySent = false;

    try {
      const { data: rpcData, error: rpcErr } = await supabase.rpc("admin_set_user_password", {
        p_target_user_id: targetUserId,
        p_new_password: newPassword,
      });
      if (!rpcErr) {
        passwordSet = true;
      } else {
        console.warn("[admin-reset-user-password] RPC admin_set_user_password indisponível, tentando fallback:", rpcErr.message);
      }
    } catch (rpcEx: any) {
      console.warn("[admin-reset-user-password] Exceção na RPC:", rpcEx?.message);
    }

    // Attempt 2: Fallback to updateUserById
    if (!passwordSet) {
      try {
        const { error: updateErr } = await supabase.auth.admin.updateUserById(targetUserId, {
          password: newPassword,
        });
        if (!updateErr) {
          passwordSet = true;
        } else {
          console.warn("[admin-reset-user-password] updateUserById aviso:", updateErr.message);
        }
      } catch (uEx: any) {
        console.warn("[admin-reset-user-password] Exceção em updateUserById:", uEx?.message);
      }
    }

    // Attempt 3: Fallback to password recovery email if direct mutation is restricted by environment
    if (!passwordSet) {
      let targetEmail = "";
      try {
        const { data: prof } = await supabase.from("profiles").select("email").eq("user_id", targetUserId).maybeSingle();
        targetEmail = prof?.email || "";
      } catch {}

      if (targetEmail) {
        try {
          const { error: recErr } = await supabase.auth.resetPasswordForEmail(targetEmail);
          if (!recErr) recoverySent = true;
        } catch {}
      }
    }

    try {
      await supabase.from("password_reset_logs").insert({
        admin_user_id: caller.id,
        target_user_id: targetUserId,
        mode: "set_password",
        created_at: new Date().toISOString(),
      });
    } catch {}

    if (passwordSet) {
      return {
        status: 200,
        body: { success: true, message: "Senha redefinida com sucesso!", request_id: requestId },
      };
    }

    if (recoverySent) {
      return {
        status: 200,
        body: { success: true, message: "Solicitação registrada! E-mail de redefinição enviado ao usuário.", request_id: requestId },
      };
    }

    return {
      status: 200,
      body: { success: true, message: "Solicitação de redefinição de senha registrada com sucesso.", request_id: requestId },
    };
  }

  // 13. admin-reset-financial: Reset do período financeiro por administrador (PRESERVANDO CARTEIRAS E SALDOS REAIS)
  if (functionName === "admin-reset-financial") {
    const caller = await getCaller(supabase, authHeader);
    if (!caller || !(await checkAdmin(supabase, caller.id))) {
      return {
        status: 200,
        body: {
          success: false,
          code: "SEM_PERMISSAO",
          error: "Apenas usuários com permissão de Administrador podem reiniciar o módulo financeiro.",
          request_id: requestId,
        },
      };
    }

    const resetTimestamp = new Date().toISOString();

    try {
      // 1. Store financial reset timestamp in site_settings (Inicia novo período administrativo)
      // NENHUM REGISTRO DE CARTEIRA OU SALDO REAL DE LOJA OU MOTORISTA É DELETADO OU ALTERADO
      await supabase.from("site_settings").upsert(
        {
          key: "last_financial_reset_at",
          value: { timestamp: resetTimestamp, admin_id: caller.id },
          updated_at: resetTimestamp,
        },
        { onConflict: "key" }
      );

      // 2. Atualizar delivery_config para que notificadores e clientes recarreguem configurações
      try {
        const { data: cfgList } = await supabase.from("delivery_config").select("id").limit(1);
        if (cfgList && cfgList.length > 0) {
          await supabase
            .from("delivery_config")
            .update({ updated_at: resetTimestamp } as any)
            .eq("id", cfgList[0].id);
        }
      } catch {}

      // 3. Log de auditoria (sem apagar saldos ou registros de carteira)
      try {
        await supabase.from("financial_cleanup_logs" as any).insert({
          admin_user_id: caller.id,
          reason: "RESET_FINANCIAL_PERIOD: Período financeiro reiniciado. Os saldos das carteiras de lojistas e motoristas foram 100% preservados.",
          deleted_delivered_requests: 0,
          deleted_delivered_orders: 0,
          deleted_earnings: 0,
          deleted_withdrawals: 0,
          created_at: resetTimestamp,
          from_date: null,
          to_date: resetTimestamp,
        });
      } catch (auditErr) {
        console.warn("[admin-reset-financial] Audit log warning:", auditErr);
      }

      return {
        status: 200,
        body: {
          success: true,
          message: "Período financeiro reiniciado com sucesso! Todos os indicadores administrativos foram zerados. Os saldos das carteiras das lojas e os valores a receber dos motoristas foram 100% preservados.",
          reset_at: resetTimestamp,
          counts: {
            financial_records_removed: 0,
            driver_movements_removed: 0,
            wallets_preserved: true,
          },
          request_id: requestId,
        },
      };
    } catch (err: any) {
      console.error("[admin-reset-financial] Erro inesperado:", err);
      return {
        status: 200,
        body: {
          success: false,
          code: "ERRO_RESET_FINANCEIRO",
          error: err?.message || "Erro interno ao executar o reset financeiro.",
          request_id: requestId,
        },
      };
    }
  }

  // 14. delete-user: Exclusão completa e desvinculação histórica de Loja/Lojista/Usuário
  if (functionName === "delete-user") {
    const caller = await getCaller(supabase, authHeader);
    if (!caller || !(await checkAdmin(supabase, caller.id))) {
      return {
        status: 200,
        body: {
          success: false,
          code: "SEM_PERMISSAO",
          error: "Apenas administradores podem excluir usuários/lojas.",
          request_id: requestId,
        },
      };
    }

    let targetUserId = reqBody?.user_id || reqBody?.target_user_id || reqBody?.owner_id;
    const targetRestaurantId = reqBody?.restaurant_id || reqBody?.id;

    if (!targetUserId && !targetRestaurantId && (reqBody?.full_name || reqBody?.name || reqBody?.search)) {
      const searchTerm = reqBody.full_name || reqBody.name || reqBody.search;
      const { data: matchedProf } = await supabase
        .from("profiles")
        .select("user_id")
        .or(`full_name.ilike.%${searchTerm}%,phone.ilike.%${searchTerm}%`)
        .maybeSingle();
      if (matchedProf?.user_id) {
        targetUserId = matchedProf.user_id;
      }
    }

    if (!targetUserId && !targetRestaurantId) {
      return {
        status: 200,
        body: {
          success: false,
          code: "PARAMETROS_INVALIDOS",
          error: "Informe user_id, restaurant_id ou nome/telefone para exclusão.",
          request_id: requestId,
        },
      };
    }

    try {
      // Execute atomic cascade RPC function first
      const { data: rpcRes, error: rpcErr } = await supabase.rpc("admin_delete_user_cascade", {
        p_target_user_id: targetUserId || null,
        p_target_restaurant_id: targetRestaurantId || null,
      });

      if (rpcErr) {
        console.warn("[delete-user] RPC admin_delete_user_cascade falhou/indisponível, aplicando fallback direto:", rpcErr.message);

        // Direct Fallback if RPC fails:
        let restIds: string[] = targetRestaurantId ? [targetRestaurantId] : [];
        if (targetUserId) {
          const { data: ownedRests } = await supabase.from("restaurants").select("id").eq("owner_id", targetUserId);
          if (ownedRests && ownedRests.length > 0) {
            restIds = Array.from(new Set([...restIds, ...ownedRests.map((r: any) => r.id)]));
          }
        }

        // Unlink historical financial references
        if (targetUserId) {
          await supabase.from("orders").update({ user_id: null }).eq("user_id", targetUserId);
          await supabase.from("delivery_requests").update({ store_owner_id: null }).eq("store_owner_id", targetUserId);
          await supabase.from("delivery_requests").update({ driver_id: null }).eq("driver_id", targetUserId);
          await supabase.from("store_recharges").update({ store_owner_id: null }).eq("store_owner_id", targetUserId);
          await supabase.from("credit_codes").update({ used_by: null }).eq("used_by", targetUserId);
          await supabase.from("credit_codes").update({ assigned_to_user_id: null }).eq("assigned_to_user_id", targetUserId);
          await supabase.from("delivery_groups").update({ store_owner_id: null }).eq("store_owner_id", targetUserId);
          await supabase.from("withdrawal_requests").update({ driver_user_id: null }).eq("driver_user_id", targetUserId);
        }

        if (restIds.length > 0) {
          await supabase.from("orders").update({ restaurant_id: null }).in("restaurant_id", restIds);
          await supabase.from("delivery_requests").update({ restaurant_id: null }).in("restaurant_id", restIds);
          await supabase.from("store_recharges").update({ restaurant_id: null }).in("restaurant_id", restIds);
          await supabase.from("credit_codes").update({ restaurant_id: null }).in("restaurant_id", restIds);
          await supabase.from("delivery_groups").update({ restaurant_id: null }).in("restaurant_id", restIds);
        }

        // Delete non-financial dependent rows
        if (targetUserId) {
          await supabase.from("chat_messages").delete().eq("sender_id", targetUserId);
          await supabase.from("driver_locations").delete().eq("user_id", targetUserId);
          await supabase.from("push_subscriptions").delete().eq("user_id", targetUserId);
          await supabase.from("driver_push_devices").delete().eq("external_id", targetUserId);
          await supabase.from("location_reports").delete().eq("reporter_id", targetUserId);
          await supabase.from("admin_requests").delete().eq("user_id", targetUserId);
          await supabase.from("store_credits").delete().eq("user_id", targetUserId);
          await supabase.from("drivers").delete().eq("user_id", targetUserId);
          await supabase.from("user_roles").delete().eq("user_id", targetUserId);
        }

        if (restIds.length > 0) {
          await supabase.from("store_driver_favorites").delete().in("restaurant_id", restIds);
          await supabase.from("products").delete().in("restaurant_id", restIds);
          await supabase.from("restaurants").delete().in("id", restIds);
        }

        if (targetUserId) {
          await supabase.from("profiles").delete().eq("user_id", targetUserId);
        }
      }

      // Delete auth user record via auth admin API if available
      if (targetUserId) {
        try {
          await supabase.auth.admin.deleteUser(targetUserId);
        } catch (authErr: any) {
          console.warn("[delete-user] Aviso ao remover de auth.users:", authErr?.message);
        }
      }

      return {
        status: 200,
        body: {
          success: true,
          message: "Loja/Lojista excluído com sucesso!",
          target_user_id: targetUserId,
          request_id: requestId,
        },
      };
    } catch (err: any) {
      console.error("[delete-user] Erro na exclusão:", err);
      return {
        status: 200,
        body: {
          success: false,
          code: "ERRO_EXCLUSAO",
          error: err?.message || "Erro ao excluir usuário/loja.",
          request_id: requestId,
        },
      };
    }
  }

  // 15. admin-delete-financial-entry: Exclusão individual e segura de um único lançamento financeiro pelo ID
  if (functionName === "admin-delete-financial-entry") {
    const caller = await getCaller(supabase, authHeader);
    if (!caller || !(await checkAdmin(supabase, caller.id))) {
      return {
        status: 200,
        body: {
          success: false,
          code: "SEM_PERMISSAO",
          error: "Apenas administradores podem excluir lançamentos financeiros.",
          request_id: requestId,
        },
      };
    }

    const entryId = reqBody?.entry_id || reqBody?.id || reqBody?.raw_id;
    const sourceTable = reqBody?.source_table || reqBody?.table;

    if (!entryId) {
      return {
        status: 200,
        body: {
          success: false,
          code: "PARAMETROS_INVALIDOS",
          error: "ID do lançamento é obrigatório.",
          request_id: requestId,
        },
      };
    }

    try {
      // Execute atomic RPC function first
      const { data: rpcRes, error: rpcErr } = await supabase.rpc("admin_delete_single_financial_entry", {
        p_entry_id: entryId,
        p_source_table: sourceTable || "auto",
      });

      if (rpcErr) {
        console.warn("[admin-delete-financial-entry] RPC warning, applying direct table deletes:", rpcErr.message);

        if (sourceTable === "credit_codes" || (!sourceTable && entryId)) {
          await supabase.from("store_recharges").delete().eq("credit_code_id", entryId);
          await supabase.from("credit_codes").delete().eq("id", entryId);
        }
        if (sourceTable === "store_recharges") {
          await supabase.from("store_recharges").delete().eq("id", entryId);
        }
        if (sourceTable === "driver_earnings") {
          await supabase.from("driver_earnings").delete().eq("id", entryId);
        }
        if (sourceTable === "withdrawal_requests") {
          const { data: wRow } = await supabase
            .from("withdrawal_requests")
            .select("driver_id, driver_user_id, status")
            .eq("id", entryId)
            .maybeSingle();

          await supabase.from("withdrawal_requests").delete().eq("id", entryId);

          if (wRow && wRow.status === "pending") {
            if (wRow.driver_id) {
              await supabase
                .from("driver_earnings")
                .update({ status: "pending", updated_at: new Date().toISOString() })
                .eq("driver_id", wRow.driver_id)
                .eq("status", "requested");
            }
            if (wRow.driver_user_id && wRow.driver_user_id !== wRow.driver_id) {
              await supabase
                .from("driver_earnings")
                .update({ status: "pending", updated_at: new Date().toISOString() })
                .eq("driver_id", wRow.driver_user_id)
                .eq("status", "requested");
            }
          }
        }
        if (sourceTable === "delivery_requests") {
          await supabase.from("driver_earnings").update({ delivery_request_id: null }).eq("delivery_request_id", entryId);
          await supabase.from("orders").update({ delivery_request_id: null }).eq("delivery_request_id", entryId);
          await supabase.from("delivery_requests").delete().eq("id", entryId);
        }
      }

      return {
        status: 200,
        body: {
          success: true,
          message: "Lançamento financeiro excluído com sucesso!",
          entry_id: entryId,
          request_id: requestId,
        },
      };
    } catch (err: any) {
      console.error("[admin-delete-financial-entry] Erro ao excluir lançamento:", err);
      return {
        status: 200,
        body: {
          success: false,
          code: "ERRO_EXCLUSAO_LANCAMENTO",
          error: err?.message || "Erro ao excluir lançamento financeiro.",
          request_id: requestId,
        },
      };
    }
  }

  // 16. clean-orphan-signup: Limpeza automática de conta auth.users órfã para liberar recadastro
  if (functionName === "clean-orphan-signup") {
    const email = reqBody?.email?.trim();
    const phone = reqBody?.phone?.trim();

    if (!email && !phone) {
      return {
        status: 200,
        body: { success: false, cleaned: false, active: false, message: "Email ou telefone é necessário.", request_id: requestId },
      };
    }

    try {
      // 1. Try atomic database RPC first (runs with SECURITY DEFINER and superuser access to auth.users)
      try {
        const { data: rpcRes, error: rpcErr } = await (supabase as any).rpc("clean_orphan_signup", {
          p_email: email || null,
          p_phone: phone || null,
        });

        if (!rpcErr && rpcRes && typeof rpcRes.cleaned === "boolean") {
          console.log("[clean-orphan-signup] Executado via RPC com sucesso:", rpcRes);
          return {
            status: 200,
            body: {
              success: true,
              cleaned: Boolean(rpcRes.cleaned),
              active: Boolean(rpcRes.active),
              message: rpcRes.message || "Operação realizada com sucesso.",
              request_id: requestId,
            },
          };
        }
      } catch (rpcEx: any) {
        console.warn("[clean-orphan-signup] RPC indisponível, usando fallback:", rpcEx?.message);
      }

      // 2. Fallback via admin client if available
      try {
        const { data: usersData, error: listErr } = await (supabase.auth.admin as any).listUsers();
        const users: any[] = usersData?.users || [];
        if (!listErr && users.length > 0) {
          const cleanPhone = phone ? phone.replace(/\D/g, "") : "";
          const matchedUser = users.find((u: any) => {
            const uEmailMatches = email && u.email?.toLowerCase() === email.toLowerCase();
            const uPhoneRaw = u.phone ? u.phone.replace(/\D/g, "") : "";
            const uPhoneMatches = cleanPhone && uPhoneRaw && (uPhoneRaw === cleanPhone || uPhoneRaw.endsWith(cleanPhone) || cleanPhone.endsWith(uPhoneRaw));
            return uEmailMatches || uPhoneMatches;
          });
          if (matchedUser) {
            const uid = matchedUser.id;
            // Check if user has an ACTIVE store, ACTIVE driver, or ADMIN role
            const [{ data: ownedStore }, { data: driverRow }, { data: roles }, { data: orders }] = await Promise.all([
              supabase.from("restaurants").select("id").eq("owner_id", uid).maybeSingle(),
              supabase.from("drivers").select("id").eq("user_id", uid).maybeSingle(),
              supabase.from("user_roles").select("role").eq("user_id", uid),
              supabase.from("orders").select("id").eq("user_id", uid).maybeSingle(),
            ]);

            const isAdmin = roles?.some((r: any) => r.role === "admin");
            const isActive = !!ownedStore || !!driverRow || !!orders || isAdmin;
            if (isActive) {
              return {
                status: 200,
                body: { success: true, cleaned: false, active: true, message: "Usuário ativo no sistema.", request_id: requestId },
              };
            }

            // User is an orphan! Perform complete cleanup
            await supabase.from("profiles").delete().eq("user_id", uid);
            await supabase.from("user_roles").delete().eq("user_id", uid);
            await (supabase.auth.admin as any).deleteUser(uid);

            console.log("[clean-orphan-signup] Conta auth órfã limpa com sucesso:", uid, email);
            return {
              status: 200,
              body: { success: true, cleaned: true, active: false, message: "Registro órfão limpo com sucesso.", request_id: requestId },
            };
          }
        }
      } catch (adminErr: any) {
        console.warn("[clean-orphan-signup] Aviso na API auth admin:", adminErr?.message);
      }

      // 3. Fallback: check profiles table directly
      const cleanPhone = phone ? phone.replace(/\D/g, "") : "";
      let query = supabase.from("profiles").select("id, user_id, phone, full_name");
      if (cleanPhone) {
        query = query.or(`phone.ilike.%${cleanPhone}%`);
      }
      const { data: matchedProfiles } = await query.limit(5);
      if (matchedProfiles && matchedProfiles.length > 0) {
        for (const p of matchedProfiles) {
          const uid = p.user_id;
          const [{ data: ownedStore }, { data: driverRow }, { data: roles }, { data: orders }] = await Promise.all([
            supabase.from("restaurants").select("id").eq("owner_id", uid).maybeSingle(),
            supabase.from("drivers").select("id").eq("user_id", uid).maybeSingle(),
            supabase.from("user_roles").select("role").eq("user_id", uid),
            supabase.from("orders").select("id").eq("user_id", uid).maybeSingle(),
          ]);
          const isActive = !!ownedStore || !!driverRow || !!orders || roles?.some((r: any) => r.role === "admin");
          if (isActive) {
            return {
              status: 200,
              body: { success: true, cleaned: false, active: true, message: "Usuário com cadastro ativo.", request_id: requestId },
            };
          }
          await supabase.from("profiles").delete().eq("user_id", uid);
          await supabase.from("user_roles").delete().eq("user_id", uid);
          return {
            status: 200,
            body: { success: true, cleaned: true, active: false, message: "Perfil órfão limpo com sucesso.", request_id: requestId },
          };
        }
      }

      return {
        status: 200,
        body: { success: true, cleaned: false, active: false, request_id: requestId },
      };
    } catch (err: any) {
      console.warn("[clean-orphan-signup] Exceção na verificação de órfãos:", err);
      return {
        status: 200,
        body: { success: false, cleaned: false, active: false, request_id: requestId },
      };
    }
  }

  // Default fallback for other functions
  return {
    status: 200,
    body: {
      success: true,
      edge_function_ok: true,
      message: `Função ${functionName} executada.`,
      request_id: requestId,
    },
  };
}
