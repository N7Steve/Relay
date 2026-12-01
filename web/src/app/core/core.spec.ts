import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { classicUrl } from './classic';
import { type Account, groupAccounts } from './finance';
import { LayoutPrefs } from './prefs';
import { Session, csrfInterceptor } from './session';
import { THEME_CHOICES, THEME_LABELS, applyTheme, nextTheme, normalizeTheme, themeMode } from './theme';

function account(name: string, type: string, classification: 'asset' | 'liability'): Account {
  return {
    id: name,
    name,
    balance: '0 €',
    balance_cents: 0,
    currency: 'EUR',
    classification,
    account_type: type,
    subtype: null,
    status: 'active',
    institution_name: null,
    logo_url: null,
    capabilities: { read: true, annotate: true, write: true },
  };
}

describe('groupAccounts', () => {
  it('orders groups like classic Relay: cash, investments, then debts', () => {
    const groups = groupAccounts([
      account('Hipoteca', 'loan', 'liability'),
      account('Broker', 'investment', 'asset'),
      account('Nómina', 'depository', 'asset'),
      account('Ahorro', 'depository', 'asset'),
    ]);

    expect(groups.map((g) => g.type)).toEqual(['depository', 'investment', 'loan']);
    expect(groups[0].label).toBe('Efectivo');
    expect(groups[0].accounts.map((a) => a.name)).toEqual(['Nómina', 'Ahorro']);
    expect(groups[2].classification).toBe('liability');
  });
});

describe('classicUrl', () => {
  it('points to the classic port on the same host', () => {
    expect(classicUrl('/accounts', { protocol: 'http:', hostname: '192.168.1.200', port: '3002' })).toBe(
      'http://192.168.1.200:3003/accounts',
    );
  });

  it('uses the local Docker app while running ng serve', () => {
    expect(classicUrl('/', { protocol: 'http:', hostname: 'localhost', port: '4200' })).toBe(
      'http://localhost:3003/',
    );
  });
});

describe('applyTheme', () => {
  it('maps the Relay palette onto the dark theme like the classic controller', () => {
    const root = document.createElement('html');
    applyTheme(root, 'relay');
    expect(root.dataset['theme']).toBe('dark');
    expect(root.dataset['palette']).toBe('relay');

    applyTheme(root, 'light');
    expect(root.dataset['theme']).toBe('light');
    expect(root.dataset['palette']).toBeUndefined();
  });

  it('layers the web palettes on their base mode', () => {
    const root = document.createElement('html');
    const modes = [
      ['ilos', 'dark'],
      ['grafito', 'dark'],
      ['aurora', 'dark'],
      ['ocaso', 'dark'],
      ['malva', 'dark'],
      ['medianoche', 'dark'],
      ['abisal', 'dark'],
      ['boreal', 'dark'],
      ['nebulosa', 'dark'],
    ] as const;
    for (const [choice, mode] of modes) {
      applyTheme(root, choice);
      expect([choice, root.dataset['theme'], root.dataset['palette']]).toEqual([choice, mode, choice]);
    }

    applyTheme(root, 'dark');
    expect(root.dataset['theme']).toBe('dark');
    expect(root.dataset['palette']).toBeUndefined();
  });

  it('maps every choice to a base mode and label', () => {
    expect(themeMode('aurora')).toBe('dark');
    expect(themeMode('malva')).toBe('dark');
    expect(themeMode('light')).toBe('light');
    for (const choice of ['medianoche', 'abisal', 'boreal', 'nebulosa'] as const) expect(themeMode(choice)).toBe('dark');
    for (const choice of THEME_CHOICES) expect(THEME_LABELS[choice]).toBeTruthy();
  });

  it('maps retired and missing themes to a current choice', () => {
    expect(normalizeTheme('papel', true)).toBe('ocaso');
    expect(normalizeTheme('niebla', true)).toBe('aurora');
    expect(normalizeTheme('laguna', false)).toBe('aurora');
    expect(normalizeTheme('duna', false)).toBe('ocaso');
    expect(normalizeTheme('system', true)).toBe('dark');
    expect(normalizeTheme('system', false)).toBe('light');
    expect(normalizeTheme(null, false)).toBe('light');
    expect(normalizeTheme('neon', true)).toBe('dark');
    expect(normalizeTheme('malva', false)).toBe('malva');
    expect(normalizeTheme('nebulosa', false)).toBe('nebulosa');
    expect(THEME_CHOICES).not.toContain('system' as never);
  });

  it('cycles through every theme and wraps around', () => {
    const seen = new Set<string>();
    let choice = THEME_CHOICES[0];
    for (let step = 0; step < THEME_CHOICES.length; step++) {
      seen.add(choice);
      choice = nextTheme(choice);
    }
    expect(seen.size).toBe(THEME_CHOICES.length);
    expect(choice).toBe(THEME_CHOICES[0]);
    expect(nextTheme('relay')).toBe('ilos');
    expect(nextTheme('malva')).toBe('medianoche');
    expect(nextTheme('nebulosa')).toBe('light');
  });
});

describe('csrfInterceptor', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  let session: Session;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([csrfInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
    session = TestBed.inject(Session);
  });

  afterEach(() => backend.verify());

  it('sends the session CSRF token on API writes only', async () => {
    const load = session.refresh();
    backend.expectOne('/api/v1/web_session').flush({ authenticated: false, csrf_token: 'token-1' });
    await load;

    const write = firstValueFrom(http.post('/api/v1/tags', {}));
    const post = backend.expectOne('/api/v1/tags');
    expect(post.request.headers.get('X-CSRF-Token')).toBe('token-1');
    post.flush({});
    await write;

    const read = firstValueFrom(http.get('/api/v1/accounts'));
    const get = backend.expectOne('/api/v1/accounts');
    expect(get.request.headers.has('X-CSRF-Token')).toBe(false);
    get.flush({});
    await read;
  });
});

describe('LayoutPrefs', () => {
  afterEach(() => localStorage.removeItem('relay-web.rail-compact'));

  it('shares the icon-only rail choice and keeps it in this browser', () => {
    localStorage.removeItem('relay-web.rail-compact');
    TestBed.resetTestingModule();
    const prefs = TestBed.inject(LayoutPrefs);
    expect(prefs.compactRail()).toBe(false);

    prefs.compactRail.set(true);
    expect(TestBed.inject(LayoutPrefs).compactRail()).toBe(true);
    expect(localStorage.getItem('relay-web.rail-compact')).toBe('true');
  });
});
