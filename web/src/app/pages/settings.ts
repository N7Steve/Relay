import { Component, ElementRef, computed, effect, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { map } from 'rxjs';
import { classicUrl } from '../core/classic';
import { Session } from '../core/session';
import { Icon } from '../shared/icon';
import { ImportsPage } from './imports';
import { RulesPage } from './rules';
import { PreferencesSection, ProfileSection } from './settings/account';
import { CategoriesSection } from './settings/categories';
import { MerchantsSection } from './settings/merchants';
import { TagsSection } from './settings/tags';
import { DataSection } from './settings/data';
import { PendingChangesSection } from './settings/pending-changes/pending-changes';
import { PendingChangesStore } from './settings/pending-changes/store';
import { HostingSection } from './settings/hosting';
import { DebugSection, HealthSection, JobsSection } from './settings/instance-system';
import { InstanceUsersSection } from './settings/instance-users';
import { FamilySection, MembersSection } from './settings/family';
import { SecuritySection } from './settings/security';
import { StatementsSection } from './settings/statements';
import { BankEvidenceSection } from './settings/bank-evidence';
import { AccountsSection } from './settings/accounts';
import { SystemSection } from './settings/system';
import { type Tone, toneVar } from './settings/ui';

export type SettingsSection =
  | 'profile'
  | 'preferences'
  | 'security'
  | 'family'
  | 'members'
  | 'categories'
  | 'tags'
  | 'merchants'
  | 'accounts'
  | 'system'
  | 'data'
  | 'rules'
  | 'imports'
  | 'pending_changes'
  | 'statements'
  | 'bank_evidence'
  | 'hosting'
  | 'users'
  | 'health'
  | 'jobs'
  | 'debug';

export interface SettingsItem {
  id: SettingsSection;
  label: string;
  icon: string;
  tone: Tone;
  /** Who sees it, as classic settings_helper.rb: family administrators, or instance super administrators. */
  access?: 'admin' | 'super_admin';
}

/** The settings menu. Each section has its own colour, repeated in its header. */
export const SETTINGS_GROUPS: { label: string; items: SettingsItem[] }[] = [
  {
    label: 'Tu cuenta',
    items: [
      { id: 'profile', label: 'Perfil', icon: 'user', tone: 'indigo' },
      { id: 'preferences', label: 'Preferencias', icon: 'palette', tone: 'violet' },
      { id: 'security', label: 'Seguridad', icon: 'shield-check', tone: 'green' },
    ],
  },
  {
    label: 'Hogar',
    items: [
      { id: 'family', label: 'General', icon: 'house', tone: 'orange' },
      { id: 'members', label: 'Miembros', icon: 'users', tone: 'blue' },
    ],
  },
  {
    label: 'Organización',
    items: [
      { id: 'categories', label: 'Categorías', icon: 'shapes', tone: 'violet' },
      { id: 'tags', label: 'Etiquetas', icon: 'tags', tone: 'red' },
      { id: 'merchants', label: 'Comercios', icon: 'store', tone: 'yellow' },
    ],
  },
  {
    label: 'Automatización',
    items: [
      { id: 'rules', label: 'Reglas', icon: 'workflow', tone: 'indigo' },
      { id: 'imports', label: 'Importaciones', icon: 'file-up', tone: 'blue' },
      { id: 'pending_changes', label: 'Cambios pendientes', icon: 'list-checks', tone: 'orange' },
    ],
  },
  {
    label: 'Cuentas y datos',
    items: [
      { id: 'accounts', label: 'Cuentas', icon: 'wallet', tone: 'blue' },
      { id: 'system', label: 'Conexiones y sistema', icon: 'landmark', tone: 'gray' },
      { id: 'data', label: 'Copias y exportación', icon: 'database', tone: 'green' },
      { id: 'statements', label: 'Bóveda de extractos', icon: 'archive', tone: 'orange', access: 'admin' },
      { id: 'bank_evidence', label: 'Evidencia bancaria', icon: 'landmark', tone: 'blue' },
    ],
  },
  {
    label: 'Servidor',
    items: [
      { id: 'hosting', label: 'Self-hosting', icon: 'server', tone: 'gray', access: 'super_admin' },
      { id: 'users', label: 'Usuarios', icon: 'users', tone: 'indigo', access: 'super_admin' },
      { id: 'health', label: 'Salud del sistema', icon: 'heart-pulse', tone: 'red', access: 'super_admin' },
      { id: 'jobs', label: 'Trabajos en segundo plano', icon: 'list-checks', tone: 'green', access: 'super_admin' },
      { id: 'debug', label: 'Depuración', icon: 'bug', tone: 'gray', access: 'super_admin' },
    ],
  },
];

/** Whether a user with this role sees the item (admin includes super_admin, as User#admin? in Relay). */
export function canSee(item: SettingsItem, role: string | null | undefined): boolean {
  if (item.access === 'super_admin') return role === 'super_admin';
  if (item.access === 'admin') return role === 'admin' || role === 'super_admin';
  return true;
}

/** The menu for a role: hidden items removed, empty groups dropped. */
export function visibleGroups(role: string | null | undefined): { label: string; items: SettingsItem[] }[] {
  return SETTINGS_GROUPS.map((group) => ({ ...group, items: group.items.filter((item) => canSee(item, role)) })).filter((group) => group.items.length);
}

const SECTIONS = new Set<string>(SETTINGS_GROUPS.flatMap((group) => group.items.map((item) => item.id)));

/** Section named in ?section=, or the profile. */
export function settingsSection(value: string | null | undefined): SettingsSection {
  return value && SECTIONS.has(value) ? (value as SettingsSection) : 'profile';
}

/**
 * Settings, full width like classic Relay: a section menu (a column on
 * desktop, scrolling tabs on phones) and one panel per section. The section
 * lives in the URL (?section=); /rules and /imports redirect here.
 */
@Component({
  selector: 'relay-settings',
  imports: [
    Icon,
    AccountsSection,
    SystemSection,
    ProfileSection,
    PreferencesSection,
    SecuritySection,
    FamilySection,
    MembersSection,
    CategoriesSection,
    TagsSection,
    MerchantsSection,
    DataSection,
    RulesPage,
    ImportsPage,
    PendingChangesSection,
    StatementsSection,
    BankEvidenceSection,
    HostingSection,
    InstanceUsersSection,
    HealthSection,
    JobsSection,
    DebugSection,
  ],
  styles: `
    :host { gap: 0 !important; }
    /* The page scrolls in the shell's .main column: keep its scrollbar slot reserved so
       switching between a short and a long section never changes the content width. */
    ::ng-deep .full-page .main { scrollbar-gutter: stable; }
    .layout { display: grid; grid-template-columns: 252px minmax(0, 1fr); gap: 36px; align-items: start; }
    .menu {
      position: sticky; top: 16px; display: flex; flex-direction: column; gap: 20px; max-height: calc(100dvh - 96px);
      overflow-y: auto; padding: 4px 4px 16px 0; scrollbar-width: thin;
    }
    .menu-title { display: flex; flex-direction: column; gap: 12px; padding: 0 8px; }
    .menu-title h1 { font-size: 24px; font-weight: var(--font-weight-semibold); letter-spacing: -0.02em; }
    .who { display: flex; align-items: center; gap: 10px; min-width: 0; padding: 8px; margin: 0 -8px; border-radius: 12px;
      background-color: var(--color-container); box-shadow: var(--shadow-border-xs); }
    .who-avatar { display: grid; place-items: center; flex-shrink: 0; width: 36px; height: 36px; border-radius: 999px; font-size: 13px;
      font-weight: var(--font-weight-semibold); color: var(--color-white);
      background-image: linear-gradient(135deg, var(--color-indigo-500), var(--color-violet-500)); }
    .who-text { display: flex; flex-direction: column; min-width: 0; font-size: 13px; line-height: 1.3; }
    .who-text strong { font-weight: var(--font-weight-semibold); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .who-text small { color: var(--text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .menu-group { display: flex; flex-direction: column; gap: 1px; }
    .menu-label { padding: 0 8px 6px; font-size: 11px; font-weight: var(--font-weight-semibold); color: var(--text-subdued);
      text-transform: uppercase; letter-spacing: 0.08em; }
    .menu-item { display: flex; align-items: center; gap: 10px; padding: 5px 8px; border: 0; border-radius: 9px; font-size: 14px; text-align: left;
      color: var(--text-secondary); background-color: transparent; cursor: pointer; white-space: nowrap; text-decoration: none;
      transition: background-color 120ms ease, color 120ms ease; }
    .menu-icon { display: grid; place-items: center; flex-shrink: 0; width: 26px; height: 26px; border-radius: 7px; font-size: 15px;
      color: var(--text-secondary); background-color: var(--color-surface-inset); transition: inherit; }
    .menu-item:hover { color: var(--text-primary); background-color: var(--color-surface-hover); }
    .menu-item:hover .menu-icon { color: var(--tone); }
    .menu-item[aria-current='page'] { color: var(--text-primary); font-weight: var(--font-weight-medium); background-color: var(--color-container);
      box-shadow: var(--shadow-border-xs); }
    .menu-item[aria-current='page'] .menu-icon { color: var(--color-white); background-color: var(--tone); }
    .menu-badge { margin-left: auto; min-width: 20px; padding: 1px 6px; border-radius: 999px; font-size: 11.5px; font-weight: var(--font-weight-semibold);
      line-height: 18px; text-align: center; font-variant-numeric: tabular-nums; color: var(--color-white); background-color: var(--color-orange-500); }
    .menu-classic { display: flex; align-items: center; gap: 8px; padding: 12px 8px 0; border-top: 1px solid var(--border-primary);
      font-size: 13px; color: var(--text-secondary); text-decoration: none; }
    .menu-classic:hover { color: var(--text-primary); }
    .settings-panel { display: flex; flex-direction: column; gap: 20px; min-width: 0; max-width: 1080px; padding-top: 2px; }
    @media (max-width: 900px) {
      .layout { grid-template-columns: minmax(0, 1fr); gap: 16px; }
      .menu { position: static; max-height: none; flex-direction: row; align-items: center; gap: 4px; overflow-x: auto; margin: 0 -16px;
        padding: 0 16px 4px; scrollbar-width: none; }
      .menu::-webkit-scrollbar { display: none; }
      .menu-title, .menu-label, .menu-classic { display: none; }
      .menu-group { flex-direction: row; gap: 4px; }
      .menu-item { padding: 4px 12px 4px 4px; border-radius: 999px; background-color: var(--color-surface-inset); }
      .menu-icon { width: 24px; height: 24px; border-radius: 999px; }
    }
  `,
  template: `
    <div class="layout">
      <nav class="menu" aria-label="Secciones de ajustes">
        <div class="menu-title">
          <h1>Ajustes</h1>
          <div class="who">
            <span class="who-avatar" aria-hidden="true">{{ session.user()?.initials }}</span>
            <span class="who-text">
              <strong>{{ session.user()?.display_name }}</strong>
              <small>{{ session.user()?.email }}</small>
            </span>
          </div>
        </div>
        @for (group of groups(); track group.label) {
          <div class="menu-group" role="list" [attr.aria-label]="group.label">
            <span class="menu-label">{{ group.label }}</span>
            @for (item of group.items; track item.id) {
              <button type="button" role="listitem" class="menu-item" [style.--tone]="tone(item.tone)"
                [attr.aria-current]="section() === item.id ? 'page' : null" (click)="open(item.id)">
                <span class="menu-icon"><relay-icon [name]="item.icon" /></span>{{ item.label }}
                @if (item.id === 'pending_changes' && pendingCount()) {
                  <span class="menu-badge" [attr.aria-label]="pendingCount() + ' pendientes'">{{ pendingCount() }}</span>
                }
              </button>
            }
          </div>
        }
        <a class="menu-classic" [href]="classic">Ajustes en Relay clásico <relay-icon name="external-link" /></a>
      </nav>

      <div class="settings-panel">
        @switch (section()) {
          @case ('profile') { <relay-settings-profile /> }
          @case ('preferences') { <relay-settings-preferences /> }
          @case ('security') { <relay-settings-security /> }
          @case ('family') { <relay-settings-family /> }
          @case ('members') { <relay-settings-members /> }
          @case ('categories') { <relay-settings-categories /> }
          @case ('tags') { <relay-settings-tags /> }
          @case ('merchants') { <relay-settings-merchants /> }
          @case ('rules') { <relay-rules /> }
          @case ('imports') { <relay-imports /> }
          @case ('pending_changes') { <relay-settings-pending-changes /> }
          @case ('accounts') { <relay-settings-accounts /> }
          @case ('system') { <relay-settings-system /> }
          @case ('data') { <relay-settings-data /> }
          @case ('statements') { <relay-settings-statements /> }
          @case ('bank_evidence') { <relay-settings-bank-evidence /> }
          @case ('hosting') { <relay-settings-hosting /> }
          @case ('users') { <relay-settings-instance-users /> }
          @case ('health') { <relay-settings-health /> }
          @case ('jobs') { <relay-settings-jobs /> }
          @case ('debug') { <relay-settings-debug /> }
        }
      </div>
    </div>
  `,
})
export class SettingsPage {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly session = inject(Session);
  protected readonly groups = computed(() => visibleGroups(this.session.user()?.role));
  protected readonly classic = classicUrl('/settings/profile');
  protected readonly tone = toneVar;
  /** Proposals waiting for approval, shown on the "Cambios pendientes" entry. */
  protected readonly pendingCount = inject(PendingChangesStore).pendingCount;
  private readonly param = toSignal(this.route.queryParamMap.pipe(map((params) => params.get('section'))));
  /** The section in the URL, or the profile when it does not exist or is not for this user. */
  protected readonly section = computed(() => {
    const section = settingsSection(this.param());
    const item = SETTINGS_GROUPS.flatMap((group) => group.items).find((entry) => entry.id === section);
    return item && canSee(item, this.session.user()?.role) ? section : 'profile';
  });
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    // The menu badge needs the proposals even when another section is open; the badge simply stays hidden on failure.
    if (this.section() !== 'pending_changes') inject(PendingChangesStore).refresh().catch(() => undefined);
    // A new section starts at the top, like a new page (the shell's .main column scrolls, not the window).
    let previous: SettingsSection | null = null;
    effect(() => {
      const section = this.section();
      if (previous !== null && previous !== section) this.host.nativeElement.closest('.main')?.scrollTo({ top: 0 });
      previous = section;
    });
  }

  protected open(section: SettingsSection): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { section: section === 'profile' ? null : section },
      replaceUrl: true,
    });
  }
}
