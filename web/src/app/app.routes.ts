import type { Routes } from '@angular/router';
import { authGuard, guestGuard } from './core/session';
import { NAV, SETTINGS_ITEM } from './layout/nav';
import { Shell } from './layout/shell';

const comingSoon: Routes = [...NAV, SETTINGS_ITEM]
  .filter((item) => !item.ready)
  .map((item) => ({
    path: item.path.slice(1),
    title: `${item.label} · Relay`,
    data: { section: item.path },
    loadComponent: () => import('./pages/coming-soon').then((m) => m.ComingSoonPage),
  }));

export const routes: Routes = [
  {
    path: 'login',
    canActivate: [guestGuard],
    title: 'Entrar · Relay',
    loadComponent: () => import('./pages/login').then((m) => m.LoginPage),
  },
  {
    path: '',
    component: Shell,
    canActivate: [authGuard],
    children: [
      {
        path: '',
        title: 'Inicio · Relay',
        loadComponent: () => import('./pages/home').then((m) => m.HomePage),
      },
      {
        path: 'accounts',
        title: 'Cuentas · Relay',
        loadComponent: () => import('./pages/accounts').then((m) => m.AccountsPage),
      },
      {
        path: 'accounts/:id',
        title: 'Cuenta · Relay',
        loadComponent: () => import('./pages/account-detail').then((m) => m.AccountDetailPage),
      },
      {
        path: 'transactions',
        title: 'Transacciones · Relay',
        loadComponent: () => import('./pages/transactions').then((m) => m.TransactionsPage),
      },
      {
        path: 'agenda',
        title: 'Agenda · Relay',
        loadComponent: () => import('./pages/agenda').then((m) => m.AgendaPage),
      },
      {
        path: 'reports',
        title: 'Informes · Relay',
        loadComponent: () => import('./pages/reports').then((m) => m.ReportsPage),
      },
      {
        path: 'budgets',
        title: 'Presupuestos · Relay',
        loadComponent: () => import('./pages/budgets').then((m) => m.BudgetsPage),
      },
      {
        path: 'goals',
        title: 'Objetivos · Relay',
        loadComponent: () => import('./pages/goals').then((m) => m.GoalsPage),
      },
      ...comingSoon,
      {
        path: '**',
        title: 'No encontrado · Relay',
        loadComponent: () => import('./pages/not-found').then((m) => m.NotFoundPage),
      },
    ],
  },
];
