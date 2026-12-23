-- Migration: Adiciona coluna opcional multi_stop_extra_fee em delivery_config
-- e atualiza get_public_delivery_config() + create_delivery_group() para aplicar
-- valor_total = taxa_saida + (distance_km * valor_por_km) + ((qtd_paradas - 1) * valor_parada_extra)
-- Sem alterar absolutamente nada na função de entregas simples (deduct_credits_for_delivery).

ALTER TABLE public.delivery_config
  ADD COLUMN IF NOT EXISTS multi_stop_extra_fee numeric NOT NULL DEFAULT 0;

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
  multi_stop_extra_fee numeric,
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
    GREATEST(0, COALESCE(multi_stop_extra_fee, 0)) AS multi_stop_extra_fee,
    COALESCE(whatsapp_number, '') AS whatsapp_number,
    COALESCE(recharge_url, '') AS recharge_url,
    updated_at
  FROM public.delivery_config
  ORDER BY updated_at DESC NULLS LAST
  LIMIT 1;
$function$;

GRANT EXECUTE ON FUNCTION public.get_public_delivery_config() TO anon, authenticated, service_role;

DROP FUNCTION IF EXISTS public.create_delivery_group(uuid, text, jsonb, uuid, text);

CREATE OR REPLACE FUNCTION public.create_delivery_group(
  p_group_id uuid,
  p_group_name text,
  p_items jsonb,
  p_restaurant_id uuid DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_store_owner_id uuid := auth.uid();
  v_restaurant_id uuid := p_restaurant_id;
  v_store_lat numeric;
  v_store_lng numeric;
  v_base_fee numeric := 5.30;
  v_fee_per_km numeric := 1.70;
  v_min_km numeric := 0;
  v_round_km_up boolean := false;
  v_dynamic_enabled boolean := false;
  v_dynamic_fee_per_km numeric := 0;
  v_effective_fee_per_km numeric := 1.70;
  v_extra_stop_fee numeric := 0;
  v_current_credits numeric;
  v_total_distance numeric := 0;
  v_total_km_cost numeric := 0;
  v_extra_stops_cost numeric := 0;
  v_total_cost numeric := 0;
  v_items_count integer;
  v_item jsonb;
  v_item_index integer := 0;
  v_allocated_km_cost numeric := 0;
  v_item_km_cost numeric := 0;
  v_item_credit_cost numeric := 0;
  v_pickup_address text;
  v_delivery_address text;
  v_notes text;
  v_distance_km numeric;
  v_delivery_lat numeric;
  v_delivery_lng numeric;
  v_created_ids uuid[] := ARRAY[]::uuid[];
  v_new_id uuid;
BEGIN
  IF v_store_owner_id IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado';
  END IF;

  IF v_restaurant_id IS NULL THEN
    SELECT id, latitude, longitude INTO v_restaurant_id, v_store_lat, v_store_lng
    FROM public.restaurants
    WHERE owner_id = v_store_owner_id
    ORDER BY created_at DESC
    LIMIT 1;
  ELSE
    SELECT latitude, longitude INTO v_store_lat, v_store_lng
    FROM public.restaurants
    WHERE id = v_restaurant_id;
  END IF;

  SELECT
    base_fee,
    fee_per_km,
    min_km,
    round_km_up,
    dynamic_pricing_enabled,
    dynamic_fee_per_km,
    multi_stop_extra_fee
  INTO
    v_base_fee,
    v_fee_per_km,
    v_min_km,
    v_round_km_up,
    v_dynamic_enabled,
    v_dynamic_fee_per_km,
    v_extra_stop_fee
  FROM public.delivery_config
  ORDER BY updated_at DESC NULLS LAST
  LIMIT 1;

  v_base_fee := COALESCE(v_base_fee, 5.30);
  v_fee_per_km := COALESCE(v_fee_per_km, 1.70);
  v_extra_stop_fee := GREATEST(0, COALESCE(v_extra_stop_fee, 0));

  IF COALESCE(v_dynamic_enabled, false) IS TRUE AND COALESCE(v_dynamic_fee_per_km, 0) > 0 THEN
    v_effective_fee_per_km := v_dynamic_fee_per_km;
  ELSE
    v_effective_fee_per_km := v_fee_per_km;
  END IF;

  IF v_effective_fee_per_km < 0 THEN v_effective_fee_per_km := 1.70; END IF;

  v_min_km := GREATEST(COALESCE(v_min_km, 0), 0);
  v_round_km_up := COALESCE(v_round_km_up, false);

  v_items_count := jsonb_array_length(p_items);
  IF v_items_count = 0 THEN
    RAISE EXCEPTION 'A lista de entregas do grupo não pode estar vazia';
  END IF;
  IF v_items_count > 10 THEN
    RAISE EXCEPTION 'Limite máximo de 10 paradas por rota múltipla excedido';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_distance_km := COALESCE((v_item->>'distance_km')::numeric, 0);
    IF v_distance_km <= 0 THEN
      v_distance_km := GREATEST(v_min_km, 1.0);
    END IF;
    v_total_distance := v_total_distance + v_distance_km;
  END LOOP;

  IF v_round_km_up AND v_total_distance > 0 THEN
    v_total_distance := ceil(v_total_distance);
  ELSIF v_total_distance > 0 THEN
    v_total_distance := round(v_total_distance, 1);
  END IF;

  IF v_min_km > 0 AND v_total_distance < v_min_km THEN
    v_total_distance := v_min_km;
  END IF;

  v_total_km_cost := round(v_effective_fee_per_km * v_total_distance, 2);
  v_extra_stops_cost := round(GREATEST(v_items_count - 1, 0) * v_extra_stop_fee, 2);
  v_total_cost := round(v_base_fee + v_total_km_cost + v_extra_stops_cost, 2);

  SELECT balance INTO v_current_credits
  FROM public.store_credits
  WHERE user_id = v_store_owner_id
  FOR UPDATE;

  IF v_current_credits IS NULL OR v_current_credits < v_total_cost THEN
    RAISE EXCEPTION 'Créditos insuficientes para o grupo (Necessário R$ %, Possui R$ %)', v_total_cost, COALESCE(v_current_credits, 0);
  END IF;

  UPDATE public.store_credits
  SET balance = round(balance - v_total_cost, 2),
      updated_at = now()
  WHERE user_id = v_store_owner_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_item_index := v_item_index + 1;
    v_pickup_address := v_item->>'pickup_address';
    v_delivery_address := v_item->>'delivery_address';
    v_notes := COALESCE(v_item->>'notes', p_notes);
    v_distance_km := GREATEST(round(COALESCE((v_item->>'distance_km')::numeric, v_total_distance / v_items_count), 1), 0.1);
    v_delivery_lat := NULLIF(v_item->>'delivery_lat', '')::numeric;
    v_delivery_lng := NULLIF(v_item->>'delivery_lng', '')::numeric;

    IF v_item_index = v_items_count THEN
      v_item_km_cost := GREATEST(v_total_km_cost - v_allocated_km_cost, 0);
    ELSE
      v_item_km_cost := round(v_effective_fee_per_km * v_distance_km, 2);
      v_allocated_km_cost := v_allocated_km_cost + v_item_km_cost;
    END IF;

    -- Taxa de saída cobrada uma única vez na Parada 1; paradas extras recebem v_extra_stop_fee opcional
    IF v_item_index = 1 THEN
      v_item_credit_cost := round(v_base_fee + v_item_km_cost, 2);
    ELSE
      v_item_credit_cost := round(v_item_km_cost + v_extra_stop_fee, 2);
    END IF;

    INSERT INTO public.delivery_requests (
      group_id,
      store_owner_id,
      restaurant_id,
      pickup_address,
      pickup_lat,
      pickup_lng,
      delivery_address,
      delivery_lat,
      delivery_lng,
      notes,
      credit_cost,
      driver_fee,
      distance_km,
      status
    ) VALUES (
      p_group_id,
      v_store_owner_id,
      v_restaurant_id,
      v_pickup_address,
      v_store_lat,
      v_store_lng,
      v_delivery_address,
      v_delivery_lat,
      v_delivery_lng,
      v_notes,
      v_item_credit_cost,
      v_item_credit_cost,
      v_distance_km,
      'pending'
    )
    RETURNING id INTO v_new_id;

    v_created_ids := array_append(v_created_ids, v_new_id);
  END LOOP;

  RETURN jsonb_build_object(
    'group_id', p_group_id,
    'created_ids', v_created_ids,
    'total_distance_km', v_total_distance,
    'base_fee', v_base_fee,
    'extra_stop_fee', v_extra_stop_fee,
    'extra_stops_cost', v_extra_stops_cost,
    'total_cost', v_total_cost,
    'items_count', v_items_count
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.create_delivery_group(uuid, text, jsonb, uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
