import { TestBed } from '@angular/core/testing';
import { Api } from '../../core/api';
import { Finance } from '../../core/finance';
import { SettingsApi } from '../../core/settings';
import { accountTabs, hasBalanceMenu } from '../account-detail';
import { SettingsAdminApi } from '../settings/admin-api';
import { AccountFormDialog } from './account-form';
import { AccountsApi, type AccountWithDetails } from './api';
import { holdingReturn, percent } from './holdings';
import { accountPayload, accountableType, centsToInput, draftFrom, emptyDraft, signedAmount, subtypeOptions } from './options';
import { activityLabel, securityId, type TradeDraft, tradePayload } from './trades';

function details(overrides: Partial<AccountWithDetails['details']> = {}): AccountWithDetails['details'] {
  return {
    notes: null,
    financial_treatment: 'included',
    archived: false,
    enable_transfer_matcher: true,
    transfer_matcher_enabled: false,
    draft: false,
    linked: false,
    provider_name: null,
    syncing: false,
    last_synced_at: null,
    supports_trades: false,
    managed_portfolio: false,
    can_delete_holdings: true,
    contract_managed: false,
    mortgage_loan: false,
    family_managed: false,
    custom_logo: false,
    tax_treatment: null,
    tax_treatment_label: null,
    accountable: {},
    ...overrides,
  };
}

function account(overrides: Partial<AccountWithDetails> = {}): AccountWithDetails {
  return {
    id: 'a1',
    name: 'Casa',
    balance: '250.000,00 €',
    balance_cents: 25_000_000,
    currency: 'EUR',
    classification: 'asset',
    account_type: 'property',
    subtype: 'apartment',
    status: 'active',
    institution_name: null,
    logo_url: null,
    capabilities: { read: true, annotate: true, write: true },
    details: details(),
    ...overrides,
  };
}

describe('account logo editing', () => {
  beforeEach(() => {
    // jsdom does not implement the native dialog method.
    if (!HTMLDialogElement.prototype.showModal) {
      Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { value: vi.fn(), configurable: true });
    }
  });

  afterEach(() => {
    if (vi.isMockFunction(HTMLDialogElement.prototype.showModal)) Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  });

  it('updates the form and shared account data when an image is uploaded or removed', async () => {
    const original = account({ logo_url: '/original.png' });
    const updated = account({ logo_url: '/custom.png', details: details({ custom_logo: true }) });
    const api = {
      details: vi.fn().mockResolvedValueOnce(original).mockResolvedValueOnce(updated).mockResolvedValueOnce(original),
      setLogo: vi.fn().mockResolvedValue(undefined),
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: Api, useValue: {} },
        { provide: AccountsApi, useValue: api },
        { provide: SettingsApi, useValue: { family: async () => ({ currency: 'EUR' }) } },
        { provide: SettingsAdminApi, useValue: { upload: async () => 'upload-token' } },
      ],
    });
    const finance = TestBed.inject(Finance);
    finance.accounts.set([original]);
    const fixture = TestBed.createComponent(AccountFormDialog);
    fixture.componentRef.setInput('accountId', original.id);
    fixture.detectChanges();

    const form: HTMLElement = fixture.nativeElement;
    const logo = () => form.querySelector('relay-account-logo img');
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(logo()?.getAttribute('src')).toBe(original.logo_url);
    });
    logo()!.dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect(logo()).toBeNull();

    const input = form.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, 'files', { value: [new File(['image'], 'custom.png', { type: 'image/png' })] });
    input.dispatchEvent(new Event('change'));
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(logo()?.getAttribute('src')).toBe(updated.logo_url);
    });

    expect(api.setLogo).toHaveBeenLastCalledWith(original.id, 'upload-token');
    expect(finance.accounts()?.[0].logo_url).toBe(updated.logo_url);

    form.querySelector<HTMLButtonElement>('.logo-row button')!.click();
    await vi.waitFor(() => expect(finance.accounts()?.[0].logo_url).toBe(original.logo_url));
    expect(api.setLogo).toHaveBeenLastCalledWith(original.id, null);
  });
});

