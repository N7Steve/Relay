import { Component, computed, input, model, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Icon } from '../../shared/icon';
import { PASSWORD_RULES } from './password-rules';

/** Styles shared by the pages outside the app shell (sign-up, password reset, invitations). */
export const AUTH_STYLES = `
  .auth-links { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; font-size: 13px; }
  .auth-links a, .auth-links .link-button { font-size: 13px; color: var(--color-link); font-weight: var(--font-weight-medium); }
  .field-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
  @media (max-width: 420px) { .field-row { grid-template-columns: minmax(0, 1fr); } }
  .field input:disabled { color: var(--text-secondary); background-color: var(--color-surface-inset); }
  .field small { font-weight: 400; color: var(--text-secondary); }
  .invite-banner { display: flex; gap: 12px; align-items: flex-start; padding: 12px 14px; border-radius: 12px; font-size: 13px; line-height: 1.45;
    background-color: color-mix(in oklab, var(--color-green-500) 10%, transparent); box-shadow: inset 3px 0 0 var(--color-green-500); }
  .invite-banner relay-icon { flex-shrink: 0; margin-top: 1px; font-size: 16px; color: var(--color-green-500); }
  .invite-banner strong { font-weight: var(--font-weight-semibold); }
  .done { display: flex; flex-direction: column; align-items: center; gap: 12px; text-align: center; font-size: 14px; color: var(--text-secondary); }
  .done relay-icon { font-size: 32px; color: var(--color-green-500); }
  .choices { display: flex; flex-direction: column; gap: 10px; }
`;

/** Password input with a show/hide toggle and, optionally, the sign-up requirements. */
@Component({
  selector: 'relay-password-field',
  imports: [FormsModule, Icon],
  styles: `
    :host { display: block; }
    .password-input { position: relative; display: flex; }
    .password-input input { flex: 1; min-width: 0; padding-right: 40px; }
    .toggle { position: absolute; top: 50%; right: 6px; display: grid; place-items: center; width: 30px; height: 30px; padding: 0; border: 0;
      border-radius: 6px; color: var(--text-secondary); background: transparent; cursor: pointer; transform: translateY(-50%); }
    .toggle:hover { color: var(--text-primary); background-color: var(--color-surface-inset); }
    .meter { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin-top: 10px; }
    .meter span { height: 4px; border-radius: 999px; background-color: var(--color-surface-inset); transition: background-color 150ms ease; }
    .meter span.ok { background-color: var(--color-green-500); }
    .rules { display: flex; flex-direction: column; gap: 4px; margin: 10px 0 0; padding: 0; list-style: none; font-size: 12.5px; font-weight: 400; color: var(--text-secondary); }
    .rules li { display: flex; align-items: center; gap: 6px; }
    .rules li relay-icon { font-size: 13px; opacity: 0.45; }
    .rules li.ok { color: var(--text-primary); }
    .rules li.ok relay-icon { color: var(--color-green-500); opacity: 1; }
  `,
  template: `
    <label class="field">
      <span>{{ label() }}</span>
      <span class="password-input">
        <input
          [name]="name()"
          [type]="visible() ? 'text' : 'password'"
          [autocomplete]="autocomplete()"
          maxlength="72"
          required
          [disabled]="disabled()"
          [ngModel]="value()"
          (ngModelChange)="value.set($event)"
        />
        <button type="button" class="toggle" [attr.aria-label]="visible() ? 'Ocultar contraseña' : 'Mostrar contraseña'"
          [attr.aria-pressed]="visible()" (click)="visible.set(!visible())">
          <relay-icon [name]="visible() ? 'eye-off' : 'eye'" />
        </button>
      </span>
    </label>
    @if (rules()) {
      <div class="meter" aria-hidden="true">
        @for (rule of checks(); track rule.key) {
          <span [class.ok]="rule.ok"></span>
        }
      </div>
      <ul class="rules" aria-label="Requisitos de la contraseña">
        @for (rule of checks(); track rule.key) {
          <li [class.ok]="rule.ok"><relay-icon name="check" />{{ rule.label }}</li>
        }
      </ul>
    }
  `,
})
export class PasswordField {
  readonly value = model('');
  readonly label = input('Contraseña');
  readonly name = input('password');
  readonly autocomplete = input('new-password');
  readonly disabled = input(false);
  /** Shows the sign-up requirements under the field. */
  readonly rules = input(false);
  protected readonly visible = signal(false);
  protected readonly checks = computed(() => PASSWORD_RULES.map((rule) => ({ key: rule.key, label: rule.label, ok: rule.test(this.value()) })));
}
