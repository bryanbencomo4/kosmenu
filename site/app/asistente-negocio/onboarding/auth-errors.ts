/** Supabase auth errors in the merchant's words (mirrors the app's `_translateAuthError`). */
export function translateAuthError(message?: string | null, code?: string | null): string {
  const m = String(message || '').trim().toLowerCase();
  const c = String(code || '').trim().toLowerCase();
  if (m.includes('invalid login credentials') || c === 'invalid_credentials') {
    return 'Correo o contraseña incorrectos. Revísalos e intenta de nuevo.';
  }
  if (m.includes('email not confirmed') || c === 'email_not_confirmed') {
    return 'Tu correo aún no está confirmado. Abre el correo de elmenuxfa.com y toca “Confirmar”.';
  }
  if (m.includes('user already registered') || c === 'user_already_exists') {
    return 'Ese correo ya tiene cuenta. Toca “Ya tengo cuenta” para entrar.';
  }
  if (m.includes('invalid') && m.includes('email')) return 'Escribe un correo válido, ej. tunegocio@gmail.com';
  if (m.includes('password') && (m.includes('weak') || m.includes('at least') || c === 'weak_password')) {
    return 'Elige una contraseña más segura (mínimo 6 caracteres).';
  }
  if (m.includes('rate limit') || m.includes('too many') || c.includes('rate_limit')) {
    return 'Hiciste muchos intentos seguidos. Espera un minuto y vuelve a intentar.';
  }
  if (m.includes('signups not allowed') || c === 'signup_disabled') {
    return 'El registro está pausado un momento. Escríbenos por WhatsApp y te ayudamos.';
  }
  return 'No pude completar eso ahora 😅 Intenta de nuevo en un momento.';
}
