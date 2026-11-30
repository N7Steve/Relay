import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { errorMessage } from '../../core/api';
import { classicUrl } from '../../core/classic';
import { Phase3 } from '../../core/phase3';
import { Session } from '../../core/session';
import {
  ACCOUNT_ORDER_OPTIONS,
  type FamilySettings,
  type FullPreferences,
  LOCALE_OPTIONS,
  type Member,
  PERIOD_OPTIONS,
  SettingsApi,
  withCurrent,
} from '../../core/settings';
import { THEME_CHOICES, THEME_LABELS, Theme, type ThemeChoice } from '../../core/theme';
import { Icon } from '../../shared/icon';
import { BUDGET_SHARE_LABELS, type BudgetPermission, type BudgetShare, SettingsAdminApi } from './admin-api';
import { ConfirmDialog } from './confirm-dialog';
import { Feedback, SECTION_STYLES } from './shared';
import { Callout, CardHead, SettingsHead, SettingsSkeleton } from './ui';

const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/** Profile: picture, name, language, household name and the danger zone (reset data, delete account). */
@Component({
  selector: 'relay-settings-profile',
  host: { '[class.is-loading]': '!ready()' },
  imports: [FormsModule, Icon, ConfirmDialog, SettingsHead, CardHead, Callout, SettingsSkeleton],
  styles: [
    SECTION_STYLES,
    `
      .identity { flex-direction: row; align-items: center; gap: 20px; flex-wrap: wrap; padding: 20px; }
      .avatar-xl { position: relative; display: grid; place-items: center; width: 76px; height: 76px; overflow: hidden; border-radius: 999px; flex-shrink: 0;
        font-size: 26px; font-weight: var(--font-weight-semibold); color: var(--color-white);
        background-image: linear-gradient(135deg, var(--color-indigo-500), var(--color-violet-500));
        box-shadow: 0 0 0 4px var(--color-container), 0 0 0 5px color-mix(in oklab, var(--color-indigo-500) 30%, transparent); }
      .avatar-xl img { width: 100%; height: 100%; object-fit: cover; }
      .identity-text { display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 200px; }
      .identity-name { font-size: 20px; font-weight: var(--font-weight-semibold); letter-spacing: -0.01em; }
      .identity-mail { font-size: 13px; color: var(--text-secondary); }
      .identity-meta { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
      .identity-meta relay-icon { font-size: 12px; }
      .avatar-actions { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; }
      .avatar-actions .hint { margin-top: 2px; }
      .file-input { position: absolute; width: 1px; height: 1px; opacity: 0; pointer-events: none; }
      .hint { font-size: 12px; color: var(--text-secondary); }
      .form-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
      .form-foot relay-callout { flex: 1; min-width: 240px; }
      .progress-note { display: flex; align-items: center; gap: 6px; margin-top: 4px; color: var(--color-orange-500) !important; }
      @media (max-width: 640px) { .avatar-actions { align-items: flex-start; flex-direction: row; flex-wrap: wrap; } }
    `,
  ],
  template: `
    <relay-settings-head icon="user" tone="indigo" title="Perfil" subtitle="Cómo te ven el resto de miembros, tu foto y el idioma en que usas Relay." />
    @if (!ready()) {
      <relay-settings-skeleton shape="hero label form:2 card-:1 label card:2" />
    }
    @if (feedback.error(); as message) {
      <relay-callout kind="danger">{{ message }}</relay-callout>
    }
    @if (feedback.notice(); as message) {
      <relay-callout kind="success" toast>{{ message }}</relay-callout>
    }

    <section class="card card--hero tone-indigo identity">
      <span class="avatar-xl" aria-hidden="true">
        @if (avatarUrl() && !avatarBroken()) {
          <img [src]="avatarUrl()" alt="" width="76" height="76" (error)="avatarBroken.set(true)" />
        } @else {
          {{ session.user()?.initials }}
        }
      </span>
      <div class="identity-text">
        <span class="identity-name">{{ session.user()?.display_name }}</span>
        <span class="identity-mail">{{ session.user()?.email }}</span>
        <span class="identity-meta">
          <span class="tag-soft" [class]="'tag-soft ' + roleTone()"><relay-icon name="shield" />{{ roleLabel() }}</span>
          @if (family(); as home) {
            <span class="tag-soft tone-orange"><relay-icon name="house" />{{ home.name || 'Hogar' }}</span>
          }
        </span>
      </div>
      <div class="avatar-actions">
        <label class="button button--outline button--small" [class.disabled]="feedback.busy()">
          <relay-icon name="upload" />Cambiar foto
          <input class="file-input" type="file" accept="image/jpeg,image/png,image/webp" [disabled]="feedback.busy()" (change)="pickAvatar($event)" />
        </label>
        @if (avatarUrl() && !avatarBroken()) {
          <button type="button" class="button button--secondary button--small" [disabled]="feedback.busy()" (click)="removeAvatar()">
            <relay-icon name="trash-2" />Quitar
          </button>
        }
        <span class="hint">JPEG, PNG o WebP · máx. 5 MB</span>
      </div>
    </section>

    <p class="group-label">Datos personales</p>
    <section class="card">
      <relay-card-head icon="user-cog" tone="blue" title="Nombre e idioma" subtitle="Aparece en movimientos compartidos, invitaciones y en el hogar." [divided]="true" />
      <form class="stack" (ngSubmit)="save()">
        <div class="fields">
          <label class="form-field">
            <span class="form-field__label">Nombre</span>
            <input class="form-field__input" name="first_name" autocomplete="given-name" [(ngModel)]="firstName" />
          </label>
          <label class="form-field">
            <span class="form-field__label">Apellidos</span>
            <input class="form-field__input" name="last_name" autocomplete="family-name" [(ngModel)]="lastName" />
          </label>
          <label class="form-field form-field--disabled">
            <span class="form-field__label">Correo electrónico</span>
            <input class="form-field__input" [value]="session.user()?.email ?? ''" disabled />
          </label>
          <label class="form-field">
            <span class="form-field__label">Idioma</span>
            <select class="form-field__input" name="locale" [(ngModel)]="locale">
              <option value="">Automático (idioma del hogar)</option>
              @for (option of locales(); track option.value) {
                <option [value]="option.value">{{ option.label }}</option>
              }
            </select>
          </label>
        </div>
        <div class="form-foot">
          <relay-callout kind="info" icon="mail">
            Cambiar el correo exige confirmar la nueva dirección: <a class="link" [href]="classic('/settings/profile')">hazlo en Relay clásico</a>.
          </relay-callout>
          <button type="submit" class="button button--primary" [disabled]="feedback.busy() || !loaded()">
            <relay-icon name="check" />Guardar perfil
          </button>
        </div>
      </form>
    </section>

    @if (family(); as home) {
      <section class="card">
        <relay-card-head icon="house" tone="orange" [title]="home.moniker === 'Group' ? 'Tu grupo' : 'Tu hogar'"
          [subtitle]="'Nombre que ven todos los miembros. Las cuentas nuevas son ' + (home.default_account_sharing === 'shared' ? 'compartidas' : 'privadas') + ' por defecto.'" />
        <form class="inline-form" (ngSubmit)="saveFamilyName()">
          <label class="form-field" [class.form-field--disabled]="!admin()">
            <span class="form-field__label">Nombre del {{ home.moniker === 'Group' ? 'grupo' : 'hogar' }}</span>
            <input class="form-field__input" name="family_name" [disabled]="!admin()" [(ngModel)]="familyName" />
          </label>
          @if (admin()) {
            <button type="submit" class="button button--secondary" [disabled]="feedback.busy() || familyName.trim() === (home.name ?? '')">Guardar</button>
          }
        </form>
        @if (!admin()) {
          <p class="hint">Solo un administrador puede cambiar el nombre.</p>
        }
      </section>
    }

    <p class="group-label">Zona de peligro</p>
    <section class="card card--danger">
      <relay-card-head icon="triangle-alert" tone="red" title="Acciones irreversibles" subtitle="Te pediremos escribir una confirmación antes de continuar." />
      <div class="set-list">
        @if (admin()) {
          <div class="set-row tone-red">
            <span class="set-icon"><relay-icon name="refresh-cw" /></span>
            <span class="set-text">
              <strong>Restablecer datos del hogar</strong>
              <small>Borra cuentas, movimientos, categorías, reglas e importaciones. Los miembros y sus accesos se mantienen.</small>
              @if (resetting()) {
                <small class="progress-note"><relay-icon name="loader-circle" class="spin" />Restableciendo… {{ resetProgress() }}</small>
              }
            </span>
            <span class="set-control">
              <button type="button" class="button button--outline-danger" [disabled]="feedback.busy() || resetting()" (click)="confirming.set('reset')">
                Restablecer
              </button>
            </span>
          </div>
        }
        <div class="set-row tone-red">
          <span class="set-icon"><relay-icon name="trash-2" /></span>
          <span class="set-text">
            <strong>Eliminar mi cuenta</strong>
            <small>Desactiva tu usuario y cierra tu sesión. No podrás volver a entrar con este correo.</small>
          </span>
          <span class="set-control">
            <button type="button" class="button button--danger" [disabled]="feedback.busy()" (click)="confirming.set('delete')">
              Eliminar cuenta
            </button>
          </span>
        </div>
      </div>
    </section>

    @if (confirming() === 'reset') {
      <relay-settings-confirm title="¿Restablecer todos los datos?" action="Restablecer datos" phrase="RESTABLECER" [busy]="feedback.busy()"
        body="Se borrarán permanentemente las cuentas, movimientos y ajustes financieros del hogar. No se puede deshacer."
        (confirmed)="reset()" (cancelled)="confirming.set(null)" />
    }
    @if (confirming() === 'delete') {
      <relay-settings-confirm title="¿Eliminar tu cuenta?" action="Eliminar mi cuenta" [phrase]="session.user()?.email ?? 'ELIMINAR'" [busy]="feedback.busy()"
        body="Tu usuario quedará desactivado y se cerrará la sesión en todos tus dispositivos."
        (confirmed)="deleteAccount()" (cancelled)="confirming.set(null)" />
    }
  `,
})
export class ProfileSection {
  private readonly phase3 = inject(Phase3);
  private readonly settings = inject(SettingsApi);
  private readonly admin$ = inject(SettingsAdminApi);
  protected readonly session = inject(Session);
  protected readonly feedback = new Feedback();
  protected readonly ready = this.feedback.ready;
  protected readonly classic = classicUrl;
  protected readonly loaded = signal(false);
  protected readonly locales = signal(LOCALE_OPTIONS);
  protected readonly family = signal<FamilySettings | null>(null);
  protected readonly admin = computed(() => !!this.session.user()?.admin);
  protected readonly confirming = signal<'reset' | 'delete' | null>(null);
  protected readonly resetting = signal(false);
  protected readonly resetProgress = signal('');
  private readonly avatarVersion = signal(Date.now());
  protected readonly avatarBroken = signal(false);
  protected readonly avatarUrl = computed(() => {
    const id = this.session.user()?.id;
    return id ? `/api/v1/users/${id}/avatar?v=${this.avatarVersion()}` : null;
  });
  protected firstName = '';
  protected lastName = '';
  protected locale = '';
  protected familyName = '';

