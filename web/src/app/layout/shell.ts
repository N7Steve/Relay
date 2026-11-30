import { Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { classicUrl } from '../core/classic';
import { Session } from '../core/session';
import { THEME_LABELS, Theme } from '../core/theme';
import { Icon } from '../shared/icon';
import { NAV, SETTINGS_ITEM, navItemFor } from './nav';

@Component({
  selector: 'relay-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Icon],
  template: `
    <div class="shell" [class.nav-open]="navOpen()">
      <aside class="sidebar" [attr.aria-hidden]="null">
        <a routerLink="/" class="brand" (click)="navOpen.set(false)">
          <img src="relay-logo.png" alt="" class="brand-logo" width="28" height="28" />
          <span class="brand-name">Relay</span>
          <span class="brand-tag">web</span>
        </a>

        <nav class="nav" aria-label="Secciones">
          @for (item of nav; track item.path) {
            <a
              class="nav-link"
              [routerLink]="item.path"
              routerLinkActive="active"
              [routerLinkActiveOptions]="{ exact: !!item.exact }"
              (click)="navOpen.set(false)"
            >
              <relay-icon [name]="item.icon" />
              <span>{{ item.label }}</span>
              @if (!item.ready) {
                <span class="nav-soon" title="Aún en Relay clásico">pronto</span>
              }
            </a>
          }
        </nav>

        <div class="sidebar-footer">
          <a
            class="nav-link"
            [routerLink]="settings.path"
            routerLinkActive="active"
            (click)="navOpen.set(false)"
          >
            <relay-icon [name]="settings.icon" /><span>{{ settings.label }}</span>
          </a>
          <a class="nav-link" [href]="classicHere()">
            <relay-icon name="external" /><span>Relay clásico</span>
          </a>
          <div class="user-card">
            <span class="avatar" aria-hidden="true">{{ session.user()?.initials }}</span>
            <span class="user-meta">
              <strong>{{ session.user()?.display_name }}</strong>
              <small>{{ session.family()?.name || session.user()?.email }}</small>
            </span>
            <button
              type="button"
              class="icon-button"
              (click)="theme.cycle()"
              [attr.aria-label]="'Tema: ' + themeLabel()"
              [title]="'Tema: ' + themeLabel()"
            >
              <relay-icon name="theme" />
            </button>
            <button
              type="button"
              class="icon-button"
              (click)="session.signOut()"
              aria-label="Cerrar sesión"
              title="Cerrar sesión"
            >
              <relay-icon name="logout" />
            </button>
          </div>
        </div>
      </aside>

      <div class="main">
        <header class="topbar">
          <button
            type="button"
            class="icon-button"
            [attr.aria-label]="navOpen() ? 'Cerrar menú' : 'Abrir menú'"
            [attr.aria-expanded]="navOpen()"
            (click)="navOpen.set(!navOpen())"
          >
            <relay-icon [name]="navOpen() ? 'close' : 'menu'" />
          </button>
          <a routerLink="/" class="brand brand-compact">
            <img src="relay-logo.png" alt="" class="brand-logo" width="24" height="24" />
            <span class="brand-name">Relay</span>
          </a>
          <span class="avatar avatar-sm" aria-hidden="true">{{ session.user()?.initials }}</span>
        </header>
        @if (session.user()?.impersonated) {
          <p class="banner">Estás viendo Relay como otra persona de la familia.</p>
        }
        <main class="content">
          <router-outlet />
        </main>
      </div>
      <div class="scrim" (click)="navOpen.set(false)"></div>
    </div>
  `,
})
export class Shell {
  protected readonly session = inject(Session);
  protected readonly theme = inject(Theme);
  private readonly router = inject(Router);
  protected readonly nav = NAV;
  protected readonly settings = SETTINGS_ITEM;
  protected readonly navOpen = signal(false);
  private readonly url = signal(this.router.url);
  protected readonly themeLabel = computed(() => THEME_LABELS[this.theme.choice()]);

  /** The same page in classic Relay when it has one, otherwise its home. */
  protected readonly classicHere = computed(() => {
    const path = this.url().split(/[?#]/)[0];
    const item = navItemFor(path);
    if (item) return classicUrl(item.classic);
    const account = /^\/accounts\/([0-9a-f-]{36})$/.exec(path);
    return classicUrl(account ? `/accounts/${account[1]}` : '/');
  });

  constructor() {
    this.router.events
      .pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe((event) => this.url.set(event.urlAfterRedirects));
  }
}
