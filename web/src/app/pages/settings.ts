import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { errorMessage } from '../core/api';
import { classicUrl } from '../core/classic';
import { type Preferences, Phase3, type SecurityStatus } from '../core/phase3';
import { Session } from '../core/session';
import { THEME_LABELS, Theme, type ThemeChoice } from '../core/theme';
import { Icon } from '../shared/icon';

const LINKS: { label: string; path: string }[] = [
  { label: 'Perfil, familia y miembros', path: '/settings/profile' },
  { label: 'Seguridad, MFA y passkeys', path: '/settings/security' },
  { label: 'Categorías', path: '/categories' },
  { label: 'Etiquetas', path: '/tags' },
  { label: 'Comercios', path: '/family_merchants' },
  { label: 'Claves de API', path: '/settings/api_keys' },
  { label: 'Apariencia y preferencias', path: '/settings/preferences' },
  { label: 'Exportaciones y copias', path: '/family_exports' },
];

@Component({
  selector: 'relay-settings',
  imports: [FormsModule, Icon],
  template: `
    <header class="page-header">
      <div>
        <p class="eyebrow">{{ session.user()?.email }}</p>
        <h1>Ajustes</h1>
      </div>
    </header>

    @if (error(); as message) {
      <p class="alert alert--error" role="alert">{{ message }}</p>
    }
    @if (notice(); as message) {
      <p class="alert alert--ok" role="status">{{ message }}</p>
    }

    <div class="grid-2">
      <section class="card">
        <header class="card-header"><h2>Perfil</h2></header>
        <form class="stack" (ngSubmit)="saveProfile()">
          <label class="field">
            <span>Nombre</span>
            <input name="first_name" [(ngModel)]="firstName" autocomplete="given-name" />
          </label>
          <label class="field">
            <span>Apellidos</span>
            <input name="last_name" [(ngModel)]="lastName" autocomplete="family-name" />
          </label>
          <button type="submit" class="button button--primary" [disabled]="busy()">Guardar perfil</button>
        </form>
      </section>

      <section class="card">
        <header class="card-header"><h2>Preferencias</h2></header>
        @if (preferences(); as prefs) {
          <div class="stack">
            <fieldset class="field">
              <legend>Tema (para Relay clásico y Relay web)</legend>
              <div class="segmented segmented--small" role="radiogroup" aria-label="Tema">
                @for (option of themes; track option) {
                  <button type="button" role="radio" [attr.aria-checked]="prefs.theme === option"
                    [class.active]="prefs.theme === option" [disabled]="busy()" (click)="setTheme(option)">{{ themeLabel(option) }}</button>
                }
              </div>
            </fieldset>
            <label class="toggle">
              <input type="checkbox" [checked]="prefs.preview_features_enabled" [disabled]="busy()"
                (change)="setPreview($any($event.target).checked)" />
              <span>
                <strong>Funciones en vista previa</strong>
                <small class="muted">Activa Objetivos y otras secciones en pruebas.</small>
              </span>
            </label>
          </div>
        } @else {
          <p class="skeleton skeleton-row">&nbsp;</p>
        }
      </section>

      <section class="card">
        <header class="card-header"><h2>Seguridad</h2></header>
        @if (security(); as status) {
          <ul class="checklist checklist--single">
            <li [class.done]="status.mfa_enabled"><span class="check" aria-hidden="true">{{ status.mfa_enabled ? '✓' : '·' }}</span>Verificación en dos pasos {{ status.mfa_enabled ? 'activada' : 'desactivada' }}</li>
            <li [class.done]="status.passkey_count > 0"><span class="check" aria-hidden="true">{{ status.passkey_count ? '✓' : '·' }}</span>{{ status.passkey_count }} passkeys</li>
            <li class="done"><span class="check" aria-hidden="true">✓</span>{{ status.sessions }} sesiones abiertas</li>
            <li><span class="check" aria-hidden="true">·</span>{{ status.active_api_keys }} claves de API activas</li>
          </ul>
          <p class="muted small">Los cambios de seguridad se hacen en Relay clásico, que pide confirmación en el navegador.</p>
        } @else {
          <p class="skeleton skeleton-row">&nbsp;</p>
        }
      </section>

      <section class="card">
        <header class="card-header"><h2>Más ajustes</h2></header>
        <nav class="link-list" aria-label="Ajustes en Relay clásico">
          @for (link of links; track link.path) {
            <a [href]="classicUrl(link.path)">{{ link.label }}<relay-icon name="external" /></a>
          }
        </nav>
      </section>
    </div>
  `,
})
export class SettingsPage {
  private readonly phase3 = inject(Phase3);
  protected readonly session = inject(Session);
  private readonly theme = inject(Theme);
  protected readonly preferences = signal<Preferences | null>(null);
  protected readonly security = signal<SecurityStatus | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly themes: ThemeChoice[] = ['light', 'dark', 'relay', 'system'];
  protected readonly links = LINKS;
  protected readonly classicUrl = classicUrl;
  protected firstName = '';
  protected lastName = '';

  constructor() {
    void this.load();
  }

  protected themeLabel(choice: ThemeChoice): string {
    return THEME_LABELS[choice];
  }

  protected async saveProfile(): Promise<void> {
    await this.run('Perfil guardado', async () => {
      const profile = await this.phase3.updateProfile({ first_name: this.firstName.trim(), last_name: this.lastName.trim() });
      this.firstName = profile.first_name ?? '';
      this.lastName = profile.last_name ?? '';
      await this.session.refresh();
    });
  }

  protected async setTheme(choice: ThemeChoice): Promise<void> {
    await this.run('Tema actualizado', async () => {
      this.preferences.set(await this.phase3.updatePreferences({ theme: choice }));
      this.theme.followAccount();
      await this.session.refresh();
    });
  }

  protected async setPreview(enabled: boolean): Promise<void> {
    await this.run(enabled ? 'Vista previa activada' : 'Vista previa desactivada', async () => {
      this.preferences.set(await this.phase3.updatePreferences({ preview_features_enabled: enabled }));
      await this.session.refresh();
    });
  }

  private async load(): Promise<void> {
    try {
      const [profile, preferences, security] = await Promise.all([
        this.phase3.profile(),
        this.phase3.preferences(),
        this.phase3.security(),
      ]);
      this.firstName = profile.first_name ?? '';
      this.lastName = profile.last_name ?? '';
      this.preferences.set(preferences);
      this.security.set(security);
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  private async run(success: string, action: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      await action();
      this.notice.set(success);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
