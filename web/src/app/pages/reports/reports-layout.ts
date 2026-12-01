import { mergeOrder } from '../../shared/section-order';

export type ReportSectionKey = 'flow' | 'trend' | 'months' | 'breakdown' | 'merchants' | 'tags' | 'networth' | 'investments' | 'household';

export const REPORT_SECTIONS: { key: ReportSectionKey; title: string; icon: string; tone: string }[] = [
  { key: 'flow', title: 'Flujo de caja', icon: 'waves', tone: 'var(--color-blue-500)' },
  { key: 'trend', title: 'Gasto acumulado', icon: 'chart-area', tone: 'var(--amount-out)' },
  { key: 'months', title: 'Tendencias', icon: 'chart-column', tone: 'var(--color-violet-500)' },
  { key: 'breakdown', title: 'Desglose de movimientos', icon: 'shapes', tone: 'var(--color-orange-500)' },
  { key: 'merchants', title: 'Comercios', icon: 'store', tone: 'var(--color-green-500)' },
  { key: 'tags', title: 'Etiquetas', icon: 'tags', tone: 'var(--color-yellow-500)' },
  { key: 'networth', title: 'Patrimonio neto', icon: 'scale', tone: 'var(--color-indigo-500)' },
  { key: 'investments', title: 'Inversiones', icon: 'chart-line', tone: 'var(--color-blue-500)' },
  { key: 'household', title: 'Hogar y gastos compartidos', icon: 'users', tone: 'var(--color-orange-500)' },
];

export const DEFAULT_REPORT_ORDER = REPORT_SECTIONS.map((section) => section.key);

/**
 * Keys of each section in the user's `reports_section_order` preference, the
 * one the classic reports read: shared sections use classic's keys (the web
 * investments section covers both classic investment sections) so reordering
 * in either app moves them in the other; classic ignores the web-only keys.
 */
const STORED_KEYS: Record<ReportSectionKey, string[]> = {
  flow: ['cash_flow'],
  trend: ['spending_trend'],
  months: ['trends_insights'],
  breakdown: ['transactions_breakdown'],
  merchants: ['merchants'],
  tags: ['tags'],
  networth: ['net_worth'],
  investments: ['roboadvisor_performance', 'investment_flows'],
  household: ['household'],
};

const SECTION_BY_STORED = new Map(
  Object.entries(STORED_KEYS).flatMap(([section, keys]) => keys.map((key) => [key, section as ReportSectionKey] as const)),
);

/** The web order of a saved preference, completed with the sections it doesn't mention. */
export function reportOrderFromStored(stored: readonly string[]): ReportSectionKey[] {
  const mapped = stored.flatMap((key) => {
    const section = SECTION_BY_STORED.get(key);
    return section ? [section] : [];
  });
  return mergeOrder(mapped, DEFAULT_REPORT_ORDER);
}

/** The preference for a web order, keeping keys the web doesn't know (future classic sections) in place. */
export function reportOrderToStored(order: readonly ReportSectionKey[], previous: readonly string[]): string[] {
  return mergeOrder(
    order.flatMap((key) => STORED_KEYS[key]),
    previous,
  );
}