describe('account form payloads', () => {
  it('maps web account types to the Rails classes', () => {
    expect(accountableType('credit_card')).toBe('CreditCard');
    expect(accountableType('other_liability')).toBe('OtherLiability');
    expect(accountableType('depository')).toBe('Depository');
  });

  it('keeps a historical subtype selectable when editing', () => {
    expect(subtypeOptions('Investment', 'brokerage').map((option) => option.value)).toEqual(['brokerage', 'roboadvisor', 'pension', 'other']);
    expect(subtypeOptions('Investment', 'isa', 'ISA').at(-1)).toEqual({ value: 'isa', label: 'ISA' });
  });

  it('keeps the sign of balances and converts minor units', () => {
    expect(signedAmount('-1.234,56')).toBe('-1234.56');
    expect(signedAmount('-0')).toBe('0');
    expect(signedAmount('205.000')).toBe('205000');
    expect(signedAmount('-1.250.000,5')).toBe('-1250000.5');
    expect(signedAmount('12.50')).toBe('12.50');
    expect(centsToInput(-12_345, 'EUR')).toBe('-123.45');
    expect(centsToInput(500, 'JPY')).toBe('500');
  });

  it('creates a credit card with its card fields and opening date', () => {
    const draft = { ...emptyDraft('CreditCard', 'EUR', '2026-11-30'), name: ' Visa ', balance: '1.200,50', availableCredit: '3000', apr: '15,9', minimumPayment: '' };
    expect(accountPayload(draft, { editing: false, balanceEditable: true })).toEqual({
      name: 'Visa',
      currency: 'EUR',
      financial_treatment: 'included',
      institution_name: '',
      institution_domain: '',
      notes: '',
      balance: '1200.50',
      accountable_type: 'CreditCard',
      opening_balance_date: '2026-11-30',
      accountable_attributes: { available_credit: '3000', apr: '15.9' },
    });
  });

  it('edits a property with its address id and leaves out a balance the bank owns', () => {
    const current = account({
      details: details({ accountable: { subtype: 'apartment', year_built: 1990, area_value: '120.0', area_unit: 'sqm' }, address: { id: 'addr', line1: 'Calle Mayor 1', locality: 'Madrid', region: null, country: 'ES', postal_code: '28001' } }),
    });
    const draft = draftFrom(current);
    expect(draft.balance).toBe('250000');
    expect(draft.yearBuilt).toBe('1990');
    const payload = accountPayload({ ...draft, archived: true }, { editing: true, balanceEditable: false });
    expect(payload['balance']).toBeUndefined();
    expect(payload['accountable_type']).toBeUndefined();
    expect(payload['archived']).toBe(true);
    expect(payload['subtype']).toBe('apartment');
    expect(payload['accountable_attributes']).toEqual({
      year_built: 1990,
      area_value: '120.0',
      area_unit: 'sqm',
      address_attributes: { id: 'addr', line1: 'Calle Mayor 1', locality: 'Madrid', region: '', postal_code: '28001', country: 'ES' },
    });
  });

  it('rejects a non-integer year', () => {
    const draft = { ...emptyDraft('Vehicle', 'EUR', ''), name: 'Coche', year: '20,5' };
    expect(() => accountPayload(draft, { editing: false, balanceEditable: true })).toThrowError(/Año/);
  });
});

describe('account page tabs', () => {
  it('follows classic: holdings first for positions, value for managed portfolios, loan pages for loans', () => {
    expect(accountTabs('investment', details({ supports_trades: true })).map((tab) => tab.value)).toEqual(['holdings', 'activity', 'trades', 'valuations']);
    expect(accountTabs('investment', details({ managed_portfolio: true, supports_trades: true })).map((tab) => tab.label)).toEqual(['Actividad', 'Valor']);
    expect(accountTabs('loan', details()).map((tab) => tab.value)).toEqual(['activity', 'loan']);
    expect(accountTabs('depository', null).map((tab) => tab.value)).toEqual(['activity']);
    expect(accountTabs('crypto', details()).map((tab) => tab.value)).toEqual(['holdings', 'activity', 'valuations']);
  });

  it('opens plain accounts on their activity, with balance updates in the menu instead of a Saldos tab', () => {
    for (const type of ['depository', 'credit_card', 'vehicle', 'property', 'other_asset']) {
      expect(accountTabs(type, details()).map((tab) => tab.value)).toEqual(['activity']);
      expect(hasBalanceMenu(type, details())).toBe(true);
    }
    expect(hasBalanceMenu('depository', null)).toBe(false);
    expect(hasBalanceMenu('loan', details())).toBe(false);
    expect(hasBalanceMenu('investment', details({ supports_trades: true }))).toBe(false);
    expect(hasBalanceMenu('investment', details({ managed_portfolio: true }))).toBe(false);
  });
});

describe('holdings and trades', () => {
  it('computes the unrealized return only with a known cost', () => {
    expect(holdingReturn({ amount: '1200', avg_cost: '100', qty: '10' })).toEqual({ value: 200, percent: 20 });
    expect(holdingReturn({ amount: '1200', avg_cost: null, qty: '10' })).toBeNull();
    expect(percent(12.345)).toBe('12,3 %');
  });

  it('builds trade arguments per type', () => {
    const base: TradeDraft = { row: null, type: 'buy', ticker: ' VWCE ', date: '2026-11-30', amount: '', qty: '2', price: '100,5', fee: '', transferAccountId: '', notes: '', excluded: false };
    expect(tradePayload(base, 'EUR')).toEqual({ type: 'buy', date: '2026-11-30', currency: 'EUR', ticker: 'VWCE', qty: '2', price: '100.5', fee: '0' });
    expect(tradePayload({ ...base, type: 'deposit', amount: '500', transferAccountId: 'acc' }, 'EUR')).toEqual({
      type: 'deposit', date: '2026-11-30', currency: 'EUR', amount: '500', transfer_account_id: 'acc',
    });
    const cash = { id: 't', entryable_id: 'e', date: '2026-11-01', name: 'Dividend', notes: null, amount: '-5', currency: 'EUR', excluded: false, linked: false, protection: null,
      details: { qty: '0', price: '0', fee: '0', investment_activity_label: 'Dividend', security_id: 's' } };
    expect(tradePayload({ ...base, row: cash, amount: '6' }, 'EUR')).toEqual({ date: '2026-11-30', notes: '', excluded: false, amount: '6' });
    expect(activityLabel(cash)).toBe('Dividendo');
    expect(securityId({ ticker: 'VWCE', exchange_operating_mic: 'XETR' })).toBe('VWCE|XETR');
  });
});
