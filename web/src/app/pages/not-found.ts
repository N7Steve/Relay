import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';

@Component({
  selector: 'relay-not-found',
  imports: [RouterLink],
  template: `
    <section class="card empty-state">
      <h1>No encontramos esta página</h1>
      <p class="muted">Puede que aún no exista en Relay web.</p>
      <a class="button button--secondary" routerLink="/">Volver al inicio</a>
    </section>
  `,
})
export class NotFoundPage {}