  constructor() {
    void this.feedback.load(async () => {
      const [profile, family] = await Promise.all([this.phase3.profile(), this.settings.family()]);
      this.firstName = profile.first_name ?? '';
      this.lastName = profile.last_name ?? '';
      this.locale = profile.locale ?? '';
      this.locales.set(withCurrent(LOCALE_OPTIONS, profile.locale));
      this.family.set(family);
      this.familyName = family.name ?? '';
      this.loaded.set(true);
    });
  }

  protected roleTone(): string {
    const role = this.session.user()?.role;
    return role === 'super_admin' ? 'tone-violet' : role === 'admin' ? 'tone-indigo' : role === 'guest' ? 'tone-gray' : 'tone-blue';
  }

  protected roleLabel(): string {
    const role = this.session.user()?.role;
    return role === 'super_admin' ? 'Superadministrador' : role === 'admin' ? 'Administrador' : role === 'guest' ? 'Invitado' : 'Miembro';
  }

  protected async save(): Promise<void> {
    await this.feedback.run('Perfil guardado', async () => {
      const profile = await this.phase3.updateProfile({
        first_name: this.firstName.trim(),
        last_name: this.lastName.trim(),
        // An empty locale means automatic (Relay normalizes it to nil).
        locale: this.locale,
      });
      this.firstName = profile.first_name ?? '';
      this.lastName = profile.last_name ?? '';
      await this.session.refresh();
    });
  }

