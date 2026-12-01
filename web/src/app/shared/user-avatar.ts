import { Component, computed, input, signal } from '@angular/core';

/** A member's profile picture (GET /api/v1/users/:id/avatar), versioned by avatar_key; null without one. */
export function userAvatarUrl(userId: string, avatarKey: string | null | undefined): string | null {
  return avatarKey ? `/api/v1/users/${encodeURIComponent(userId)}/avatar?v=${encodeURIComponent(avatarKey)}` : null;
}

/**
 * The user's profile picture, or their initials when there is none or it fails
 * to load. Sits inside a sized, rounded box such as .avatar.
 */
@Component({
  selector: 'relay-user-avatar',
  styles: `
    :host { display: contents; }
    img { display: block; width: 100%; height: 100%; border-radius: 999px; object-fit: cover; }
  `,
  template: `
    @if (shown(); as url) {
      <img [src]="url" alt="" (error)="broken.set(url)" />
    } @else {
      {{ initials() }}
    }
  `,
})
export class UserAvatar {
  readonly src = input<string | null | undefined>(null);
  readonly initials = input<string | null | undefined>('');
  protected readonly broken = signal<string | null>(null);
  protected readonly shown = computed(() => {
    const url = this.src();
    return url && url !== this.broken() ? url : null;
  });
}
