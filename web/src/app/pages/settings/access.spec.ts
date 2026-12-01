import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AccessSection, type AccountSecurity, passwordProblem } from './access';

const SECURITY: AccountSecurity = {
  has_password: true,
  mfa_enabled: false,
  encryption_unconfigured: false,
  sso_available: false,
  sso_unlinkable: false,
  passkeys: [],
  sso_identities: [],
};

/** Typing fires an input event; a password manager may fill the field without one. */
function fill(input: HTMLInputElement, value: string, { silently = false } = {}): void {
  input.value = value;
  if (!silently) input.dispatchEvent(new Event('input'));
}

async function openForm() {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  const backend = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(AccessSection);
  fixture.autoDetectChanges();
  backend.expectOne('/api/v1/account_security').flush(SECURITY);
  await fixture.whenStable();
  const element = fixture.nativeElement as HTMLElement;
  [...element.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Cambiar')!.click();
  await fixture.whenStable();
  const form = element.querySelector('form') as HTMLFormElement;
  const field = (name: string) => form.querySelector(`input[name=${name}]`) as HTMLInputElement;
  const submit = async () => {
    (form.querySelector('button[type=submit]') as HTMLButtonElement).click();
    await fixture.whenStable();
  };
  return { backend, element, fixture, field, submit };
}

describe('AccessSection password change', () => {
  it('sends the current and new password and confirms the change', async () => {
    const { backend, element, fixture, field, submit } = await openForm();
    fill(field('current'), 'OldPassw0rd!');
    fill(field('new'), 'NewPassw0rd!');
    fill(field('confirm'), 'NewPassw0rd!');
    await submit();

    const request = backend.expectOne('/api/v1/account_security/password');
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({
      user: { password_challenge: 'OldPassw0rd!', password: 'NewPassw0rd!', password_confirmation: 'NewPassw0rd!' },
    });
    request.flush({ updated: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    await fixture.whenStable();
    expect(element.textContent).toContain('Contraseña cambiada');
    backend.verify();
  });

  it('sends what a password manager filled in without input events', async () => {
    const { backend, field, submit } = await openForm();
    fill(field('current'), 'OldPassw0rd!', { silently: true });
    fill(field('new'), 'NewPassw0rd!', { silently: true });
    fill(field('confirm'), 'NewPassw0rd!', { silently: true });
    await submit();

    const request = backend.expectOne('/api/v1/account_security/password');
    expect(request.request.body.user).toEqual({ password_challenge: 'OldPassw0rd!', password: 'NewPassw0rd!', password_confirmation: 'NewPassw0rd!' });
    request.flush({ updated: true });
  });

  it('explains a short password instead of doing nothing', async () => {
    const { backend, element, field, submit } = await openForm();
    fill(field('current'), 'OldPassw0rd!');
    fill(field('new'), 'short');
    fill(field('confirm'), 'short');
    await submit();

    backend.expectNone('/api/v1/account_security/password');
    expect(element.textContent).toContain('al menos 8 caracteres');
  });
});

describe('passwordProblem', () => {
  it('asks for the current password only when the user has one', () => {
    expect(passwordProblem('', 'NewPassw0rd!', 'NewPassw0rd!', true)).toBe('Escribe tu contraseña actual.');
    expect(passwordProblem('', 'NewPassw0rd!', 'NewPassw0rd!', false)).toBeNull();
    expect(passwordProblem('old', 'NewPassw0rd!', 'Other', true)).toBe('Las contraseñas no coinciden.');
  });
});
