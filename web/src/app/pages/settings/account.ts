import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Api, errorMessage } from '../../core/api';
import { PollTimer } from '../../core/poll';
import { LayoutPrefs } from '../../core/prefs';
import { Session } from '../../core/session';
import {
  ACCOUNT_ORDER_OPTIONS,
  type FamilySettings,
  type FullPreferences,
  LOCALE_OPTIONS,
  PERIOD_OPTIONS,
  SettingsApi,
  withCurrent,
} from '../../core/settings';
import { THEME_CHOICES, THEME_LABELS, Theme, type ThemeChoice } from '../../core/theme';
import { Icon } from '../../shared/icon';
import { UserAvatar } from '../../shared/user-avatar';
import { SettingsAdminApi } from './admin-api';
import { ConfirmDialog } from './confirm-dialog';
import { Feedback, SECTION_STYLES } from './shared';
import { Callout, CardHead, SettingsHead, SettingsSkeleton } from './ui';

/** What the server keeps (`User#ensure_valid_profile_image`); other types would be dropped. */
const AVATAR_TYPES = ['image/jpeg', 'image/png'];

/** Sign-in email and the change waiting for its confirmation link (GET/POST /api/v1/email_change). */
interface EmailState {
  email: string;
  unconfirmed_email: string | null;
  confirmation_required: boolean;
  confirmation_sent?: boolean;
}

