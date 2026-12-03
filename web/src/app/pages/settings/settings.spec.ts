import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { LOCALE_OPTIONS, SettingsApi, timezoneOptions, withCurrent } from '../../core/settings';
import { settingsSection } from '../settings';
import { Feedback, formatDay } from './shared';
import { skeletonBlocks } from './ui';

describe('settingsSection', () => {
  it('accepts known sections and falls back to the profile', () => {
    expect(settingsSection('tags')).toBe('tags');
    expect(settingsSection('nope')).toBe('profile');
    expect(settingsSection(null)).toBe('profile');
  });
});

describe('formatDay', () => {
  it('reads a date-only value on the local calendar and still accepts timestamps', () => {
    const format = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });
    expect(formatDay('2026-03-01')).toBe(format.format(new Date(2026, 2, 1)));
    expect(formatDay('2026-03-01T12:00:00Z')).toBe(format.format(new Date('2026-03-01T12:00:00Z')));
    expect(formatDay(null)).toBe('—');
  });
});

describe('skeletonBlocks', () => {
  it('reads kinds, counts and headless cards, defaulting unknown kinds to cards', () => {
    expect(skeletonBlocks(' tiles:4  label card-:2 block:180 nope ')).toEqual([
      { kind: 'tiles', n: 4, head: true },
      { kind: 'label', n: 1, head: true },
      { kind: 'card', n: 2, head: false },
      { kind: 'block', n: 180, head: true },
      { kind: 'card', n: 1, head: true },
    ]);
  });
});

describe('Feedback.load', () => {
  it('marks the section ready once the first load settles, even when it fails', async () => {
    const feedback = new Feedback();
    expect(feedback.ready()).toBe(false);
    expect(
      await feedback.load(async () => {
        throw new Error('boom');
      }),
    ).toBe(false);
    expect(feedback.ready()).toBe(true);
    expect(feedback.error()).toBeTruthy();
  });
});

describe('settings options', () => {
  it('keeps a stored value that is not in the list', () => {
    expect(withCurrent(LOCALE_OPTIONS, 'xx')[0]).toEqual({ value: 'xx', label: 'xx' });
    expect(withCurrent(LOCALE_OPTIONS, 'es')).toBe(LOCALE_OPTIONS);
  });

  it('always offers the family time zone', () => {
    expect(timezoneOptions('Mars/Olympus')[0]).toBe('Mars/Olympus');
  });
});

describe('SettingsApi.changeRole', () => {
  it('previews the change and applies it with the preview token', async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const api = TestBed.inject(SettingsApi);
    const backend = TestBed.inject(HttpTestingController);

    const change = api.changeRole('user-1', 'admin');
    const preview = backend.expectOne('/api/v1/actions/preview_access_change');
    expect(preview.request.body.arguments).toEqual({ operation: 'update_member_role', user_id: 'user-1', role: 'admin' });
    preview.flush({ preview_token: 'token-1' });
    await Promise.resolve();
    await Promise.resolve();

    const apply = backend.expectOne('/api/v1/actions/update_member_role');
    expect(apply.request.body.arguments).toMatchObject({ user_id: 'user-1', role: 'admin', preview_token: 'token-1' });
    apply.flush({});
    await change;
    backend.verify();
  });
});
