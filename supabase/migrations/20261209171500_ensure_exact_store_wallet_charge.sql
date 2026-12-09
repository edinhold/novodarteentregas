-- Migration: Garante cobrança exata da carteira do lojista (store_credits) em deduct_credits_for_delivery
-- e unicidade de store_credits por user_id.

-- 1. Consolida eventuais registros duplicados em store_credits e garante índice único por user_id
DO $$
BEGIN
  WITH grouped AS (
    SELECT
      user_id,
      MIN(id::text)::uuid AS keep_id,
      SUM(COALESCE(balance, 0)) AS total_balance,
      COUNT(*) AS row_count
    FROM public.store_credits
    GROUP BY user_id
    HAVING COUNT(*) > 1
  )
  UPDATE public.store_credits sc
  SET balance = g.total_balance, updated_at = now()
  FROM grouped g
  WHERE sc.id = g.keep_id;

  DELETE FROM public.store_credits sc
  USING (
    SELECT user_id, MIN(id::text)::uuid AS keep_id
    FROM public.store_credits
    GROUP BY user_id
    HAVING COUNT(*) > 1
  ) dup
  WHERE sc.user_id = dup.user_id AND sc.id <> dup.keep_id;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS store_credits_user_id_uidx ON public.store_credits(user_id);

-- 2. Garante a versão rigorosa de deduct_credits_for_delivery sem teto max_km e com leitura ordenada da delivery_config
CREATE OR REPLACE FUNCTION public.deduct_credits_for_delivery(
  p_pickup_address text,
  p_delivery_address text,
  p_notes text DEFAULT NULL::text,
  p_restaurant_id uuid DEFAULT NULL::uuid,
  p_distance_km numeric DEFAULT 0,
  p_preferred_driver_id uuid DEFAULT NULL::uuid
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_base_fee numeric;
  v_fee_per_km numeric;
  v_dynamic_pricing_enabled boolean;
  v_dynamic_fee_per_km numeric;
  v_effective_fee_per_km numeric;
  v_min_km numeric;
  v_round_km_up boolean;
  v_delivery_cost numeric;
  v_caller_id uuid;
  v_store_owner_id uuid;
  v_current_credits numeric;
  v_request_id uuid;
  v_effective_km numeric;
  v_store_lat numeric;
  v_store_lng numeric;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Não autenticado';
  END IF;

  IF p_restaurant_id IS NOT NULL THEN
    SELECT owner_id, latitude, longitude INTO v_store_owner_id, v_store_lat, v_store_lng
    FROM public.restaurants WHERE id = p_restaurant_id;
  END IF;

  IF v_store_owner_id IS NULL THEN
    SELECT id, owner_id, latitude, longitude INTO p_restaurant_id, v_store_owner_id, v_store_lat, v_store_lng
    FROM public.restaurants WHERE owner_id = v_caller_id LIMIT 1;
  END IF;

  IF v_store_owner_id IS NULL THEN
    v_store_owner_id := v_caller_id;
  END IF;

  IF v_caller_id <> v_store_owner_id AND NOT public.has_role(v_caller_id, 'admin'::app_role) THEN
    RAISE EXCEPTION 'Sem permissão para chamar entregador para esta loja';
  END IF;

  IF v_store_lat IS NULL OR v_store_lng IS NULL OR v_store_lat < -15.80 OR v_store_lat > -15.35 OR v_store_lng < -54.55 OR v_store_lng > -54.05 THEN
    SELECT latitude, longitude INTO v_store_lat, v_store_lng
    FROM public.restaurants
    WHERE owner_id = v_store_owner_id
    LIMIT 1;
  END IF;

  IF v_store_lat IS NULL OR v_store_lng IS NULL THEN
    v_store_lat := -15.5561;
    v_store_lng := -54.3011;
  END IF;

  SELECT
    base_fee,
    fee_per_km,
    dynamic_pricing_enabled,
    dynamic_fee_per_km,
    min_km,
    round_km_up
  INTO
    v_base_fee,
    v_fee_per_km,
    v_dynamic_pricing_enabled,
    v_dynamic_fee_per_km,
    v_min_km,
    v_round_km_up
  FROM public.delivery_config
  ORDER BY updated_at DESC NULLS LAST
  LIMIT 1;

  v_base_fee := COALESCE(v_base_fee, 5.40);
  IF v_base_fee < 0 THEN v_base_fee := 5.40; END IF;

  v_fee_per_km := COALESCE(v_fee_per_km, 1.70);
  IF v_fee_per_km < 0 THEN v_fee_per_km := 1.70; END IF;

  v_dynamic_pricing_enabled := COALESCE(v_dynamic_pricing_enabled, false);
  v_dynamic_fee_per_km := COALESCE(v_dynamic_fee_per_km, 0);

  IF v_dynamic_pricing_enabled IS TRUE AND v_dynamic_fee_per_km > 0 THEN
    v_effective_fee_per_km := v_fee_per_km + v_dynamic_fee_per_km;
  ELSE
    v_effective_fee_per_km := v_fee_per_km;
  END IF;

  IF v_effective_fee_per_km < 0 THEN v_effective_fee_per_km := 1.70; END IF;

  v_min_km := GREATEST(COALESCE(v_min_km, 0), 0);
  v_round_km_up := COALESCE(v_round_km_up, false);

  v_effective_km := COALESCE(p_distance_km, 0);

  IF v_effective_km <= 0 THEN
    IF v_min_km > 0 THEN
      v_effective_km := v_min_km;
    ELSE
      v_effective_km := 1.0;
    END IF;
  END IF;

  IF v_round_km_up AND v_effective_km > 0 THEN
    v_effective_km := ceil(v_effective_km);
  ELSIF v_effective_km > 0 THEN
    v_effective_km := round(v_effective_km, 1);
  END IF;

  IF v_min_km > 0 AND v_effective_km < v_min_km THEN
    v_effective_km := v_min_km;
  END IF;

  v_delivery_cost := round(v_base_fee + round(v_effective_fee_per_km * v_effective_km, 2), 2);

  SELECT balance INTO v_current_credits
  FROM public.store_credits
  WHERE user_id = v_store_owner_id
  FOR UPDATE;

  IF v_current_credits IS NULL OR v_current_credits < v_delivery_cost THEN
    RAISE EXCEPTION 'Créditos insuficientes (Necessário R$ %, Possui R$ %)', round(v_delivery_cost, 2), round(COALESCE(v_current_credits, 0), 2);
  END IF;

  UPDATE public.store_credits
  SET balance = round(balance - v_delivery_cost, 2),
      updated_at = now()
  WHERE user_id = v_store_owner_id;

  INSERT INTO public.delivery_requests (
    store_owner_id,
    restaurant_id,
    pickup_address,
    pickup_lat,
    pickup_lng,
    delivery_address,
    notes,
    credit_cost,
    driver_fee,
    distance_km,
    status
  )
  VALUES (
    v_store_owner_id,
    p_restaurant_id,
    p_pickup_address,
    v_store_lat,
    v_store_lng,
    p_delivery_address,
    p_notes,
    v_delivery_cost,
    v_delivery_cost,
    v_effective_km,
    'pending'
  )
  RETURNING id INTO v_request_id;

  RETURN v_request_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.deduct_credits_for_delivery TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
