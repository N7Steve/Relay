import { Component } from '@angular/core';
import { TransactionList } from '../shared/transaction-list';

@Component({
  selector: 'relay-transactions',
  imports: [TransactionList],
  template: `
    <relay-transaction-list [syncUrl]="true" />
  `,
})
export class TransactionsPage {}
