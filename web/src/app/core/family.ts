import { Injectable, inject } from '@angular/core';
import { Api } from './api';
import type { Account } from './finance';

export type FamilyRole = 'guest' | 'member' | 'admin' | 'super_admin';

export interface FamilyMember {
  id: string;
  name: string;
  role: FamilyRole;
  accounts: Account[];
}

/** The classic Family section: other members and the accounts a family manager manages. */
export interface FamilyAccounts {
  show_family_accounts: boolean;
  members: FamilyMember[];
  unowned_accounts: Account[];
}

export const FAMILY_ROLE_LABELS: Record<FamilyRole, string> = {
  admin: 'Administrador',
  guest: 'Invitado',
  member: 'Miembro',
  super_admin: 'Superadministrador',
};

/** Members, in the classic order (alphabetical), plus "Sin propietario" when there are unowned accounts. */
export function familyGroups(data: FamilyAccounts): { key: string; name: string; role: FamilyRole | null; accounts: Account[] }[] {
  const members = [...data.members]
    .sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }))
    .map((member) => ({ key: member.id, name: member.name, role: member.role, accounts: member.accounts }));
  return data.unowned_accounts.length
    ? [...members, { key: 'unowned', name: 'Sin propietario', role: null, accounts: data.unowned_accounts }]
    : members;
}

@Injectable({ providedIn: 'root' })
export class Family {
  private readonly api = inject(Api);

  load(): Promise<FamilyAccounts> {
    return this.api.get<FamilyAccounts>('/family_accounts');
  }

  setSidebarVisible(visible: boolean): Promise<FamilyAccounts> {
    return this.api.patch<FamilyAccounts>('/family_accounts', { show_family_accounts: visible });
  }
}
