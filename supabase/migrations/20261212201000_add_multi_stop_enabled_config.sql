-- Migration: Adiciona flag multi_stop_enabled em delivery_config (pausada por padrão)
-- e expõe o campo em get_public_delivery_config para controle em tempo real pelo Painel Admin.

ALTER TABLE public.delivery_config
  ADD COLUMN IF NOT EXISTS multi_stop_enabled boolean NOT NULL DEFAULT false;

DROP FUNCTION IF EXISTS public.get_public_delivery_config() CASCADE;

CREATE OR REPLACE FUNCTION public.get_public_delivery_config()
RETURNS TABLE(
  id uuid,
  base_fee numeric,
  fee_per_km numeric,
  min_km numeric,
  max_km numeric,
  round_km_up boolean,
  promo_credit_percent numeric,
  payment_day integer,
  early_withdrawal_fee_percent numeric,
  withdrawal_fixed_fee numeric,
  app_fee_per_delivery numeric,
  dynamic_pricing_enabled boolean,
  dynamic_fee_per_km numeric,
  multi_stop_enabled boolean,
  whatsapp_number text,
  recharge_url text,
  updated_at timestamp with time zone
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT
    id,
    COALESCE(base_fee, 5.30) AS base_fee,
    COALESCE(fee_per_km, 1.70) AS fee_per_km,
    COALESCE(min_km, 0) AS min_km,
    COALESCE(max_km, 0) AS max_km,
    COALESCE(round_km_up, false) AS round_km_up,
    COALESCE(promo_credit_percent, 0) AS promo_credit_percent,
    COALESCE(payment_day, 3) AS payment_day,
    COALESCE(early_withdrawal_fee_percent, 10) AS early_withdrawal_fee_percent,
    COALESCE(withdrawal_fixed_fee, 1.00) AS withdrawal_fixed_fee,
    COALESCE(app_fee_per_delivery, 2) AS app_fee_per_delivery,
    COALESCE(dynamic_pricing_enabled, false) AS dynamic_pricing_enabled,
    CASE
      WHEN COALESCE(dynamic_pricing_enabled, false) IS TRUE THEN GREATEST(0, COALESCE(dynamic_fee_per_km, 0))
      ELSE 0
    END AS dynamic_fee_per_km,
    COALESCE(multi_stop_enabled, false) AS multi_stop_enabled,
    COALESCE(whatsapp_number, '') AS whatsapp_number,
    COALESCE(recharge_url, '') AS recharge_url,
    updated_at
  FROM public.delivery_config
  ORDER BY updated_at DESC NULLS LAST
  LIMIT 1;
$function$;

GRANT EXECUTE ON FUNCTION public.get_public_delivery_config() TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