  protected async saveFamilyName(): Promise<void> {
    await this.feedback.run('Nombre guardado', async () => {
      this.family.set(await this.settings.updateFamily({ name: this.familyName.trim() || null }));
      await this.session.refresh();
    });
  }

  protected async pickAvatar(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (!AVATAR_TYPES.includes(file.type) || file.size > 5 * 1024 * 1024) {
      this.feedback.error.set('La foto debe ser JPEG, PNG o WebP y ocupar como mucho 5 MB.');
      return;
    }
    await this.feedback.run('Foto actualizada', async () => {
      const token = await this.admin$.upload(file);
      await this.admin$.setProfileImage(token);
      this.avatarBroken.set(false);
      this.avatarVersion.set(Date.now());
    });
  }

  protected async removeAvatar(): Promise<void> {
    await this.feedback.run('Foto eliminada', async () => {
      await this.admin$.setProfileImage(null);
      this.avatarBroken.set(true);
    });
  }

  protected async reset(): Promise<void> {
    const ok = await this.feedback.run(null, async () => void (await this.admin$.resetFamily()));
    this.confirming.set(null);
    if (!ok) return;
    this.resetting.set(true);
    for (let attempt = 0; attempt < 120; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      try {
        const status = await this.admin$.resetStatus();
        const left = Object.values(status.counts ?? {}).reduce((sum, count) => sum + count, 0);
        this.resetProgress.set(left ? `quedan ${left} registros` : '');
        if (status.reset_complete) {
          this.resetting.set(false);
          this.feedback.flash('Datos restablecidos. El hogar está vacío.');
          return;
        }
      } catch (err) {
        this.feedback.error.set(errorMessage(err));
        break;
      }
    }
    this.resetting.set(false);
  }

