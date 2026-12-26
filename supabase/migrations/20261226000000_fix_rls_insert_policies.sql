-- Migration: Garante políticas RLS explícitas (INSERT / SELECT / UPDATE) com WITH CHECK
-- e RPC segura para solicitação de acesso administrativo mesmo antes da confirmação de sessão.

-- 1. public.admin_requests
ALTER TABLE public.admin_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can request admin access" ON public.admin_requests;
CREATE POLICY "Users can request admin access"
  ON public.admin_requests FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can view own requests" ON public.admin_requests;
CREATE POLICY "Users can view own requests"
  ON public.admin_requests FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Admins can manage admin requests" ON public.admin_requests;
CREATE POLICY "Admins can manage admin requests"
  ON public.admin_requests FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::app_role));

-- RPC segura para registrar solicitação de admin após signUp (mesmo se data.session vier nulo)
CREATE OR REPLACE FUNCTION public.submit_admin_request(
  p_user_id uuid,
  p_full_name text,
  p_email text,
  p_phone text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_id uuid;
  v_user_exists boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM auth.users u
    WHERE u.id = p_user_id
      AND lower(trim(u.email)) = lower(trim(p_email))
  ) INTO v_user_exists;

  IF NOT v_user_exists THEN
    RAISE EXCEPTION 'Usuário inválido para solicitação administrativa';
  END IF;

  SELECT id INTO v_id
  FROM public.admin_requests
  WHERE user_id = p_user_id
    AND status = 'pending'
  LIMIT 1;

  IF v_id IS NULL THEN
    INSERT INTO public.admin_requests (user_id, full_name, email, phone, status)
    VALUES (p_user_id, trim(p_full_name), lower(trim(p_email)), NULLIF(trim(COALESCE(p_phone, '')), ''), 'pending')
    RETURNING id INTO v_id;
  END IF;

  RETURN v_id;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.submit_admin_request(uuid, text, text, text) TO anon, authenticated, service_role;

-- 2. public.drivers (garantir INSERT / SELECT / UPDATE com WITH CHECK para o próprio motorista e admins)
ALTER TABLE public.drivers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Drivers can view own profile" ON public.drivers;
CREATE POLICY "Drivers can view own profile"
  ON public.drivers FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id OR public.has_role(auth.uid(), 'admin'::app_role));

DROP POLICY IF EXISTS "Authenticated can insert driver" ON public.drivers;
CREATE POLICY "Authenticated can insert driver"
  ON public.drivers FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Drivers can update own profile" ON public.drivers;
CREATE POLICY "Drivers can update own profile"
  ON public.drivers FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- 3. public.restaurants (garantir INSERT / SELECT / UPDATE com WITH CHECK para o dono da loja)
ALTER TABLE public.restaurants ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Store owners can insert own restaurant" ON public.restaurants;
CREATE POLICY "Store owners can insert own restaurant"
  ON public.restaurants FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = owner_id OR public.has_role(auth.uid(), 'admin'::app_role));

DROP POLICY IF EXISTS "Store owners can update own restaurant" ON public.restaurants;
CREATE POLICY "Store owners can update own restaurant"
  ON public.restaurants FOR UPDATE
  TO authenticated
  USING (auth.uid() = owner_id OR public.has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (auth.uid() = owner_id OR public.has_role(auth.uid(), 'admin'::app_role));

-- 4. public.delivery_config (garantir WITH CHECK explícito para admins)
ALTER TABLE public.delivery_config ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can manage config" ON public.delivery_config;
CREATE POLICY "Admins can manage config"
  ON public.delivery_config FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::app_role));

-- 5. public.store_driver_favorites (garantir WITH CHECK explícito para lojistas)
ALTER TABLE public.store_driver_favorites ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Lojistas podem gerenciar seus favoritos" ON public.store_driver_favorites;
CREATE POLICY "Lojistas podem gerenciar seus favoritos"
  ON public.store_driver_favorites FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.restaurants r
      WHERE r.id = restaurant_id AND r.owner_id = auth.uid()
    ) OR public.has_role(auth.uid(), 'admin'::app_role)
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.restaurants r
      WHERE r.id = restaurant_id AND r.owner_id = auth.uid()
    ) OR public.has_role(auth.uid(), 'admin'::app_role)
  );

NOTIFY pgrst, 'reload schema';
