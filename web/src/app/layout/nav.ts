import type { Account } from '../core/finance';

export interface NavItem {
  label: string;
  icon: string;
  /** Route in Relay web. */
  path: string;
  /** Same page in classic Relay. */
  classic: string;
  /** Already rebuilt in Relay web; the rest open a "coming soon" page. */
  ready: boolean;
  exact?: boolean;
}

/**
 * The icon rail, in its order. Inversiones, Préstamos and Hogar only show
 * when the user has accounts of that kind.
 */
export const RAIL: readonly NavItem[] = [
  { label: 'Inicio', icon: 'pie-chart', path: '/', classic: '/', ready: true, exact: true },
  { label: 'Transacciones', icon: 'credit-card', path: '/transactions', classic: '/transactions', ready: true },
  { label: 'Agenda', icon: 'calendar-days', path: '/agenda', classic: '/scheduled_payments', ready: true },
  { label: 'Informes', icon: 'chart-bar', path: '/reports', classic: '/reports', ready: true },
  { label: 'Inversiones', icon: 'chart-line', path: '/investments', classic: '/accounts', ready: true },
  { label: 'Préstamos', icon: 'hand-coins', path: '/loans', classic: '/accounts', ready: true },
  { label: 'Hogar', icon: 'house', path: '/household', classic: '/household', ready: true },
  // Semantic knowledge for the assistants; Relay web only (classic has no equivalent).
  { label: 'Conocimiento', icon: 'lightbulb', path: '/knowledge', classic: '/', ready: true },
];

/** The settings shortcut at the bottom of the rail. */
export const SETTINGS_ITEM: NavItem = { label: 'Ajustes', icon: 'settings', path: '/settings', classic: '/settings/profile', ready: true };

/** Sections reached from other pages: Inicio and Ajustes link to them. */
const OTHER: readonly NavItem[] = [
  { label: 'Cuentas', icon: 'wallet', path: '/accounts', classic: '/accounts', ready: true },
  { label: 'Reglas', icon: 'workflow', path: '/rules', classic: '/rules', ready: true },
  { label: 'Importaciones', icon: 'file-up', path: '/imports', classic: '/imports', ready: true },
];

/** Every section, for the "coming soon" pages and links to classic Relay. */
export const NAV: readonly NavItem[] = [...RAIL, ...OTHER, SETTINGS_ITEM];

/** The rail for these accounts: Inversiones, Préstamos and Hogar only when there are accounts of their kind. */
export function railFor(accounts: readonly Pick<Account, 'account_type' | 'household'>[]): NavItem[] {
  const has = (match: (account: Pick<Account, 'account_type' | 'household'>) => boolean) => accounts.some(match);
  return RAIL.filter((item) => {
    if (item.path === '/household') return has((account) => !!account.household);
    if (item.path === '/investments') return has((account) => account.account_type === 'investment' || account.account_type === 'crypto');
    if (item.path === '/loans') return has((account) => account.account_type === 'loan');
    return true;
  });
}

export function navItemFor(path: string): NavItem | undefined {
  return NAV.find((item) => item.path === path);
}
