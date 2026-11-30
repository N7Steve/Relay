import { Component, computed, inject, signal } from '@angular/core';
import { Api } from '../../core/api';
import { classicUrl } from '../../core/classic';
import { Icon } from '../../shared/icon';
import { Feedback, SECTION_STYLES, formatDay } from './shared';
import { Callout, SettingsHead, SettingsSkeleton } from './ui';

/** Rendered Markdown from the server: images of the guide live with the Rails assets, on the classic port. */
export function absolutizeAssets(html: string, origin: (path: string) => string = classicUrl): string {
  return html.replace(/(\ssrc=")\/assets\//g, `$1${origin('/assets/')}`);
}

const PROSE = `
  .prose { font-size: 14px; line-height: 1.6; color: var(--text-secondary); overflow-wrap: anywhere; }
  .prose ::ng-deep h1, .prose ::ng-deep h2, .prose ::ng-deep h3, .prose ::ng-deep h4 { margin: 20px 0 8px; color: var(--text-primary); font-weight: var(--font-weight-semibold); line-height: 1.3; }
  .prose ::ng-deep h1 { font-size: 22px; margin-top: 0; }
  .prose ::ng-deep h2 { font-size: 18px; }
  .prose ::ng-deep h3 { font-size: 15px; }
  .prose ::ng-deep p, .prose ::ng-deep ul, .prose ::ng-deep ol { margin: 0 0 10px; }
  .prose ::ng-deep ul, .prose ::ng-deep ol { padding-left: 20px; }
  .prose ::ng-deep a { color: var(--text-link, var(--color-blue-500)); }
  .prose ::ng-deep img { display: block; max-width: 100%; height: auto; margin: 12px 0; border-radius: 10px; box-shadow: var(--shadow-border-xs); }
  .prose ::ng-deep code { padding: 1px 5px; border-radius: 5px; font-family: var(--font-mono); font-size: 12.5px; background-color: var(--color-surface-inset); }
  .prose ::ng-deep pre { padding: 10px 12px; border-radius: 8px; overflow-x: auto; background-color: var(--color-surface-inset); }
  .prose ::ng-deep table { width: 100%; margin: 8px 0 14px; border-collapse: collapse; font-size: 13px; }
  .prose ::ng-deep th, .prose ::ng-deep td { padding: 6px 8px; border: 1px solid var(--border-primary); text-align: left; vertical-align: top; }
  .prose ::ng-deep th { color: var(--text-primary); background-color: var(--color-surface-inset); }
`;

/** Getting-started guide (classic /settings/guides). */
@Component({
  selector: 'relay-settings-guides',
  host: { '[class.is-loading]': '!feedback.ready()' },
  imports: [SettingsHead, SettingsSkeleton, Callout],
  styles: [SECTION_STYLES, PROSE],
  template: `
    <relay-settings-head icon="book-open" tone="blue" title="Guías" subtitle="Primeros pasos: cuentas, movimientos, inversiones y cómo los trata Relay." />
    @if (!feedback.ready()) {
      <relay-settings-skeleton shape="card:8" />
    }
    @if (feedback.error(); as message) {
      <relay-callout kind="danger">{{ message }}</relay-callout>
    }
    @if (html(); as content) {
      <article class="card prose" [innerHTML]="content"></article>
    }
  `,
})
export class GuidesSection {
  private readonly api = inject(Api);
  protected readonly feedback = new Feedback();
  private readonly raw = signal<string | null>(null);
  protected readonly html = computed(() => {
    const value = this.raw();
    return value === null ? null : absolutizeAssets(value);
  });

  constructor() {
    void this.feedback.load(async () => this.raw.set((await this.api.cachedGet<{ html: string }>('/help/guide')).html));
  }
}

interface ReleaseNotes {
  available: boolean;
  name?: string;
  username?: string;
  avatar?: string | null;
  published_at?: string;
  body_html?: string;
  url: string;
}

/** Latest release notes (classic /changelog). */
@Component({
  selector: 'relay-settings-changelog',
  host: { '[class.is-loading]': '!feedback.ready()' },
  imports: [Icon, SettingsHead, SettingsSkeleton, Callout],
  styles: [
    SECTION_STYLES,
    PROSE,
    `
      .byline { display: flex; align-items: center; gap: 10px; font-size: 13px; color: var(--text-secondary); }
      .byline img, .byline .initial { width: 32px; height: 32px; border-radius: 999px; }
      .initial { display: grid; place-items: center; font-weight: var(--font-weight-semibold); background-color: var(--color-surface-inset); }
      .byline strong { display: block; color: var(--text-primary); font-weight: var(--font-weight-medium); }
    `,
  ],
  template: `
    <relay-settings-head icon="box" tone="violet" title="Novedades" subtitle="Notas de la última versión publicada de Relay.">
      <a class="button button--outline" [href]="notes()?.url || releases" target="_blank" rel="noopener noreferrer"><relay-icon name="external-link" />Todas las versiones</a>
    </relay-settings-head>
    @if (!feedback.ready()) {
      <relay-settings-skeleton shape="card:6" />
    }
    @if (feedback.error(); as message) {
      <relay-callout kind="danger">{{ message }}</relay-callout>
    }
    @if (notes(); as current) {
      @if (current.available) {
        <article class="card">
          <div class="byline">
            @if (current.avatar) {
              <img [src]="current.avatar" alt="" width="32" height="32" />
            } @else {
              <span class="initial">{{ (current.username || '?').charAt(0).toUpperCase() }}</span>
            }
            <span><strong>&#64;{{ current.username }}</strong>{{ day(current.published_at) }}</span>
          </div>
          <div class="prose">
            <h2>{{ current.name }}</h2>
            <div [innerHTML]="current.body_html"></div>
          </div>
        </article>
      } @else {
        <relay-callout kind="info" icon="info">No se han podido obtener las notas de la versión. Vuelve a intentarlo más tarde o consulta la página de versiones en GitHub.</relay-callout>
      }
    }
  `,
})
export class ChangelogSection {
  private readonly api = inject(Api);
  protected readonly feedback = new Feedback();
  protected readonly notes = signal<ReleaseNotes | null>(null);
  protected readonly day = formatDay;
  protected readonly releases = 'https://github.com/N7Steve/Relay/releases';

  constructor() {
    void this.feedback.load(async () => this.notes.set(await this.api.cachedGet<ReleaseNotes>('/help/changelog')));
  }
}

/** Feedback (classic /feedback): where to send ideas and bug reports. */
@Component({
  selector: 'relay-settings-feedback',
  imports: [Icon, SettingsHead],
  styles: [
    SECTION_STYLES,
    `
      .choices { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
      .choice { display: flex; gap: 12px; align-items: flex-start; padding: 16px; border-radius: 14px; text-decoration: none; color: inherit;
        background-color: color-mix(in oklab, var(--tone) 6%, var(--color-container)); box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--tone) 20%, transparent); }
      .choice:hover { box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--tone) 45%, transparent); }
      .choice .set-icon { flex-shrink: 0; }
    `,
  ],
  template: `
    <relay-settings-head icon="megaphone" tone="orange" title="Sugerencias" subtitle="Cuéntanos qué echas en falta o qué no funciona. Puedes incluir enlaces a capturas o vídeos." />
    <div class="choices">
      <a class="choice tone-yellow" [href]="issues" target="_blank" rel="noopener noreferrer">
        <span class="set-icon"><relay-icon name="lightbulb" /></span>
        <span class="set-text"><strong>Pedir una funcionalidad</strong><small>Abre una propuesta en GitHub.</small></span>
      </a>
      <a class="choice tone-red" [href]="issues" target="_blank" rel="noopener noreferrer">
        <span class="set-icon"><relay-icon name="bug" /></span>
        <span class="set-text"><strong>Informar de un error</strong><small>Explica qué hiciste, qué esperabas y qué pasó.</small></span>
      </a>
    </div>
  `,
})
export class FeedbackSection {
  protected readonly issues = 'https://github.com/N7Steve/Relay/issues/new';
}
