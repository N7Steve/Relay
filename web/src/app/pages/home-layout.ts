export type HomeWidgetKey = 'networth' | 'kpis' | 'pace' | 'categories' | 'upcoming' | 'distribution' | 'months' | 'portfolio' | 'activity';

export const HOME_WIDGETS: { key: HomeWidgetKey; title: string; icon: string; tone: string; wide: boolean }[] = [
  { key: 'networth', title: 'Patrimonio neto', icon: 'chart-line', tone: 'var(--color-indigo-500)', wide: true },
  { key: 'kpis', title: 'Resumen del mes', icon: 'layout-grid', tone: 'var(--color-violet-500)', wide: true },
  { key: 'pace', title: 'Ritmo de gasto', icon: 'activity', tone: 'var(--amount-out)', wide: false },
  { key: 'categories', title: 'En qué gastas', icon: 'chart-pie', tone: 'var(--color-orange-500)', wide: false },
  { key: 'upcoming', title: 'Próximos movimientos', icon: 'calendar-days', tone: 'var(--color-blue-500)', wide: false },
  { key: 'distribution', title: 'Distribución del patrimonio', icon: 'layers', tone: 'var(--color-green-500)', wide: false },
  { key: 'months', title: 'Últimos meses', icon: 'chart-column', tone: 'var(--color-violet-500)', wide: false },
  { key: 'portfolio', title: 'Hogar e inversiones', icon: 'users', tone: 'var(--color-indigo-500)', wide: false },
  { key: 'activity', title: 'Actividad reciente', icon: 'list', tone: 'var(--text-secondary)', wide: true },
];

export const DEFAULT_HOME_ORDER = HOME_WIDGETS.map((widget) => widget.key);

const WIDE = new Set(HOME_WIDGETS.filter((widget) => widget.wide).map((widget) => widget.key));

/**
 * Widgets that take the full row of the two-column home grid: the wide ones,
 * plus a half-width widget left without a partner before a wide one or at
 * the end, so the grid never shows a hole.
 */
export function fullRowWidgets(order: readonly HomeWidgetKey[]): Set<HomeWidgetKey> {
  const full = new Set<HomeWidgetKey>();
  let pending: HomeWidgetKey | null = null;
  for (const key of order) {
    if (WIDE.has(key)) {
      if (pending) full.add(pending);
      pending = null;
      full.add(key);
    } else if (pending) {
      pending = null;
    } else {
      pending = key;
    }
  }
  if (pending) full.add(pending);
  return full;
}