  protected async deleteAccount(): Promise<void> {
    const ok = await this.feedback.run(null, async () => void (await this.admin$.deleteMyAccount()));
    this.confirming.set(null);
    if (ok) {
      this.session.expire();
      window.location.assign('/login');
    }
  }
}

const SHARE_OPTIONS: { value: '' | BudgetPermission; label: string }[] = [
  { value: '', label: 'Sin acceso' },
  { value: 'read_only', label: BUDGET_SHARE_LABELS.read_only },
  { value: 'read_write', label: BUDGET_SHARE_LABELS.read_write },
];

/** Mini preview per theme: rail/surface, card, text and accent (nav indicator + primary action), from each palette. */
const THEME_PREVIEWS: Record<ThemeChoice, [string, string, string, string]> = {
  light: ['#f7f7f7', '#ffffff', '#171717', '#171717'],
  dark: ['#0b0b0b', '#242424', '#ffffff', '#ffffff'],
  relay: ['#080a1a', '#161935', '#e3e5f2', 'linear-gradient(120deg, #4c78ff, #8a5cff)'],
  ilos: ['#0b0d10', '#11151a', '#e6e9ef', '#4fd1c5'],
  grafito: ['#191b1e', '#212428', '#e8e9eb', '#a9bdd6'],
  papel: ['#f3efe7', '#fffdf8', '#24201b', '#8c5a2e'],
  niebla: ['#eef1f4', '#fbfcfd', '#18212d', '#3d5a80'],
  system: ['#f0f0f0', '#0b0b0b', '#737373', '#737373'],
};

