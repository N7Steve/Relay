import { Injectable, computed, inject, signal } from '@angular/core';
import { type PendingChange, SettingsApi } from '../../../core/settings';

/**
 * The user's MCP proposals, shared by the settings menu (its badge) and the
 * pending-changes section, so a review updates both at once.
 */
@Injectable({ providedIn: 'root' })
export class PendingChangesStore {
  private readonly api = inject(SettingsApi);
  /** Null until the first load settles. */
  readonly proposals = signal<PendingChange[] | null>(null);
  /** Proposals waiting for approval: the menu badge. */
  readonly pendingCount = computed(() => (this.proposals() ?? []).filter((proposal) => proposal.status === 'pending').length);

  async refresh(): Promise<PendingChange[]> {
    const proposals = await this.api.pendingChanges();
    this.proposals.set(proposals);
    return proposals;
  }
}
