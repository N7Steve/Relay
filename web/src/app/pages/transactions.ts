import { Component } from '@angular/core';
import { TransactionList } from '../shared/transaction-list';

@Component({
  selector: 'relay-transactions',
  imports: [TransactionList],
  template: `
    <header class="page-header">
      <div>
        <p class="eyebrow">Todas tus cuentas</p>
        <h1>Transacciones</h1>
      </div>
    </header>
    <relay-transaction-list />
  `,
})
export class TransactionsPage {}
