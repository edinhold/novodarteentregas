import { useState, useEffect, useMemo, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { Settings, MessageCircle, Ruler, Calendar, Flame, CheckCircle2, Percent } from "lucide-react";

const DAYS_OF_WEEK = [
  { value: "0", label: "Domingo" },
  { value: "1", label: "Segunda-feira" },
  { value: "2", label: "Terça-feira" },
  { value: "3", label: "Quarta-feira (Padrão)" },
  { value: "4", label: "Quinta-feira" },
  { value: "5", label: "Sexta-feira" },
  { value: "6", label: "Sábado" },
];

const FeesConfigTab = () => {
  const queryClient = useQueryClient();
  const [loading, setLoading] = useState(false);
  const isSavingRef = useRef(false);
  const isInitializedRef = useRef(false);

  const [form, setForm] = useState({
    base_fee: "5.3",
    fee_per_km: "1.7",
    early_withdrawal_fee_percent: "10",
    withdrawal_fixed_fee: "1.00",
    payment_day: "3",
    app_fee_per_delivery: "2",
    whatsapp_number: "",
    recharge_url: "",
    min_km: "0",
    max_km: "0",
    round_km_up: false,
    dynamic_pricing_enabled: false,
    dynamic_fee_per_km: "0",
    multi_stop_enabled: false,
    multi_stop_extra_fee: "0",
  });

  const { data: rawConfig, isLoading: configLoading } = useQuery({
    queryKey: ["admin-delivery-config"],
    queryFn: async () => {
      // 1. Prioridade máxima: SELECT direto da tabela delivery_config (traz todos os campos do admin)
      try {
        const { data: tableData, error: tableError } = await supabase
          .from("delivery_config")
          .select("*")
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (!tableError && tableData) {
          return tableData;
        }
      } catch (e) {
        console.warn("[FeesConfigTab] Aviso ao buscar direto da tabela delivery_config:", e);
      }

      // 2. RPC get_admin_delivery_config (retorna JSONB com todos os campos)
      try {
        const { data: adminRpcData, error: adminRpcError } = await (supabase as any).rpc("get_admin_delivery_config");
        if (!adminRpcError && adminRpcData) {
          const item = Array.isArray(adminRpcData) ? adminRpcData[0] : adminRpcData;
          if (item) return item;
        }
      } catch (e) {
        console.warn("[FeesConfigTab] Aviso RPC get_admin_delivery_config:", e);
      }

      // 3. Fallback para get_public_delivery_config
      try {
        const { data: rpcData, error: rpcError } = await (supabase as any).rpc("get_public_delivery_config");
        if (!rpcError && rpcData) {
          const item = Array.isArray(rpcData) ? rpcData[0] : rpcData;
          if (item) return item;
        }
      } catch (e) {
        console.warn("[FeesConfigTab] Erro RPC get_public_delivery_config:", e);
      }

      return null;
    },
    staleTime: 1000 * 30,
  });

  const config = useMemo(() => {
    if (!rawConfig) return null;
    return Array.isArray(rawConfig) ? rawConfig[0] : rawConfig;
  }, [rawConfig]);

  // Realtime subscription para sincronizar alterações instantâneas em delivery_config
  useEffect(() => {
    const channel = supabase
      .channel("admin-fees-config-realtime")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "delivery_config" },
        () => {
          queryClient.invalidateQueries({ queryKey: ["admin-delivery-config"] });
          queryClient.invalidateQueries({ queryKey: ["delivery-config"] });
          queryClient.invalidateQueries({ queryKey: ["public-delivery-config"] });
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [queryClient]);

  useEffect(() => {
    // Inicializa o formulário apenas uma vez quando a config carregar, sem sobrescrever edições ativas
    if (config && !isInitializedRef.current && !isSavingRef.current) {
      isInitializedRef.current = true;
      const rawAppFee = (config as any).app_fee_per_delivery;
      const parsedAppFee = rawAppFee !== undefined && rawAppFee !== null && !isNaN(Number(rawAppFee))
        ? String(rawAppFee)
        : "2";

      const rawDynamicEnabled = (config as any).dynamic_pricing_enabled;
      const parsedDynamicEnabled = rawDynamicEnabled === true || rawDynamicEnabled === "true" || rawDynamicEnabled === 1 || rawDynamicEnabled === "1" || rawDynamicEnabled === "t";
      const rawDynamicFee = Number((config as any).dynamic_fee_per_km ?? 0);
      const parsedDynamicFee = parsedDynamicEnabled && !isNaN(rawDynamicFee) && rawDynamicFee > 0
        ? String(rawDynamicFee)
        : "0";

      setForm({
        base_fee: String(config.base_fee ?? "5.3"),
        fee_per_km: String(config.fee_per_km ?? "1.7"),
        early_withdrawal_fee_percent: String((config as any).early_withdrawal_fee_percent ?? 10),
        withdrawal_fixed_fee: String((config as any).withdrawal_fixed_fee ?? 1.00),
        payment_day: String((config as any).payment_day ?? 3),
        app_fee_per_delivery: parsedAppFee,
        whatsapp_number: (config as any).whatsapp_number || "",
        recharge_url: (config as any).recharge_url || "",
        min_km: String((config as any).min_km ?? 0),
        max_km: "0",
        round_km_up: !!(config as any).round_km_up,
        dynamic_pricing_enabled: parsedDynamicEnabled,
        dynamic_fee_per_km: parsedDynamicEnabled && Number(parsedDynamicFee) > 0 ? parsedDynamicFee : "",
        multi_stop_enabled: (config as any).multi_stop_enabled === true,
        multi_stop_extra_fee: String((config as any).multi_stop_extra_fee ?? 0),
      });
    }
  }, [config]);

  const regularKmFee = useMemo(() => {
    const val = parseFloat(form.fee_per_km);
    return isNaN(val) ? 0 : Math.max(0, val);
  }, [form.fee_per_km]);

  const dynamicKmFee = useMemo(() => {
    const val = parseFloat(form.dynamic_fee_per_km);
    return isNaN(val) ? 0 : Math.max(0, val);
  }, [form.dynamic_fee_per_km]);

  const totalEffectiveKmFee = useMemo(() => {
    if (!form.dynamic_pricing_enabled || dynamicKmFee <= 0) {
      return regularKmFee;
    }
    return regularKmFee + dynamicKmFee;
  }, [regularKmFee, dynamicKmFee, form.dynamic_pricing_enabled]);

  const appFeePercentNumber = useMemo(() => {
    const val = parseFloat(form.app_fee_per_delivery);
    return isNaN(val) ? 0 : Math.max(0, val);
  }, [form.app_fee_per_delivery]);

  // Persistência dedicada para quando alternar o switch
  const persistDynamicPricing = async (enabled: boolean, fee: number) => {
    isSavingRef.current = true;
    try {
      const baseFeeVal = isNaN(parseFloat(form.base_fee)) || parseFloat(form.base_fee) < 0 ? 5.4 : parseFloat(form.base_fee);
      const feePerKmVal = isNaN(parseFloat(form.fee_per_km)) || parseFloat(form.fee_per_km) < 0 ? 1.7 : parseFloat(form.fee_per_km);
      const minKmVal = isNaN(parseFloat(form.min_km)) ? 0 : Math.max(0, parseFloat(form.min_km));
      const maxKmVal = 0;
      const earlyWithdrawalFeePercentVal = isNaN(parseFloat(form.early_withdrawal_fee_percent)) ? 10 : Math.max(0, parseFloat(form.early_withdrawal_fee_percent));
      const withdrawalFixedFeeVal = isNaN(parseFloat(form.withdrawal_fixed_fee)) ? 1.00 : Math.max(0, parseFloat(form.withdrawal_fixed_fee));
      const paymentDayVal = isNaN(parseInt(form.payment_day, 10)) ? 3 : parseInt(form.payment_day, 10);
      const appFeePerDeliveryVal = isNaN(parseFloat(form.app_fee_per_delivery)) ? 2 : Math.max(0, parseFloat(form.app_fee_per_delivery));

      const isActuallyEnabled = enabled && fee > 0;
      const feeToPersist = isActuallyEnabled ? fee : 0;

      const directPayload: any = {
        dynamic_pricing_enabled: isActuallyEnabled,
        dynamic_fee_per_km: feeToPersist,
        updated_at: new Date().toISOString(),
      };

      let savedRecord: any = null;

      try {
        const { data: rpcData, error: rpcError } = await (supabase as any).rpc("update_delivery_config", {
          p_base_fee: baseFeeVal,
          p_fee_per_km: feePerKmVal,
          p_min_km: minKmVal,
          p_max_km: maxKmVal,
          p_round_km_up: form.round_km_up,
          p_dynamic_pricing_enabled: isActuallyEnabled,
          p_dynamic_fee_per_km: feeToPersist,
          p_early_withdrawal_fee_percent: earlyWithdrawalFeePercentVal,
          p_withdrawal_fixed_fee: withdrawalFixedFeeVal,
          p_payment_day: paymentDayVal,
          p_app_fee_per_delivery: appFeePerDeliveryVal,
          p_whatsapp_number: form.whatsapp_number.trim(),
          p_recharge_url: form.recharge_url.trim(),
        });
        if (!rpcError && rpcData) {
          savedRecord = Array.isArray(rpcData) ? rpcData[0] : rpcData;
          if (savedRecord?.id) {
            await supabase
              .from("delivery_config")
              .update({ multi_stop_extra_fee: multiStopExtraFeeVal } as any)
              .eq("id", savedRecord.id);
          }
        }
      } catch (e) {
        console.warn("[FeesConfigTab] Erro ao salvar switch via RPC:", e);
      }

      if (!savedRecord) {
        if (config?.id) {
          const { data } = await supabase
            .from("delivery_config")
            .update(directPayload)
            .eq("id", config.id)
            .select()
            .maybeSingle();
          if (data) savedRecord = data;
        } else {
          const { data } = await supabase
            .from("delivery_config")
            .update(directPayload)
            .neq("id", "00000000-0000-0000-0000-000000000000")
            .select()
            .maybeSingle();
          if (data) savedRecord = data;
        }
      }

      const recordToCache = savedRecord || { ...(config || {}), ...directPayload };
      queryClient.setQueryData(["admin-delivery-config"], recordToCache);
      queryClient.setQueryData(["delivery-config"], recordToCache);

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin-delivery-config"] }),
        queryClient.invalidateQueries({ queryKey: ["delivery-config"] }),
        queryClient.invalidateQueries({ queryKey: ["public-delivery-config"] }),
        queryClient.invalidateQueries({ queryKey: ["financial-delivery-config"] }),
      ]);
    } catch (err: any) {
      console.error("[FeesConfigTab] Erro ao persistir tarifa dinâmica:", err);
    } finally {
      setTimeout(() => {
        isSavingRef.current = false;
      }, 500);
    }
  };

  // Alternância da Tarifa Dinâmica no clique do Switch
  const handleToggleDynamicPricing = async (checked: boolean) => {
    if (checked) {
      const currentDynamicFee = parseFloat(form.dynamic_fee_per_km);
      const validDynamicFee = (!isNaN(currentDynamicFee) && currentDynamicFee > 0) ? currentDynamicFee : 0;

      // Atualiza o estado local imediatamente: o switch liga e abre o campo para digitação
      setForm(prev => ({
        ...prev,
        dynamic_pricing_enabled: true,
        dynamic_fee_per_km: validDynamicFee > 0 ? String(validDynamicFee) : "",
      }));

      if (validDynamicFee > 0) {
        await persistDynamicPricing(true, validDynamicFee);
        toast.success(`🔥 Tarifa dinâmica ATIVADA! (+ R$ ${validDynamicFee.toFixed(2)}/km)`);
      } else {
        toast.info("🔥 Tarifa dinâmica ligada! Digite abaixo o valor adicional por km e salve para aplicar.");
      }
    } else {
      // Desativa imediatamente no estado local e persiste no banco
      setForm(prev => ({
        ...prev,
        dynamic_pricing_enabled: false,
        dynamic_fee_per_km: "0",
      }));
      await persistDynamicPricing(false, 0);
      toast.success("✅ Tarifa dinâmica DESATIVADA! Nenhuma taxa extra será cobrada.");
    }
  };

  const handleToggleMultiStop = async (checked: boolean) => {
    setForm((prev) => ({ ...prev, multi_stop_enabled: checked }));
    isSavingRef.current = true;
    try {
      const payload = {
        multi_stop_enabled: checked,
        updated_at: new Date().toISOString(),
      };
      let savedRecord: any = null;
      if (config?.id) {
        const { data, error } = await supabase
          .from("delivery_config")
          .update(payload as any)
          .eq("id", config.id)
          .select()
          .maybeSingle();
        if (error) throw error;
        savedRecord = data;
      } else {
        const { data: existing } = await supabase.from("delivery_config").select("id").limit(1).maybeSingle();
        if (existing?.id) {
          const { data, error } = await supabase
            .from("delivery_config")
            .update(payload as any)
            .eq("id", existing.id)
            .select()
            .maybeSingle();
          if (error) throw error;
          savedRecord = data;
        }
      }

      const recordToCache = savedRecord || { ...(config || {}), ...payload };
      queryClient.setQueryData(["admin-delivery-config"], recordToCache);
      queryClient.setQueryData(["delivery-config"], recordToCache);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["delivery-config"] }),
        queryClient.invalidateQueries({ queryKey: ["public-delivery-config"] }),
      ]);
      toast.success(
        checked
          ? "Solicitações com múltiplas entregas ATIVADAS!"
          : "⏸️ Solicitações com múltiplas entregas PAUSADAS!"
      );
    } catch (err: any) {
      setForm((prev) => ({ ...prev, multi_stop_enabled: !checked }));
      toast.error(err?.message || "Erro ao atualizar configuração de múltiplas entregas.");
    } finally {
      setTimeout(() => {
        isSavingRef.current = false;
      }, 400);
    }
  };

  const handleSaveDynamicPricing = async () => {
    const parsedFee = parseFloat(form.dynamic_fee_per_km);
    if (form.dynamic_pricing_enabled && (isNaN(parsedFee) || parsedFee <= 0)) {
      toast.error("Por favor, digite um valor adicional por km válido maior que R$ 0,00.");
      return;
    }
    await handleSave();
  };

  const handleSave = async () => {
    const minKmVal = isNaN(parseFloat(form.min_km)) ? 0 : Math.max(0, parseFloat(form.min_km));
    const maxKmVal = 0;

    setLoading(true);
    isSavingRef.current = true;

    try {
      const baseFeeVal = isNaN(parseFloat(form.base_fee)) || parseFloat(form.base_fee) < 0 ? 5.4 : parseFloat(form.base_fee);
      const feePerKmVal = isNaN(parseFloat(form.fee_per_km)) || parseFloat(form.fee_per_km) < 0 ? 1.7 : parseFloat(form.fee_per_km);
      const earlyWithdrawalFeePercentVal = isNaN(parseFloat(form.early_withdrawal_fee_percent)) ? 10 : Math.max(0, parseFloat(form.early_withdrawal_fee_percent));
      const withdrawalFixedFeeVal = isNaN(parseFloat(form.withdrawal_fixed_fee)) ? 1.00 : Math.max(0, parseFloat(form.withdrawal_fixed_fee));
      const paymentDayVal = isNaN(parseInt(form.payment_day, 10)) ? 3 : parseInt(form.payment_day, 10);
      const appFeePerDeliveryVal = isNaN(parseFloat(form.app_fee_per_delivery)) ? 2 : Math.max(0, parseFloat(form.app_fee_per_delivery));
      
      // GARANTIA TOTAL: A taxa dinâmica só tem valor se estiver ATIVADA e com valor MAIOR que 0
      const parsedDynFee = parseFloat(form.dynamic_fee_per_km);
      const dynamicFeePerKmVal = (form.dynamic_pricing_enabled && !isNaN(parsedDynFee) && parsedDynFee > 0)
        ? parsedDynFee
        : 0;
      const dynamicPricingEnabledVal = form.dynamic_pricing_enabled && dynamicFeePerKmVal > 0;
      const parsedMultiExtraFee = parseFloat(form.multi_stop_extra_fee);
      const multiStopExtraFeeVal = isNaN(parsedMultiExtraFee) || parsedMultiExtraFee < 0 ? 0 : Math.round(parsedMultiExtraFee * 100) / 100;

      let savedRecord: any = null;

      // 1. Tenta salvar via RPC dedicada SECURITY DEFINER com permissão direta
      try {
        const { data: rpcData, error: rpcError } = await (supabase as any).rpc("update_delivery_config", {
          p_base_fee: baseFeeVal,
          p_fee_per_km: feePerKmVal,
          p_min_km: minKmVal,
          p_max_km: maxKmVal,
          p_round_km_up: form.round_km_up,
          p_dynamic_pricing_enabled: dynamicPricingEnabledVal,
          p_dynamic_fee_per_km: dynamicFeePerKmVal,
          p_early_withdrawal_fee_percent: earlyWithdrawalFeePercentVal,
          p_withdrawal_fixed_fee: withdrawalFixedFeeVal,
          p_payment_day: paymentDayVal,
          p_app_fee_per_delivery: appFeePerDeliveryVal,
          p_whatsapp_number: form.whatsapp_number.trim(),
          p_recharge_url: form.recharge_url.trim(),
        });
        if (!rpcError && rpcData) {
          savedRecord = Array.isArray(rpcData) ? rpcData[0] : rpcData;
          if (savedRecord?.id) {
            await supabase
              .from("delivery_config")
              .update({ multi_stop_extra_fee: multiStopExtraFeeVal } as any)
              .eq("id", savedRecord.id);
          }
        }
      } catch (rpcErr) {
        console.warn("[FeesConfigTab] RPC update_delivery_config indisponível, tentando update direto:", rpcErr);
      }

      // 2. Se a RPC não foi executada ou falhou, realiza update/insert direto na tabela
      if (!savedRecord) {
        const payload: any = {
          base_fee: baseFeeVal,
          fee_per_km: feePerKmVal,
          early_withdrawal_fee_percent: earlyWithdrawalFeePercentVal,
          withdrawal_fixed_fee: withdrawalFixedFeeVal,
          payment_day: paymentDayVal,
          app_fee_per_delivery: appFeePerDeliveryVal,
          whatsapp_number: form.whatsapp_number.trim(),
          recharge_url: form.recharge_url.trim(),
          min_km: minKmVal,
          max_km: maxKmVal,
          round_km_up: form.round_km_up,
          dynamic_pricing_enabled: dynamicPricingEnabledVal,
          dynamic_fee_per_km: dynamicFeePerKmVal,
          multi_stop_enabled: form.multi_stop_enabled,
          multi_stop_extra_fee: multiStopExtraFeeVal,
          updated_at: new Date().toISOString(),
        };

        if (config?.id) {
          const { data: updated, error } = await supabase
            .from("delivery_config")
            .update(payload)
            .eq("id", config.id)
            .select()
            .maybeSingle();

          if (error) throw error;
          savedRecord = updated || payload;
        } else {
          // Busca registro existente ou insere
          const { data: existing } = await supabase.from("delivery_config").select("id").limit(1).maybeSingle();
          if (existing?.id) {
            const { data: updated, error } = await supabase
              .from("delivery_config")
              .update(payload)
              .eq("id", existing.id)
              .select()
              .maybeSingle();

            if (error) throw error;
            savedRecord = updated || payload;
          } else {
            const { data: inserted, error } = await supabase
              .from("delivery_config")
              .insert(payload)
              .select()
              .maybeSingle();

            if (error) throw error;
            savedRecord = inserted || payload;
          }
        }
      }

      // Atualiza o cache imediatamente com o registro salvo com sucesso
      if (savedRecord) {
        queryClient.setQueryData(["admin-delivery-config"], savedRecord);
        queryClient.setQueryData(["delivery-config"], savedRecord);
        setForm(prev => ({
          ...prev,
          dynamic_pricing_enabled: dynamicPricingEnabledVal,
          dynamic_fee_per_km: dynamicPricingEnabledVal ? String(dynamicFeePerKmVal) : "0",
        }));
      }

      if (dynamicPricingEnabledVal) {
        toast.success(`Configurações salvas! 🔥 Tarifa dinâmica ATIVADA (+ R$ ${dynamicFeePerKmVal.toFixed(2)}/km)`);
      } else {
        toast.success("Configuração de taxas salva com sucesso!");
      }

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin-delivery-config"] }),
        queryClient.invalidateQueries({ queryKey: ["delivery-config"] }),
        queryClient.invalidateQueries({ queryKey: ["public-delivery-config"] }),
        queryClient.invalidateQueries({ queryKey: ["financial-delivery-config"] }),
      ]);
    } catch (err: any) {
      console.error("[FeesConfigTab] Erro ao salvar taxas:", err);
      toast.error(err.message || "Erro ao salvar configuração de taxas.");
    } finally {
      setLoading(false);
      setTimeout(() => {
        isSavingRef.current = false;
      }, 500);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2">
          <Settings className="w-4 h-4" /> Configuração de Taxas e Precificação
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 max-w-md">
        <div className="space-y-2">
          <Label>Taxa base de entrega (R$)</Label>
          <Input 
            type="number" 
            step="0.1" 
            value={form.base_fee} 
            onChange={(e) => setForm(f => ({ ...f, base_fee: e.target.value }))} 
          />
          <p className="text-xs text-muted-foreground">Valor fixo de partida cobrado em toda corrida</p>
        </div>

        <div className="space-y-2">
          <Label>Taxa por km regular (R$/km)</Label>
          <Input 
            type="number" 
            step="0.1" 
            value={form.fee_per_km} 
            onChange={(e) => setForm(f => ({ ...f, fee_per_km: e.target.value }))} 
          />
          <p className="text-xs text-muted-foreground">Valor por quilômetro percorrido em condições normais</p>
        </div>

        {/* Tarifa Dinâmica de Corridas */}
        <div className="border-t pt-4 mt-4 space-y-3 bg-amber-500/5 p-4 rounded-lg border border-amber-500/30">
          <div className="flex items-center justify-between">
            <Label className="flex items-center gap-2 font-bold text-amber-700 dark:text-amber-400">
              <Flame className="w-5 h-5 text-amber-500 fill-amber-500" /> Tarifa Dinâmica (Horário de Pico / Alta Demanda)
            </Label>
            <Switch 
              checked={form.dynamic_pricing_enabled} 
              onCheckedChange={handleToggleDynamicPricing} 
            />
          </div>
          <p className="text-xs text-muted-foreground">
            Quando ativada, o valor adicional configurado abaixo é <strong>SOMADO</strong> ao valor do km normal (R$ {form.fee_per_km}/km).
          </p>

          {form.dynamic_pricing_enabled && (
            <div className="space-y-3 pt-2">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Valor Adicional Dinâmico por KM (+ R$/km)</Label>
                <Input 
                  type="number" 
                  step="0.1" 
                  min="0" 
                  value={form.dynamic_fee_per_km} 
                  onChange={(e) => setForm(f => ({ ...f, dynamic_fee_per_km: e.target.value }))} 
                  placeholder="0.00 (digite o valor a cobrar)"
                />
                <p className="text-[11px] text-muted-foreground">
                  A taxa dinâmica só terá acréscimo quando você preencher um valor maior que R$ 0,00 e salvar.
                </p>
              </div>

              {/* Box de cálculo em tempo real */}
              <div className="p-3 bg-amber-500/10 rounded-md border border-amber-500/20 text-xs space-y-1.5 text-amber-900 dark:text-amber-200">
                <div className="flex justify-between">
                  <span>Taxa Base Regular por KM:</span>
                  <strong>R$ {regularKmFee.toFixed(2)}/km</strong>
                </div>
                <div className="flex justify-between text-amber-600 dark:text-amber-400 font-medium">
                  <span>+ Adicional Dinâmico:</span>
                  <strong>{dynamicKmFee > 0 ? `+ R$ ${dynamicKmFee.toFixed(2)}/km` : "R$ 0,00 (Nenhum valor configurado)"}</strong>
                </div>
                <div className="border-t border-amber-500/30 pt-1.5 flex justify-between font-bold text-sm text-amber-700 dark:text-amber-300">
                  <span>= Taxa Total Cobrada por KM:</span>
                  <span>R$ {totalEffectiveKmFee.toFixed(2)}/km</span>
                </div>
                <div className="text-[11px] text-muted-foreground flex items-center gap-1 pt-1">
                  <CheckCircle2 className="w-3.5 h-3.5 text-amber-600" />
                  {dynamicKmFee > 0
                    ? `As lojas e motoristas pagarão/receberão com base em R$ ${totalEffectiveKmFee.toFixed(2)}/km`
                    : "Sem valor configurado. Nenhuma taxa extra será cobrada das lojas ou repassada aos motoristas."
                  }
                </div>
              </div>

              <Button
                type="button"
                size="sm"
                onClick={handleSaveDynamicPricing}
                disabled={loading}
                className="w-full bg-amber-600 hover:bg-amber-700 text-white font-medium"
              >
                {loading ? "Salvando..." : "Salvar Tarifa Dinâmica"}
              </Button>
            </div>
          )}
        </div>
        
        <div className="border-t pt-4 mt-4 space-y-2">
          <Label className="flex items-center gap-2"><Ruler className="w-4 h-4" /> Regras de Quilometragem</Label>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-2">
            <Label>Km mínimo</Label>
            <Input type="number" step="0.5" min="0" value={form.min_km} onChange={(e) => setForm(f => ({ ...f, min_km: e.target.value }))} />
            <p className="text-xs text-muted-foreground">0 = sem mínimo</p>
          </div>
          <div className="space-y-2">
            <Label>Km máximo</Label>
            <Input type="number" value="0" disabled readOnly />
            <p className="text-xs text-muted-foreground">Sem limite — cálculo rigoroso de todo o km rodado</p>
          </div>
        </div>
        <div className="flex items-center justify-between">
          <div>
            <Label>Arredondar km para cima</Label>
            <p className="text-xs text-muted-foreground">Cobrar apenas quilômetros cheios (ex: 3.2km → 4km)</p>
          </div>
          <Switch checked={form.round_km_up} onCheckedChange={(v) => setForm(f => ({ ...f, round_km_up: v }))} />
        </div>

        {/* Controle de Solicitações com Múltiplas Entregas */}
        <div
          className={`space-y-3 p-3 rounded-lg border transition-colors ${
            form.multi_stop_enabled
              ? "bg-emerald-500/10 border-emerald-500/30"
              : "bg-amber-500/10 border-amber-500/30"
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="space-y-0.5">
              <Label className="font-semibold flex items-center gap-2">
                Solicitações com Múltiplas Entregas
                <span
                  className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                    form.multi_stop_enabled
                      ? "bg-emerald-600 text-white"
                      : "bg-amber-600 text-white"
                  }`}
                >
                  {form.multi_stop_enabled ? "Ativo" : "Pausado"}
                </span>
              </Label>
              <p className="text-xs text-muted-foreground">
                {form.multi_stop_enabled
                  ? "Lojistas podem adicionar até 10 paradas na mesma rota."
                  : "Pausado: lojistas enviam apenas uma entrega por chamada."}
              </p>
            </div>
            <Switch
              checked={form.multi_stop_enabled}
              onCheckedChange={handleToggleMultiStop}
            />
          </div>

          <div className="pt-2 border-t border-border/40 space-y-1">
            <Label htmlFor="multi-stop-extra-fee" className="text-xs font-medium">
              Valor adicional por parada extra (R$) — opcional
            </Label>
            <Input
              id="multi-stop-extra-fee"
              type="number"
              step="0.10"
              min="0"
              placeholder="0.00"
              value={form.multi_stop_extra_fee}
              onChange={(e) => setForm((f) => ({ ...f, multi_stop_extra_fee: e.target.value }))}
              className="max-w-[180px]"
            />
            <p className="text-[11px] text-muted-foreground">
              Se ficar em 0, cobra apenas Taxa de Saída (1x) + KM total encadeado.
            </p>
          </div>
        </div>

        {/* Taxa do App por Corrida (%) com visualização explicativa */}
        <div className="space-y-3 border-t pt-4 mt-4 bg-muted/20 p-3 rounded-lg border">
          <div className="flex items-center justify-between">
            <Label className="flex items-center gap-2 font-semibold">
              <Percent className="w-4 h-4 text-primary" /> Taxa do app por corrida (%)
            </Label>
            <span className="text-xs font-bold px-2 py-0.5 rounded bg-primary/10 text-primary">
              {appFeePercentNumber}%
            </span>
          </div>
          <Input 
            type="number" 
            step="0.5" 
            min="0" 
            max="100" 
            value={form.app_fee_per_delivery} 
            onChange={(e) => setForm(f => ({ ...f, app_fee_per_delivery: e.target.value }))} 
            placeholder="Ex: 2.0"
          />
          <p className="text-xs text-muted-foreground">
            Porcentagem que o aplicativo retém de cada corrida realizada pelos entregadores.
          </p>

          <div className="p-2.5 bg-background rounded border text-xs space-y-1 text-muted-foreground">
            <div className="flex justify-between">
              <span>Exemplo corrida de R$ 10,00:</span>
              <span className="font-semibold text-foreground">
                Retenção App ({appFeePercentNumber}%): R$ {((10 * appFeePercentNumber) / 100).toFixed(2).replace(".", ",")}
              </span>
            </div>
            <div className="flex justify-between text-emerald-600 dark:text-emerald-400 font-medium">
              <span>Líquido para o motorista:</span>
              <span>R$ {(Math.max(0, 10 - (10 * appFeePercentNumber) / 100)).toFixed(2).replace(".", ",")}</span>
            </div>
          </div>
        </div>

        {/* Regras de Saques e Adiantamentos de Motoristas */}
        <div className="border-t pt-4 mt-4 space-y-3">
          <Label className="flex items-center gap-2 font-bold text-foreground">
            <Calendar className="w-4 h-4 text-primary" /> Regras de Saques e Adiantamentos
          </Label>

          <div className="space-y-2">
            <Label>Dia Oficial de Saque (Sem taxa de adiantamento)</Label>
            <Select value={form.payment_day} onValueChange={(val) => setForm(f => ({ ...f, payment_day: val }))}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Selecione o dia da semana" />
              </SelectTrigger>
              <SelectContent>
                {DAYS_OF_WEEK.map((d) => (
                  <SelectItem key={d.value} value={d.value}>
                    {d.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              Dia da semana em que os motoristas podem solicitar saque sem cobrança da taxa de adiantamento.
            </p>
          </div>

          <div className="space-y-2">
            <Label>Taxa de Manutenção no Dia Oficial (R$)</Label>
            <Input 
              type="number" 
              step="0.5" 
              min="0" 
              value={form.withdrawal_fixed_fee} 
              onChange={(e) => setForm(f => ({ ...f, withdrawal_fixed_fee: e.target.value }))} 
            />
            <p className="text-xs text-muted-foreground">
              Valor fixo de manutenção cobrado no dia oficial de saque (ex: R$ 1,00).
            </p>
          </div>

          <div className="space-y-2">
            <Label>Taxa de Adiantamento nos Demais Dias (%)</Label>
            <Input 
              type="number" 
              step="1" 
              min="0" 
              max="100" 
              value={form.early_withdrawal_fee_percent} 
              onChange={(e) => setForm(f => ({ ...f, early_withdrawal_fee_percent: e.target.value }))} 
            />
            <p className="text-xs text-muted-foreground">
              Porcentagem descontada em solicitações de adiantamento feitas fora do dia oficial de saque.
            </p>
          </div>
        </div>

        <div className="border-t pt-4 mt-4 space-y-2">
          <Label className="flex items-center gap-2"><MessageCircle className="w-4 h-4 text-[#25D366]" /> Número do WhatsApp</Label>
          <Input placeholder="5511999999999" value={form.whatsapp_number} onChange={(e) => setForm(f => ({ ...f, whatsapp_number: e.target.value }))} />
          <p className="text-xs text-muted-foreground">Número com código do país (ex: 5511999999999). Deixe vazio para desativar o botão flutuante.</p>
        </div>
        <div className="space-y-2">
          <Label className="flex items-center gap-2">🔗 Link de Compra de Recarga</Label>
          <Input placeholder="https://seusite.com/recargas" value={form.recharge_url} onChange={(e) => setForm(f => ({ ...f, recharge_url: e.target.value }))} />
          <p className="text-xs text-muted-foreground">URL do site para compra de créditos. Aparecerá como botão no painel da loja.</p>
        </div>
        <Button onClick={handleSave} disabled={loading || configLoading} className="w-full">
          {loading ? "Salvando taxas..." : "Salvar Configuração"}
        </Button>
      </CardContent>
    </Card>
  );
};

export default FeesConfigTab;
