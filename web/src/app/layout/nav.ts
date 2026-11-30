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

/** The classic icon rail, in its order (Hogar only with household accounts). */
export const RAIL: readonly NavItem[] = [
  { label: 'Inicio', icon: 'pie-chart', path: '/', classic: '/', ready: true, exact: true },
  { label: 'Transacciones', icon: 'credit-card', path: '/transactions', classic: '/transactions', ready: true },
  { label: 'Agenda', icon: 'calendar-days', path: '/agenda', classic: '/scheduled_payments', ready: true },
  { label: 'Informes', icon: 'chart-bar', path: '/reports', classic: '/reports', ready: true },
  { label: 'Hogar', icon: 'house', path: '/household', classic: '/household', ready: true },
];

/** Sections reached from the user menu, as in classic Relay. */
export const MENU: readonly NavItem[] = [
  { label: 'Cuentas', icon: 'wallet', path: '/accounts', classic: '/accounts', ready: true },
  { label: 'Inversiones', icon: 'chart-line', path: '/investments', classic: '/accounts', ready: true },
  { label: 'Préstamos', icon: 'hand-coins', path: '/loans', classic: '/accounts', ready: true },
  { label: 'Reglas', icon: 'workflow', path: '/rules', classic: '/rules', ready: true },
  { label: 'Importaciones', icon: 'file-up', path: '/imports', classic: '/imports', ready: true },
  { label: 'Ajustes', icon: 'settings', path: '/settings', classic: '/settings/profile', ready: true },
];

/** Every section, for links to the same page in classic Relay. */
export const NAV: readonly NavItem[] = [...RAIL, ...MENU];
export const SETTINGS_ITEM = MENU[MENU.length - 1];

export function navItemFor(path: string): NavItem | undefined {
  return NAV.find((item) => item.path === path);
}
