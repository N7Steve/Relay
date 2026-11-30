import { Component, computed, input } from '@angular/core';
import { classicUrl } from '../core/classic';
import { navItemFor } from '../layout/nav';
import { Icon } from '../shared/icon';

/** Sections not rebuilt yet: explain it and open the classic page. */
@Component({
  selector: 'relay-coming-soon',
  imports: [Icon],
  template: `
    <header class="page-header">
      <div>
        <p class="eyebrow">Próximamente en Relay web</p>
        <h1>{{ item()?.label }}</h1>
      </div>
    </header>
    <section class="card empty-state">
      @if (item(); as current) {
        <span class="empty-icon"><relay-icon [name]="current.icon" /></span>
        <h2>Esta sección todavía vive en Relay clásico</h2>
        <p class="muted">
          Se reconstruirá en las próximas fases. Mientras tanto, ábrela en la versión clásica:
          tu sesión y tus datos son los mismos.
        </p>
        <a class="button button--primary" [href]="classic()">
          Abrir {{ current.label }} en Relay clásico <relay-icon name="external" />
        </a>
      }
    </section>
  `,
})
export class ComingSoonPage {
  /** Route path of the section, from the route data. */
  readonly section = input.required<string>();
  protected readonly item = computed(() => navItemFor(this.section()));
  protected readonly classic = computed(() => classicUrl(this.item()?.classic ?? '/'));
}