/** Preferences: theme, defaults, interface and budget sharing (classic Preferencias + Apariencia). */
@Component({
  selector: 'relay-settings-preferences',
  host: { '[class.is-loading]': '!ready()' },
  imports: [FormsModule, Icon, SettingsHead, CardHead, Callout, SettingsSkeleton],
  styles: [
    SECTION_STYLES,
    `
      .themes { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
      @media (max-width: 720px) { .themes { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
      .theme-label { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 0 2px; }
      .theme-check { color: var(--color-violet-500); font-size: 16px; }
      .theme[aria-checked='true'] { border-color: var(--color-violet-500) !important; box-shadow: 0 0 0 1px var(--color-violet-500) !important;
        background-color: color-mix(in oklab, var(--color-violet-500) 6%, var(--color-container)); }
      .member { background-image: linear-gradient(135deg, color-mix(in oklab, var(--color-indigo-500) 30%, transparent), color-mix(in oklab, var(--color-violet-500) 30%, transparent)); color: var(--text-primary); }
      .theme { display: flex; flex-direction: column; gap: 8px; padding: 8px; border: 1px solid var(--border-secondary); border-radius: 12px;
        background-color: var(--color-container); cursor: pointer; font-size: 13px; font-weight: var(--font-weight-medium); color: var(--text-primary); text-align: left; }
      .theme:hover { border-color: var(--border-primary); }
      .theme[aria-checked='true'] { border-color: var(--text-primary); box-shadow: 0 0 0 1px var(--text-primary); }
      .theme:disabled { cursor: wait; }
      .preview { position: relative; height: 64px; border-radius: 8px; overflow: hidden; display: grid; grid-template-columns: 28% 1fr;
        box-shadow: inset 0 0 0 1px var(--border-secondary); color: var(--p-ink); background-color: var(--p-rail); }
      .preview i { display: block; position: relative; background-color: var(--p-rail); }
      .preview i:last-child { margin: 8px 0 0 6px; border-radius: 6px 0 0 0; background-color: var(--p-card); }
      .preview i::after, .preview i::before { content: ''; position: absolute; border-radius: 3px; }
      .preview i:first-child::after { left: 0; top: 12px; width: 3px; height: 12px; background: var(--p-accent); }
      .preview i:last-child::after { left: 8px; right: 35%; top: 10px; height: 6px; background-color: currentColor; opacity: 0.3; }
      .preview i:last-child::before { right: 8px; bottom: 9px; width: 24px; height: 9px; background: var(--p-accent); }
      .preview--system { grid-template-columns: 1fr 1fr; }
      .preview--system i:last-child { margin: 0; border-radius: 0; }
      .preview--system i::after, .preview--system i::before { display: none; }
      .member { display: inline-grid; place-items: center; width: 32px; height: 32px; border-radius: 999px; flex-shrink: 0; font-size: 12px;
        font-weight: var(--font-weight-medium); color: var(--text-secondary); background-color: var(--color-surface-inset); }
      .inline-select { width: auto; min-width: 150px; padding: 6px 8px; font-size: 13px; }
    `,
  ],
  template: `
    <relay-settings-head icon="palette" tone="violet" title="Preferencias" subtitle="Apariencia y valores por defecto de tu usuario. Se comparten con Relay clásico." />
    @if (!ready()) {
      <relay-settings-skeleton shape="label card-:1 card:2 label card:3" />
    }
    @if (feedback.error(); as message) {
      <relay-callout kind="danger">{{ message }}</relay-callout>
    }
    @if (feedback.notice(); as message) {
      <relay-callout kind="success" toast>{{ message }}</relay-callout>
    }

    @if (prefs(); as current) {
      <p class="group-label">Apariencia</p>
      <section class="card">
        <relay-card-head icon="sun-moon" tone="violet" title="Tema" subtitle="Sistema sigue el modo claro u oscuro del dispositivo." />
        <div class="themes" role="radiogroup" aria-label="Tema">
          @for (option of themes; track option) {
            <button type="button" role="radio" class="theme" [attr.aria-checked]="current.theme === option"
              [disabled]="feedback.busy()" (click)="setTheme(option)">
              <span class="preview" [class.preview--system]="option === 'system'" [style]="preview(option)"><i></i><i></i></span>
              <span class="theme-label">
                {{ themeLabel(option) }}
                @if (current.theme === option) {
                  <relay-icon name="circle-check" class="theme-check" />
                }
              </span>
            </button>
          }
        </div>
      </section>

      <p class="group-label">Comportamiento</p>
      <section class="card">
        <relay-card-head icon="calendar-range" tone="blue" title="Valores por defecto" subtitle="Con qué periodo y orden se abren gráficos y listas." [divided]="true" />
        <div class="set-list">
          <div class="set-row tone-blue">
            <span class="set-icon"><relay-icon name="calendar-days" /></span>
            <span class="set-text">
              <strong>Periodo por defecto</strong>
              <small>Rango que muestran gráficos e informes al abrirlos.</small>
            </span>
            <span class="set-control">
              <select class="select inline-select" aria-label="Periodo por defecto" [ngModel]="current.default_period" [disabled]="feedback.busy()"
                (ngModelChange)="update({ default_period: $event })">
                @for (option of periods; track option.value) {
                  <option [value]="option.value">{{ option.label }}</option>
                }
              </select>
            </span>
          </div>
          <div class="set-row tone-indigo">
            <span class="set-icon"><relay-icon name="list" /></span>
            <span class="set-text">
              <strong>Orden de las cuentas</strong>
              <small>Cómo se ordenan las cuentas en el panel lateral.</small>
            </span>
            <span class="set-control">
              <select class="select inline-select" aria-label="Orden de las cuentas" [ngModel]="current.default_account_order" [disabled]="feedback.busy()"
                (ngModelChange)="update({ default_account_order: $event })">
                @for (option of orders; track option.value) {
                  <option [value]="option.value">{{ option.label }}</option>
                }
              </select>
            </span>
          </div>
        </div>
      </section>

      <section class="card">
        <relay-card-head icon="layout-grid" tone="green" title="Interfaz" [divided]="true" />
        <div class="set-list">
          <div class="set-row tone-green">
            <span class="set-icon"><relay-icon name="panel-left" /></span>
            <span class="set-text">
              <strong>Barra lateral de cuentas</strong>
              <small>Muestra el panel de cuentas al abrir Relay clásico.</small>
            </span>
            <span class="set-control">
              <button type="button" role="switch" class="switch" aria-label="Barra lateral de cuentas"
                [attr.aria-checked]="current.show_sidebar" [disabled]="feedback.busy()"
                (click)="update({ show_sidebar: !current.show_sidebar })"></button>
            </span>
          </div>
          <div class="set-row tone-orange">
            <span class="set-icon"><relay-icon name="sparkles" /></span>
            <span class="set-text">
              <strong>Funciones en vista previa <span class="tag-soft tone-orange">Beta</span></strong>
              <small>Activa las secciones que aún están en pruebas, como Insights y presupuestos personales.</small>
            </span>
            <span class="set-control">
              <button type="button" role="switch" class="switch" aria-label="Funciones en vista previa"
                [attr.aria-checked]="current.preview_features_enabled" [disabled]="feedback.busy()"
                (click)="update({ preview_features_enabled: !current.preview_features_enabled })"></button>
            </span>
          </div>
        </div>
      </section>
      <relay-callout kind="info" icon="globe">Zona horaria, formato de fecha, país e inicio de mes son comunes a todo el hogar: están en <strong>Hogar · General</strong>.</relay-callout>

      @if (personalBudgets() && current.preview_features_enabled) {
        <p class="group-label">Presupuesto personal</p>
        <section class="card">
          <relay-card-head icon="users" tone="indigo" title="Compartir tu presupuesto" subtitle="Quién puede ver o editar tu presupuesto personal." [count]="others().length" [divided]="true" />
          <div class="set-list">
            @for (member of others(); track member.id) {
              <div class="set-row">
                <span class="member" aria-hidden="true">{{ initials(member) }}</span>
                <span class="set-text"><strong>{{ fullName(member) }}</strong><small>{{ shareFor(member.id) ? shareLabel(shareFor(member.id)) : 'No ve tu presupuesto' }}</small></span>
                <span class="set-control">
                  <select class="select inline-select" [attr.aria-label]="'Acceso de ' + fullName(member)" [disabled]="feedback.busy()"
                    [ngModel]="shareFor(member.id)" (ngModelChange)="share(member, $event)">
                    @for (option of shareOptions; track option.value) {
                      <option [value]="option.value">{{ option.label }}</option>
                    }
                  </select>
                </span>
              </div>
            } @empty {
              <p class="empty" style="padding: 12px 16px">No hay más miembros en el hogar.</p>
            }
          </div>
        </section>
      }
    }
  `,
})
export class PreferencesSection {
  private readonly api = inject(SettingsApi);
  private readonly admin$ = inject(SettingsAdminApi);
  private readonly session = inject(Session);
  private readonly theme = inject(Theme);
  protected readonly feedback = new Feedback();
  protected readonly ready = this.feedback.ready;
  protected readonly prefs = signal<FullPreferences | null>(null);
  protected readonly themes = THEME_CHOICES;
  protected readonly periods = PERIOD_OPTIONS;
  protected readonly orders = ACCOUNT_ORDER_OPTIONS;
  protected readonly shareOptions = SHARE_OPTIONS;
  protected readonly personalBudgets = signal(false);
  private readonly members = signal<Member[]>([]);
  private readonly shares = signal<BudgetShare[]>([]);
  protected readonly others = computed(() => this.members().filter((member) => member.id !== this.session.user()?.id && member.active));

