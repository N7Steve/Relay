import type { Routes } from '@angular/router';
import { authGuard, guestGuard, sessionLoadedGuard } from './core/session';
import { NAV } from './layout/nav';
import { Shell } from './layout/shell';

const comingSoon: Routes = NAV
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
  // Browser flows outside the shell, on the same paths as classic Relay so the
  // emailed and shared links work on either port.
  { path: 'registration', redirectTo: 'registration/new', pathMatch: 'full' },
  {
    path: 'registration/new',
    canActivate: [guestGuard],
    title: 'Crear cuenta · Relay',
    loadComponent: () => import('./pages/auth/register').then((m) => m.RegisterPage),
  },
  { path: 'password_reset', redirectTo: 'password_reset/new', pathMatch: 'full' },
  {
    path: 'password_reset/new',
    canActivate: [guestGuard],
    title: 'Restablecer contraseña · Relay',
    loadComponent: () => import('./pages/auth/password-reset').then((m) => m.PasswordResetRequestPage),
  },
  {
    path: 'password_reset/edit',
    canActivate: [sessionLoadedGuard],
    title: 'Contraseña nueva · Relay',
    loadComponent: () => import('./pages/auth/password-reset').then((m) => m.PasswordResetPage),
  },
  {
    path: 'invitations/:token/accept',
    canActivate: [sessionLoadedGuard],
    title: 'Invitación · Relay',
    loadComponent: () => import('./pages/auth/invitation').then((m) => m.InvitationPage),
  },
  // Printable report, without the app shell (opened in its own tab from Informes).
  {
    path: 'reports/print',
    canActivate: [authGuard],
    title: 'Informe financiero · Relay',
    loadComponent: () => import('./pages/reports/report-print').then((m) => m.ReportPrintPage),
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
        path: 'household',
        title: 'Hogar · Relay',
        loadComponent: () => import('./pages/household').then((m) => m.HouseholdPage),
      },
      {
        path: 'household/setup/:id',
        title: 'Configurar hogar · Relay',
        loadComponent: () => import('./pages/household/household-setup').then((m) => m.HouseholdSetupPage),
      },
      {
        path: 'family',
        title: 'Familia · Relay',
        loadComponent: () => import('./pages/family/family').then((m) => m.FamilyPage),
      },
      {
        path: 'investments',
        title: 'Inversiones · Relay',
        loadComponent: () => import('./pages/investments').then((m) => m.InvestmentsPage),
      },
      {
        path: 'loans',
        title: 'Préstamos · Relay',
        loadComponent: () => import('./pages/loans').then((m) => m.LoansPage),
      },
      {
        path: 'loans/:id',
        title: 'Préstamo · Relay',
        loadComponent: () => import('./pages/loans/loan-detail').then((m) => m.LoanDetailPage),
      },
      {
        path: 'knowledge',
        title: 'Conocimiento · Relay',
        loadComponent: () => import('./pages/knowledge').then((m) => m.KnowledgePage),
      },
      {
        path: 'bank-evidence/:id',
        title: 'Evidencia bancaria · Relay',
        loadComponent: () => import('./pages/bank-evidence').then((m) => m.BankEvidencePage),
      },
      { path: 'bank-evidence', redirectTo: '/settings?section=bank_evidence', pathMatch: 'full' },
      // Rules and imports live inside settings, like in classic Relay.
      { path: 'rules', redirectTo: '/settings?section=rules', pathMatch: 'full' },
      { path: 'imports', redirectTo: '/settings?section=imports', pathMatch: 'full' },
      {
        path: 'settings',
        title: 'Ajustes · Relay',
        loadComponent: () => import('./pages/settings').then((m) => m.SettingsPage),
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
