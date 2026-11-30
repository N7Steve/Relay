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
  { label: 'Transacciones', icon: 'transactions', path: '/transactions', classic: '/transactions', ready: false },
  { label: 'Agenda', icon: 'calendar', path: '/agenda', classic: '/scheduled_payments', ready: false },
  { label: 'Informes', icon: 'chart', path: '/reports', classic: '/reports', ready: false },
  { label: 'Presupuestos', icon: 'budget', path: '/budgets', classic: '/budgets', ready: false },
  { label: 'Objetivos', icon: 'target', path: '/goals', classic: '/goals', ready: false },
  { label: 'Hogar', icon: 'house', path: '/household', classic: '/household', ready: false },
];

export const SETTINGS_ITEM: NavItem = {
  label: 'Ajustes',
  icon: 'settings',
  path: '/settings',
  classic: '/settings/profile',
  ready: false,
};

export function navItemFor(path: string): NavItem | undefined {
  return [...NAV, SETTINGS_ITEM].find((item) => item.path === path);
}