/** Profile: picture, name, language, household name and the danger zone (reset data, delete account). */
@Component({
  selector: 'relay-settings-profile',
  host: { '[class.is-loading]': '!ready()' },
  imports: [FormsModule, Icon, ConfirmDialog, SettingsHead, CardHead, Callout, SettingsSkeleton, UserAvatar],
  styles: [
    SECTION_STYLES,
    `
      .identity { flex-direction: row; align-items: center; gap: 20px; flex-wrap: wrap; padding: 20px; }
      .avatar-xl { position: relative; display: grid; place-items: center; width: 76px; height: 76px; overflow: hidden; border-radius: 999px; flex-shrink: 0;
        font-size: 26px; font-weight: var(--font-weight-semibold); color: var(--color-white);
        background-image: linear-gradient(135deg, var(--color-indigo-500), var(--color-violet-500));
        box-shadow: 0 0 0 4px var(--color-container), 0 0 0 5px color-mix(in oklab, var(--color-indigo-500) 30%, transparent); }
      .identity-text { display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 200px; }
      .identity-name { font-size: 20px; font-weight: var(--font-weight-semibold); letter-spacing: -0.01em; }
      .identity-mail { font-size: 13px; color: var(--text-secondary); }
      .identity-meta { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
      .identity-meta relay-icon { font-size: 12px; }
      .avatar-actions { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; }
      .avatar-actions .hint { margin-top: 2px; }
      .file-input { position: absolute; width: 1px; height: 1px; opacity: 0; pointer-events: none; }
      .hint { font-size: 12px; color: var(--text-secondary); }
      .form-foot { display: flex; align-items: center; justify-content: flex-end; gap: 12px; flex-wrap: wrap; }
      .resend { margin-left: 4px; font-size: 13px; }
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
        <relay-user-avatar [src]="avatarUrl()" [initials]="session.user()?.initials" />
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
          <input class="file-input" type="file" accept="image/jpeg,image/png" [disabled]="feedback.busy()" (change)="pickAvatar($event)" />
        </label>
        @if (avatarUrl()) {
          <button type="button" class="button button--secondary button--small" [disabled]="feedback.busy()" (click)="removeAvatar()">
            <relay-icon name="trash-2" />Quitar
          </button>
        }
        <span class="hint">JPEG o PNG · máx. 5 MB</span>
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
          <button type="submit" class="button button--primary" [disabled]="feedback.busy() || !loaded()">
            <relay-icon name="check" />Guardar perfil
          </button>
        </div>
      </form>
    </section>

    <section class="card">
      <relay-card-head icon="mail" tone="green" title="Correo electrónico" subtitle="Con él entras en Relay y recibes los avisos y enlaces." [divided]="true" />
      @if (emailState()?.unconfirmed_email; as pending) {
        <relay-callout kind="warning" icon="mail">
          Falta confirmar <strong>{{ pending }}</strong>: abre el enlace que enviamos a esa dirección (caduca en 24 horas).
          Hasta entonces sigues entrando con {{ emailState()?.email }}.
          <button type="button" class="link-button resend" [disabled]="feedback.busy()" (click)="resendConfirmation()">Reenviar el correo</button>
        </relay-callout>
      }
      <form class="inline-form" (ngSubmit)="changeEmail()">
        <label class="form-field">
          <span class="form-field__label">Correo nuevo</span>
          <input class="form-field__input" type="email" name="new_email" autocomplete="email" required
            [placeholder]="emailState()?.email ?? session.user()?.email ?? ''" [(ngModel)]="newEmail" />
        </label>
        <button type="submit" class="button button--secondary" [disabled]="feedback.busy() || !emailState() || !newEmail.trim()">
          <relay-icon name="mail" />Cambiar correo
        </button>
      </form>
      <p class="hint">
        {{ emailState()?.confirmation_required === false
          ? 'El cambio se aplica al momento.'
          : 'Te enviaremos un enlace a la nueva dirección; el cambio se aplica cuando lo abras.' }}
      </p>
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
  private readonly settings = inject(SettingsApi);
  private readonly admin$ = inject(SettingsAdminApi);
  protected readonly session = inject(Session);
  protected readonly feedback = new Feedback();
  private readonly resetPoll = new PollTimer();
  protected readonly ready = this.feedback.ready;
  private readonly api = inject(Api);
  protected readonly emailState = signal<EmailState | null>(null);
  protected newEmail = '';
  protected readonly loaded = signal(false);
  protected readonly locales = signal(LOCALE_OPTIONS);
  protected readonly family = signal<FamilySettings | null>(null);
  protected readonly admin = computed(() => !!this.session.user()?.admin);
  protected readonly confirming = signal<'reset' | 'delete' | null>(null);
  protected readonly resetting = signal(false);
  protected readonly resetProgress = signal('');
  /** The session links the picture (versioned per upload), as the shell does. */
  protected readonly avatarUrl = computed(() => this.session.user()?.avatar_url ?? null);
  protected firstName = '';
  protected lastName = '';
  protected locale = '';
  protected familyName = '';

  constructor() {
    void this.feedback.load(async () => {
      const [profile, family, email] = await Promise.all([
        this.settings.profile(),
        this.settings.family(),
        this.api.get<EmailState>('/email_change'),
      ]);
      this.emailState.set(email);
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
      const profile = await this.settings.updateProfile({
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

  /** Same flow as classic: the new address waits for its emailed link unless the instance skips confirmation. */
  protected async changeEmail(): Promise<void> {
    const email = this.newEmail.trim();
    if (!email) return;
    const ok = await this.feedback.run(null, async () => {
      const result = await this.api.post<EmailState>('/email_change', { email });
      this.emailState.set(result);
      if (!result.confirmation_sent) await this.session.refresh();
    });
    if (!ok) return;
    this.newEmail = '';
    this.feedback.flash(
      this.emailState()?.confirmation_sent ? `Te hemos enviado un enlace a ${email} para confirmar el cambio.` : 'Correo actualizado',
    );
  }

  protected async resendConfirmation(): Promise<void> {
    const pending = this.emailState()?.unconfirmed_email;
    await this.feedback.run(`Enlace reenviado a ${pending}`, async () => {
      this.emailState.set(await this.api.post<EmailState>('/email_change/resend'));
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
      this.feedback.error.set('La foto debe ser JPEG o PNG y ocupar como mucho 5 MB.');
      return;
    }
    await this.feedback.run('Foto actualizada', async () => {
      const token = await this.admin$.upload(file);
      await this.admin$.setProfileImage(token);
      await this.session.refresh();
    });
  }

  protected async removeAvatar(): Promise<void> {
    await this.feedback.run('Foto eliminada', async () => {
      await this.admin$.setProfileImage(null);
      await this.session.refresh();
    });
  }

  protected async reset(): Promise<void> {
    const ok = await this.feedback.run(null, async () => void (await this.admin$.resetFamily()));
    this.confirming.set(null);
    if (!ok) return;
    this.resetting.set(true);
    for (let attempt = 0; attempt < 120; attempt++) {
      // Stop polling (and touching the page) once the user leaves it.
      if (!(await this.resetPoll.wait(2000))) return;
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

/** Mini preview per theme: rail/surface, card, text and accent (nav indicator + primary action), from each palette. */
const THEME_PREVIEWS: Record<ThemeChoice, [string, string, string, string]> = {
  light: ['#f7f7f7', '#ffffff', '#171717', '#171717'],
  dark: ['#0b0b0b', '#242424', '#ffffff', '#ffffff'],
  relay: ['#080a1a', '#161935', '#e3e5f2', 'linear-gradient(120deg, #4c78ff, #8a5cff)'],
  ilos: ['#0b0d10', '#11151a', '#e6e9ef', '#4fd1c5'],
  grafito: ['#191b1e', '#212428', '#e8e9eb', '#a9bdd6'],
  aurora: ['#0a0f14', '#111921', '#e8eef2', 'linear-gradient(135deg, #6ee7b7, #a78bfa)'],
  ocaso: ['#120d0c', '#1a1412', '#f4ece7', 'linear-gradient(135deg, #fbbf77, #f472b6)'],
  malva: ['#131018', '#1c1623', '#f1ecf6', 'linear-gradient(135deg, #cdb1f5, #e7a8c8)'],
  medianoche: ['#05060a', '#0d0f16', '#e9ebf2', 'linear-gradient(135deg, #7aa2ff, #b18cff)'],
  abisal: ['#031019', '#091a25', '#e3eef4', 'linear-gradient(135deg, #5eead4, #60a5fa)'],
  boreal: ['#060e0b', '#0d1713', '#e7f0ea', 'linear-gradient(135deg, #86efac, #f9a8d4)'],
  nebulosa: ['#0c0919', '#151029', '#eceaf8', 'linear-gradient(135deg, #a5b4fc, #f0abfc)'],
};

/** Custom MCP instructions (GET/PATCH /api/v1/mcp_instructions, Relay web session only). */
interface McpInstructions {
  instructions: string | null;
  max_length: number;
}

/** Preferences: theme, defaults, interface and MCP instructions (classic Preferencias + Apariencia). */
@Component({
  selector: 'relay-settings-preferences',
  host: { '[class.is-loading]': '!ready()' },
  imports: [FormsModule, RouterLink, Icon, SettingsHead, CardHead, Callout, SettingsSkeleton],
  styles: [
    SECTION_STYLES,
    `
      .themes { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
      @media (max-width: 720px) { .themes { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
      .theme-label { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 0 2px; }
      .theme-check { color: var(--color-violet-500); font-size: 16px; }
      .theme[aria-checked='true'] { border-color: var(--color-violet-500) !important; box-shadow: 0 0 0 1px var(--color-violet-500) !important;
        background-color: color-mix(in oklab, var(--color-violet-500) 6%, var(--color-container)); }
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
      .inline-select { width: auto; min-width: 150px; padding: 6px 8px; font-size: 13px; }
      .mcp-form { display: flex; flex-direction: column; gap: 12px; }
      .mcp-form textarea { min-height: 132px; line-height: 1.5; }
      .mcp-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
      .mcp-foot small { flex: 1 1 320px; color: var(--text-secondary); font-size: 12.5px; }
    `,
  ],
  template: `
    <relay-settings-head icon="palette" tone="violet" title="Preferencias" subtitle="Apariencia y valores por defecto de tu usuario. Se comparten con Relay clásico." />
    @if (!ready()) {
      <relay-settings-skeleton shape="label card-:1 label card:2 card:2" />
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
        <relay-card-head icon="sun-moon" tone="violet" title="Tema" subtitle="De Aurora a Nebulosa, todos oscuros, con color y degradados al estilo Ilos." />
        <div class="themes" role="radiogroup" aria-label="Tema">
          @for (option of themes; track option) {
            <button type="button" role="radio" class="theme" [attr.aria-checked]="current.theme === option"
              [disabled]="feedback.busy()" (click)="setTheme(option)">
              <span class="preview" [style]="preview(option)"><i></i><i></i></span>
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
          <div class="set-row tone-blue">
            <span class="set-icon"><relay-icon name="panel-left-close" /></span>
            <span class="set-text">
              <strong>Barra de secciones solo con iconos</strong>
              <small>Oculta los nombres de Inicio, Transacciones, Agenda… para ganar espacio. Se guarda en este navegador.</small>
            </span>
            <span class="set-control">
              <button type="button" role="switch" class="switch" aria-label="Barra de secciones solo con iconos"
                [attr.aria-checked]="compactRail()" (click)="compactRail.set(!compactRail())"></button>
            </span>
          </div>
          <div class="set-row tone-violet">
            <span class="set-icon"><relay-icon name="users" /></span>
            <span class="set-text">
              <strong>Gastos compartidos</strong>
              <small>Muestra lo relacionado con gastos compartidos: la opción en cada gasto, sus marcas y los gastos ajustados de Informes. Al ocultarlo no se borra nada.</small>
            </span>
            <span class="set-control">
              <button type="button" role="switch" class="switch" aria-label="Gastos compartidos"
                [attr.aria-checked]="current.shared_expenses_enabled" [disabled]="feedback.busy()"
                (click)="update({ shared_expenses_enabled: !current.shared_expenses_enabled })"></button>
            </span>
          </div>
          <div class="set-row tone-orange">
            <span class="set-icon"><relay-icon name="sparkles" /></span>
            <span class="set-text">
              <strong>Funciones en vista previa <span class="tag-soft tone-orange">Beta</span></strong>
              <small>Activa las secciones que aún están en pruebas, como Insights.</small>
            </span>
            <span class="set-control">
              <button type="button" role="switch" class="switch" aria-label="Funciones en vista previa"
                [attr.aria-checked]="current.preview_features_enabled" [disabled]="feedback.busy()"
                (click)="update({ preview_features_enabled: !current.preview_features_enabled })"></button>
            </span>
          </div>
        </div>
      </section>
      @if (mcp(); as limits) {
        <p class="group-label">Asistentes</p>
        <section class="card">
          <relay-card-head icon="bot" tone="indigo" title="MCP"
            subtitle="Explica a los agentes conectados a tu usuario cómo gestionas tus cuentas y cómo concilias los movimientos." [divided]="true" />
          <relay-callout kind="info">Para enseñar qué significan tus movimientos (conceptos bancarios, comercios, devoluciones, agrupaciones) usa
            <a routerLink="/knowledge">Conocimiento</a>: entradas consultables que los asistentes leen antes de sincronizar y amplían al revisar tus correcciones.</relay-callout>
          <form class="mcp-form" (ngSubmit)="saveInstructions()">
            <label class="form-field">
              <span class="form-field__label">Instrucciones personalizadas</span>
              <textarea class="form-field__input" name="instructions" rows="6" [maxlength]="limits.max_length" [(ngModel)]="instructions"
                placeholder="Si una transferencia indica «Parte del alquiler», comprueba si es un reembolso de un gasto compartido antes de clasificarla como ingreso."></textarea>
            </label>
            <div class="mcp-foot">
              <small>{{ instructions.length }} / {{ limits.max_length }} caracteres. Deja el campo vacío para eliminar tus instrucciones.
                Los clientes que solo leen las instrucciones al conectarse deben reconectarse para ver los cambios.</small>
              <button type="submit" class="button button--primary" [disabled]="feedback.busy() || instructions === (limits.instructions ?? '')">
                <relay-icon name="check" />Guardar instrucciones
              </button>
            </div>
          </form>
        </section>
      }
      <relay-callout kind="info" icon="globe">Zona horaria, formato de fecha, país e inicio de mes son comunes a todo el hogar: están en <strong>Hogar · General</strong>.</relay-callout>
    }
  `,
})
export class PreferencesSection {
  private readonly api = inject(SettingsApi);
  private readonly http = inject(Api);
  private readonly session = inject(Session);
  private readonly theme = inject(Theme);
  protected readonly feedback = new Feedback();
  protected readonly ready = this.feedback.ready;
  protected readonly prefs = signal<FullPreferences | null>(null);
  protected readonly themes = THEME_CHOICES;
  /** This browser only, like the other shell layout choices. */
  protected readonly compactRail = inject(LayoutPrefs).compactRail;
  protected readonly periods = PERIOD_OPTIONS;
  protected readonly orders = ACCOUNT_ORDER_OPTIONS;
  /** Saved instructions and limit; `instructions` is the draft being typed. */
  protected readonly mcp = signal<McpInstructions | null>(null);
  protected instructions = '';

  constructor() {
    void this.feedback.load(async () => {
      const [prefs, mcp] = await Promise.all([this.api.preferences(), this.http.get<McpInstructions>('/mcp_instructions')]);
      this.prefs.set(prefs);
      this.setMcp(mcp);
    });
  }

  protected async saveInstructions(): Promise<void> {
    const text = this.instructions.trim();
    await this.feedback.run(text ? 'Instrucciones MCP guardadas' : 'Instrucciones MCP eliminadas', async () => {
      this.setMcp(await this.http.patch<McpInstructions>('/mcp_instructions', { instructions: text }));
    });
  }

  private setMcp(mcp: McpInstructions): void {
    this.mcp.set(mcp);
    this.instructions = mcp.instructions ?? '';
  }

  protected themeLabel(choice: ThemeChoice): string {
    return THEME_LABELS[choice];
  }

  protected preview(choice: ThemeChoice): Record<string, string> {
    const [rail, card, ink, accent] = THEME_PREVIEWS[choice];
    return { '--p-rail': rail, '--p-card': card, '--p-ink': ink, '--p-accent': accent };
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
      if ('preview_features_enabled' in changes || 'shared_expenses_enabled' in changes) await this.session.refresh();
    });
  }
}
