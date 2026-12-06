-- Migration: Garante política RLS de INSERT para motoristas autenticados em withdrawal_requests,
-- suporte opcional a valor parcial em request_withdrawal e publicação Realtime para notificação no Admin.

-- 1. Política RLS permitindo que motoristas autenticados insiram suas próprias solicitações de saque com status 'pending'
DROP POLICY IF EXISTS "Drivers can create withdrawals" ON public.withdrawal_requests;
CREATE POLICY "Drivers can create withdrawals"
  ON public.withdrawal_requests
  FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = driver_user_id
    AND status = 'pending'
  );

-- 2. Garante que withdrawal_requests está na publicação supabase_realtime para notificar o painel admin
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.withdrawal_requests;
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN undefined_object THEN NULL;
END $$;

-- 3. Atualiza request_withdrawal com suporte opcional a p_amount (mantendo compatibilidade 0-arg via DEFAULT NULL)
CREATE OR REPLACE FUNCTION public.request_withdrawal(p_amount numeric DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_user_id uuid;
    v_driver_id uuid;
    v_total_pending numeric;
    v_withdraw_amount numeric;
    v_remainder numeric;
    v_payment_day integer;
    v_fixed_fee numeric;
    v_early_fee_percent numeric;
    v_fee_amount numeric;
    v_fee_percent numeric;
    v_net_amount numeric;
    v_pix_key text;
    v_pix_key_type text;
    v_today_dow integer;
    v_month_start timestamptz;
BEGIN
    v_user_id := auth.uid();
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Usuário não autenticado.';
    END IF;

    SELECT id, pix_key, pix_key_type INTO v_driver_id, v_pix_key, v_pix_key_type
    FROM public.drivers
    WHERE user_id = v_user_id;

    IF v_driver_id IS NULL THEN
        SELECT id, pix_key, pix_key_type INTO v_driver_id, v_pix_key, v_pix_key_type
        FROM public.drivers
        WHERE id = v_user_id;
    END IF;

    IF v_driver_id IS NULL THEN
        RAISE EXCEPTION 'Perfil de entregador não encontrado.';
    END IF;

    IF v_pix_key IS NULL OR trim(v_pix_key) = '' THEN
        RAISE EXCEPTION 'Por favor, cadastre sua chave PIX antes de solicitar o saque.';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.withdrawal_requests
        WHERE (driver_id = v_driver_id OR driver_user_id = v_user_id) AND status = 'pending'
    ) THEN
        RAISE EXCEPTION 'Você já possui uma solicitação de saque pendente. Aguarde a aprovação do administrador.';
    END IF;

    v_month_start := date_trunc('month', now() AT TIME ZONE 'America/Cuiaba');

    UPDATE public.driver_earnings
    SET status = 'settled', updated_at = now()
    WHERE (driver_id = v_driver_id OR driver_id = v_user_id)
      AND status IN ('pending', 'requested')
      AND created_at < v_month_start;

    SELECT COALESCE(SUM(amount), 0) INTO v_total_pending
    FROM public.driver_earnings
    WHERE (driver_id = v_driver_id OR driver_id = v_user_id)
      AND status = 'pending'
      AND created_at >= v_month_start;

    IF v_total_pending <= 0 THEN
        RAISE EXCEPTION 'Sem saldo disponível para saque no mês atual.';
    END IF;

    IF p_amount IS NOT NULL AND p_amount > 0 THEN
        IF p_amount > v_total_pending THEN
            RAISE EXCEPTION 'Valor solicitado (R$ %) excede o saldo disponível (R$ %).', round(p_amount, 2), round(v_total_pending, 2);
        END IF;
        v_withdraw_amount := round(p_amount, 2);
    ELSE
        v_withdraw_amount := round(v_total_pending, 2);
    END IF;

    SELECT payment_day,
           withdrawal_fixed_fee,
           early_withdrawal_fee_percent
    INTO v_payment_day, v_fixed_fee, v_early_fee_percent
    FROM public.delivery_config
    LIMIT 1;

    IF v_payment_day IS NULL THEN v_payment_day := 3; END IF;
    IF v_fixed_fee IS NULL THEN v_fixed_fee := 1.00; END IF;
    IF v_early_fee_percent IS NULL THEN v_early_fee_percent := 10; END IF;

    v_today_dow := extract(dow from (now() AT TIME ZONE 'America/Cuiaba'))::integer;

    IF v_today_dow = v_payment_day THEN
        v_fee_percent := 0;
        v_fee_amount := v_fixed_fee;
    ELSE
        v_fee_percent := v_early_fee_percent;
        v_fee_amount := round((v_withdraw_amount * v_fee_percent) / 100.0, 2);
    END IF;

    v_net_amount := GREATEST(round(v_withdraw_amount - v_fee_amount, 2), 0);

    INSERT INTO public.withdrawal_requests (
        driver_id,
        driver_user_id,
        amount,
        fee_percent,
        fee_amount,
        net_amount,
        pix_key,
        pix_key_type,
        status,
        created_at
    ) VALUES (
        v_driver_id,
        v_user_id,
        v_withdraw_amount,
        v_fee_percent,
        v_fee_amount,
        v_net_amount,
        v_pix_key,
        v_pix_key_type,
        'pending',
        now()
    );

    UPDATE public.driver_earnings
    SET status = 'requested', updated_at = now()
    WHERE (driver_id = v_driver_id OR driver_id = v_user_id)
      AND status = 'pending'
      AND created_at >= v_month_start;

    -- Se foi saque parcial, preserva a diferença como novo lançamento 'pending'
    v_remainder := round(v_total_pending - v_withdraw_amount, 2);
    IF v_remainder > 0 THEN
        INSERT INTO public.driver_earnings (driver_id, amount, status, created_at, updated_at)
        VALUES (v_driver_id, v_remainder, 'pending', now(), now());
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'total_amount', v_withdraw_amount,
        'fee_amount', v_fee_amount,
        'net_amount', v_net_amount,
        'message', 'Solicitação de saque efetuada com sucesso.'
    );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.request_withdrawal(numeric) TO authenticated, service_role;
