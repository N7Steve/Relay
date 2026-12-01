/** A sign-up password requirement, checked as the user types. */
export interface PasswordRule {
  key: 'length' | 'case' | 'number' | 'special';
  label: string;
  test: (password: string) => boolean;
}

/** The same four checks classic RegistrationsController (and the API) applies on sign-up. */
export const PASSWORD_RULES: readonly PasswordRule[] = [
  { key: 'length', label: 'Al menos 8 caracteres', test: (password) => password.length >= 8 },
  { key: 'case', label: 'Mayúsculas y minúsculas', test: (password) => /[A-Z]/.test(password) && /[a-z]/.test(password) },
  { key: 'number', label: 'Al menos un número', test: (password) => /\d/.test(password) },
  { key: 'special', label: 'Un carácter especial (!@#$%…)', test: (password) => /[!@#$%^&*(),.?":{}|<>]/.test(password) },
];

export function meetsPasswordRules(password: string): boolean {
  return PASSWORD_RULES.every((rule) => rule.test(password));
}

/** An in-app path from a query parameter, never an external or protocol-relative URL. */
export function safeReturnPath(target: string | null | undefined, fallback = '/'): string {
  return target?.startsWith('/') && !target.startsWith('//') && !target.startsWith('/\\') ? target : fallback;
}
