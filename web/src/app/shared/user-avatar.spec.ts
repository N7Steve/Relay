import { TestBed } from '@angular/core/testing';
import type { Transaction } from '../core/transactions';
import { TransactionAvatar } from './pills';
import { UserAvatar, userAvatarUrl } from './user-avatar';

function render(src: string | null) {
  const fixture = TestBed.createComponent(UserAvatar);
  fixture.componentRef.setInput('src', src);
  fixture.componentRef.setInput('initials', 'ED');
  fixture.detectChanges();
  return fixture;
}

describe('UserAvatar', () => {
  it('shows the initials when there is no picture', () => {
    const fixture = render(null);
    expect(fixture.nativeElement.querySelector('img')).toBeNull();
    expect(fixture.nativeElement.textContent.trim()).toBe('ED');
  });

  it('shows the picture and falls back to the initials if it fails to load', () => {
    const fixture = render('/api/v1/users/1/avatar?v=1');
    const img = fixture.nativeElement.querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('/api/v1/users/1/avatar?v=1');

    img.dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('img')).toBeNull();
    expect(fixture.nativeElement.textContent.trim()).toBe('ED');

    // A new upload (new version) is tried again.
    fixture.componentRef.setInput('src', '/api/v1/users/1/avatar?v=2');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('img')).not.toBeNull();
  });
});

describe('TransactionAvatar', () => {
  function row(owner: Transaction['counterparty_owner']): Transaction {
    return {
      id: 't1',
      date: '2026-12-01',
      amount: '',
      amount_cents: 5000,
      signed_amount_cents: 5000,
      currency: 'EUR',
      name: 'Aportación · Daniel',
      notes: null,
      classification: 'income',
      kind: 'funds_movement',
      excluded: false,
      shared_expense: false,
      editable_fields: [],
      account: { id: 'a', name: 'Hipoteca', account_type: 'depository' },
      category: null,
      merchant: null,
      tags: [],
      transfer: { id: 'x', amount: '', currency: 'EUR' },
      counterparty_owner: owner,
    };
  }

  function renderRow(owner: Transaction['counterparty_owner']) {
    const fixture = TestBed.createComponent(TransactionAvatar);
    fixture.componentRef.setInput('transaction', row(owner));
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it("shows the member's photo, versioned by avatar_key", () => {
    const element = renderRow({ id: 'u1', name: 'Daniel Pérez', initials: 'DP', avatar_key: 'abc==' });
    expect(element.querySelector('img')?.getAttribute('src')).toBe('/api/v1/users/u1/avatar?v=abc%3D%3D');
  });

  it("shows the member's initials without a photo, and the transfer icon without a member", () => {
    const element = renderRow({ id: 'u1', name: 'Daniel Pérez', initials: 'DP', avatar_key: null });
    expect(element.querySelector('img')).toBeNull();
    expect(element.textContent?.trim()).toBe('DP');

    expect(renderRow(null).querySelector('relay-icon')).not.toBeNull();
  });

  it('builds no URL without an avatar key', () => {
    expect(userAvatarUrl('u1', null)).toBeNull();
    expect(userAvatarUrl('u1', undefined)).toBeNull();
  });
});