  constructor() {
    void this.feedback.load(async () => {
      const [prefs, family] = await Promise.all([this.api.preferences(), this.api.family()]);
      this.prefs.set(prefs);
      this.personalBudgets.set(family.personal_budgets);
      if (family.personal_budgets) await this.loadShares();
    });
  }

  protected themeLabel(choice: ThemeChoice): string {
    return THEME_LABELS[choice];
  }

  protected preview(choice: ThemeChoice): Record<string, string> {
    const [rail, card, ink, accent] = THEME_PREVIEWS[choice];
    return { '--p-rail': rail, '--p-card': card, '--p-ink': ink, '--p-accent': accent };
  }

  protected fullName(member: Member): string {
    return [member.first_name, member.last_name].filter(Boolean).join(' ') || 'Sin nombre';
  }

  protected initials(member: Member): string {
    return `${member.first_name?.[0] ?? ''}${member.last_name?.[0] ?? ''}`.toUpperCase() || '?';
  }

  protected shareLabel(permission: string): string {
    return BUDGET_SHARE_LABELS[permission as BudgetPermission] ?? permission;
  }

  protected shareFor(userId: string): string {
    return this.shares().find((share) => share.viewer_id === userId)?.permission ?? '';
  }

  protected async setTheme(choice: ThemeChoice): Promise<void> {
    await this.feedback.run('Tema actualizado', async () => {
      this.prefs.set(await this.api.updatePreferences({ theme: choice }));
      this.theme.followAccount();
      await this.session.refresh();
    });
  }

  protected async update(changes: Partial<FullPreferences>): Promise<void> {
    await this.feedback.run('Preferencias guardadas', async () => {
      this.prefs.set(await this.api.updatePreferences(changes));
      if ('preview_features_enabled' in changes) await this.session.refresh();
    });
  }

  protected async share(member: Member, permission: '' | BudgetPermission): Promise<void> {
    await this.feedback.run('Acceso a tu presupuesto actualizado', async () => {
      await this.admin$.updateBudgetShare(member.id, permission || null);
    });
    await this.loadShares();
  }

  private async loadShares(): Promise<void> {
    const [members, shares] = await Promise.all([this.api.members(), this.admin$.budgetShares()]);
    this.members.set(members);
    this.shares.set(shares);
  }
}
