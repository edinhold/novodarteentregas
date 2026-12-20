export const USER_ALREADY_REGISTERED_MESSAGE =
  "Este e-mail já está cadastrado. Faça login ou clique em 'Esqueceu a senha?' para acessar sua conta.";

/**
 * Identifica se o erro retornado pelo Supabase Auth corresponde a e-mail já cadastrado.
 */
export function isUserAlreadyRegisteredError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return typeof error === "string" && /already registered|user_already_exists|já cadastrado/i.test(error);
  }
  const errObj = error as { message?: string; code?: string; error_code?: string };
  const msg = String(errObj.message || "");
  const code = String(errObj.code || errObj.error_code || "");
  return (
    code === "user_already_exists" ||
    /already registered|user_already_exists|já cadastrado/i.test(msg)
  );
}

/**
 * Traduz erros de cadastro do Supabase Auth para mensagens amigáveis em português.
 */
export function getFriendlySignUpErrorMessage(error: unknown, fallback = "Erro no cadastro"): string {
  if (isUserAlreadyRegisteredError(error)) {
    return USER_ALREADY_REGISTERED_MESSAGE;
  }
  if (error && typeof error === "object" && "message" in error) {
    const msg = String((error as { message?: unknown }).message || "").trim();
    if (msg) return msg;
  }
  return fallback;
}
