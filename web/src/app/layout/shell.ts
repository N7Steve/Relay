import { DOCUMENT } from '@angular/common';
import { Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Title } from '@angular/platform-browser';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { classicUrl } from '../core/classic';
import { Finance } from '../core/finance';
import { LayoutPrefs, storedSignal } from '../core/prefs';
import { Session } from '../core/session';
import { THEME_LABELS, Theme } from '../core/theme';
import { Icon } from '../shared/icon';
import { UserAvatar } from '../shared/user-avatar';
import { AccountsPanel } from './accounts-panel';
import { MENU, RAIL, navItemFor } from './nav';

const PANEL_MIN = 240;
const PANEL_MAX = 480;

/** Classic layout: icon rail, resizable accounts panel and the page with a sticky top bar. */
@Component({
  selector: 'relay-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Icon, AccountsPanel, UserAvatar],
  template: `
    <div class="app" [class.nav-open]="navOpen()" [class.panel-hidden]="!panelVisible() || fullPage()" [class.full-page]="fullPage()"
      [class.rail-compact]="compactRail()" [style.--panel-width.px]="panelWidth()">
      <nav class="rail" aria-label="Secciones">
        <a routerLink="/" class="rail-logo" aria-label="Relay — Inicio" (click)="navOpen.set(false)">
          <img src="relay-logo.png" alt="" width="36" height="36" />
        </a>
        <ul class="rail-items">
          @for (item of rail(); track item.path) {
            <li>
              <a class="rail-item" [routerLink]="item.path" routerLinkActive="active"
                [routerLinkActiveOptions]="{ exact: !!item.exact }" (click)="navOpen.set(false)"
                [attr.title]="compactRail() ? item.label : null" [attr.aria-label]="compactRail() ? item.label : null">
                <span class="rail-indicator"></span>
                <span class="rail-icon"><relay-icon [name]="item.icon" /></span>
                <span class="rail-label">{{ item.label }}</span>
              </a>
            </li>
          }
          @if (session.user()?.family_manager) {
            <li>
              <a class="rail-item" routerLink="/family" routerLinkActive="active" (click)="navOpen.set(false)"
                [attr.title]="compactRail() ? 'Familia' : null" [attr.aria-label]="compactRail() ? 'Familia' : null">
                <span class="rail-indicator"></span>
                <span class="rail-icon"><relay-icon name="users" /></span>
                <span class="rail-label">Familia</span>
              </a>
            </li>
          }
        </ul>
        <div class="rail-bottom">
          <a class="rail-help" [href]="classicHere()" title="Abrir en Relay clásico" aria-label="Abrir en Relay clásico">
            <relay-icon name="external-link" />
          </a>
          <button type="button" class="avatar-button" (click)="menuOpen.set(!menuOpen())" [attr.aria-expanded]="menuOpen()"
            aria-label="Menú de usuario">
            <span class="avatar"><relay-user-avatar [src]="session.user()?.avatar_url" [initials]="session.user()?.initials" /></span>
          </button>
          @if (menuOpen()) {
            <div class="user-menu" role="menu" animate.leave="motion-pop-out">
              <div class="user-menu-header">
                <span class="avatar avatar--lg"><relay-user-avatar [src]="session.user()?.avatar_url" [initials]="session.user()?.initials" /></span>
                <span>
                  <strong>{{ session.user()?.display_name }}</strong>
                  <small>{{ session.user()?.email }}</small>
                </span>
              </div>
              @for (item of menu; track item.path) {
                <a role="menuitem" [routerLink]="item.path" (click)="closeMenus()"><relay-icon [name]="item.icon" />{{ item.label }}</a>
              }
              <hr />
              <button type="button" role="menuitem" (click)="theme.cycle()"><relay-icon name="sun-moon" />Tema: {{ themeLabel() }}</button>
              <a role="menuitem" [href]="classicHere()"><relay-icon name="external-link" />Relay clásico</a>
              <button type="button" role="menuitem" (click)="session.signOut()"><relay-icon name="log-out" />Cerrar sesión</button>
            </div>
            <div class="menu-scrim" (click)="menuOpen.set(false)"></div>
          }
        </div>
      </nav>

      <aside class="panel" aria-label="Cuentas">
        <div class="panel-scroll">
          <relay-accounts-panel (navigate)="navOpen.set(false)" />
        </div>
        <div class="panel-resize" (pointerdown)="startResize($event)" title="Arrastra para cambiar el ancho"></div>
      </aside>

      <div class="main">
        <header class="topbar">
          <button type="button" class="icon-button mobile-only" aria-label="Menú" (click)="navOpen.set(!navOpen())">
            <relay-icon [name]="navOpen() ? 'x' : 'menu'" />
          </button>
          @if (!fullPage()) {
            <button type="button" class="icon-button desktop-only" [attr.aria-pressed]="panelVisible()"
              aria-label="Mostrar u ocultar las cuentas" (click)="panelVisible.set(!panelVisible())">
              <relay-icon name="panel-left" />
            </button>
          }
          <nav class="breadcrumb" aria-label="Ruta">
            <a routerLink="/">Inicio</a>
            @if (pageTitle() && pageTitle() !== 'Inicio') {
              <relay-icon name="chevron-right" />
              <span>{{ pageTitle() }}</span>
            }
          </nav>
          <span class="spacer"></span>
          <button type="button" class="icon-button" [attr.aria-pressed]="privacy()" (click)="privacy.set(!privacy())"
            [attr.aria-label]="privacy() ? 'Mostrar importes' : 'Ocultar importes'" [title]="privacy() ? 'Mostrar importes' : 'Ocultar importes'">
            <relay-icon [name]="privacy() ? 'eye-off' : 'eye'" />
          </button>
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
  protected readonly finance = inject(Finance);
  private readonly router = inject(Router);
  private readonly title = inject(Title);
  private readonly document = inject(DOCUMENT);
  protected readonly menu = MENU;
  protected readonly navOpen = signal(false);
  protected readonly menuOpen = signal(false);
  protected readonly panelVisible = storedSignal('panel-visible', true);
  protected readonly panelWidth = storedSignal('panel-width', 320);
  protected readonly privacy = storedSignal('privacy', false);
  /** Icon-only rail, chosen in Ajustes › Preferencias. */
  protected readonly compactRail = inject(LayoutPrefs).compactRail;
  private readonly url = signal(this.router.url);
  protected readonly pageTitle = signal('');
  /** Pages that use the whole width, like classic settings: the accounts panel folds away. */
  protected readonly fullPage = computed(() => /^\/settings(?:[/?#]|$)/.test(this.url()));
  protected readonly themeLabel = computed(() => THEME_LABELS[this.theme.choice()]);

  /** Hogar only for members of a household account, as in classic Relay. */
  protected readonly rail = computed(() =>
    RAIL.filter((item) => item.path !== '/household' || (this.finance.accounts() ?? []).some((account) => account.household)),
  );

  /** The same page in classic Relay when it has one, otherwise its home. */
  protected readonly classicHere = computed(() => {
    const path = this.url().split(/[?#]/)[0];
    const item = navItemFor(path);
    if (item) return classicUrl(item.classic);
    const account = /^\/accounts\/([0-9a-f-]{36})$/.exec(path);
    return classicUrl(account ? `/accounts/${account[1]}` : '/');
  });

  constructor() {
    void this.finance.refresh();
    this.router.events
      .pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe((event) => {
        this.url.set(event.urlAfterRedirects);
      });
    // Titles read "Section · Relay" (pages such as an account set their own);
    // the breadcrumb follows the document title.
    const readTitle = () => this.pageTitle.set(this.title.getTitle().replace(/ · Relay$/, ''));
    const titleObserver = new MutationObserver(readTitle);
    titleObserver.observe(this.document.head, { subtree: true, childList: true, characterData: true });
    readTitle();
    inject(DestroyRef).onDestroy(() => titleObserver.disconnect());
    effect(() => this.document.documentElement.classList.toggle('privacy', this.privacy()));
  }

  protected closeMenus(): void {
    this.menuOpen.set(false);
    this.navOpen.set(false);
  }

  /** Drag the panel edge (240–480px, like the classic sidebar). */
  protected startResize(event: PointerEvent): void {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = this.panelWidth();
    const move = (moveEvent: PointerEvent) => {
      const width = Math.min(PANEL_MAX, Math.max(PANEL_MIN, startWidth + moveEvent.clientX - startX));
      this.panelWidth.set(Math.round(width));
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      this.document.body.classList.remove('resizing');
    };
    this.document.body.classList.add('resizing');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  }
}
