import type { IconName } from '../shared/icon';

export interface NavItem {
  label: string;
  icon: IconName;
  /** Route in Relay web. */
  path: string;
  /** Same page in classic Relay. */
  classic: string;
  /** Already rebuilt in Relay web; the rest open a "coming soon" page. */
  ready: boolean;
  exact?: boolean;
}

/** Sections in the same order as the classic sidebar. */
export const NAV: readonly NavItem[] = [
  { label: 'Inicio', icon: 'home', path: '/', classic: '/', ready: true, exact: true },
  { label: 'Cuentas', icon: 'wallet', path: '/accounts', classic: '/accounts', ready: true },
  { label: 'Transacciones', icon: 'transactions', path: '/transactions', classic: '/transactions', ready: true },
  { label: 'Agenda', icon: 'calendar', path: '/agenda', classic: '/scheduled_payments', ready: true },
  { label: 'Informes', icon: 'chart', path: '/reports', classic: '/reports', ready: true },
  { label: 'Presupuestos', icon: 'budget', path: '/budgets', classic: '/budgets', ready: true },
  { label: 'Objetivos', icon: 'target', path: '/goals', classic: '/goals', ready: true },
  { label: 'Hogar', icon: 'house', path: '/household', classic: '/household', ready: true },
  { label: 'Inversiones', icon: 'chart', path: '/investments', classic: '/accounts', ready: true },
  { label: 'Préstamos', icon: 'budget', path: '/loans', classic: '/accounts', ready: true },
  { label: 'Reglas', icon: 'sparkles', path: '/rules', classic: '/rules', ready: true },
  { label: 'Importaciones', icon: 'transactions', path: '/imports', classic: '/imports', ready: true },
];

export const SETTINGS_ITEM: NavItem = {
  label: 'Ajustes',
  icon: 'settings',
  path: '/settings',
  classic: '/settings/profile',
  ready: true,
};

export function navItemFor(path: string): NavItem | undefined {
  return [...NAV, SETTINGS_ITEM].find((item) => item.path === path);
}
