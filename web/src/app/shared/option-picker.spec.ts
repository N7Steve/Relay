import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Transactions } from '../core/transactions';
import { OptionPicker, type PickerOption } from './category-picker';

describe('OptionPicker create action', () => {
  const options: PickerOption[] = [
    { id: '', name: 'Sin comercio', color: '#737373' },
    { id: 'm1', name: 'Mercadona', color: '#737373' },
  ];

  function render(createLabel: string | null) {
    const fixture = TestBed.createComponent(OptionPicker);
    fixture.componentRef.setInput('anchor', document.createElement('button'));
    fixture.componentRef.setInput('options', options);
    fixture.componentRef.setInput('createLabel', createLabel);
    fixture.detectChanges();
    const created: string[] = [];
    fixture.componentInstance.create.subscribe((name) => created.push(name));
    const input = fixture.nativeElement.querySelector('input') as HTMLInputElement;
    const type = async (text: string) => {
      input.value = text;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    };
    const labels = () =>
      [...fixture.nativeElement.querySelectorAll('.picker-option .truncate')].map((el: Element) => el.textContent?.trim());
    return { fixture, input, type, labels, created };
  }

  it('offers to add the typed name when nothing matches it exactly', async () => {
    const { input, type, labels, created } = render('Añadir comercio');
    await type('  Panadería Paco ');
    expect(labels()).toEqual(['Añadir comercio «Panadería Paco»']);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(created).toEqual(['Panadería Paco']);
  });

  it('hides the action when a merchant already has that name', async () => {
    const { type, labels } = render('Añadir comercio');
    await type('mercadóna');
    expect(labels()).toEqual(['Mercadona']);
  });

  it('never offers it without a create label', async () => {
    const { type, fixture } = render(null);
    await type('Nuevo');
    expect(fixture.nativeElement.textContent).toContain('Sin resultados.');
  });
});

describe('Transactions.createMerchant', () => {
  it('creates a household merchant and adds it to the references', async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const tx = TestBed.inject(Transactions);
    const http = TestBed.inject(HttpTestingController);

    const pending = tx.createMerchant('Panadería Paco');
    const request = http.expectOne('/api/v1/merchants');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ merchant: { name: 'Panadería Paco' } });
    request.flush({ id: 'm9', name: 'Panadería Paco', type: 'FamilyMerchant', logo_url: null });

    expect(await pending).toEqual({ id: 'm9', name: 'Panadería Paco', logo_url: null });
    expect(tx.merchants()).toEqual([{ id: 'm9', name: 'Panadería Paco', logo_url: null }]);
    http.verify();
  });
});
