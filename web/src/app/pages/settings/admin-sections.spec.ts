import { SETTINGS_GROUPS, canSee, settingsSection, visibleGroups } from '../settings';
import { cleanCode, svgDataUrl } from './access';
import { absolutizeAssets } from './help';
import { decimalMoney, formatBytes } from './statements';

describe('settings visibility', () => {
  const ids = (role: string | null) => visibleGroups(role).flatMap((group) => group.items.map((item) => item.id));

  it('shows server sections like classic settings_helper.rb', () => {
    expect(ids('member')).not.toContain('statements');
    expect(ids('member')).not.toContain('hosting');
    expect(ids('member')).toContain('guides');
    expect(ids('admin')).toContain('statements');
    expect(ids('admin')).toContain('hosting');
    expect(ids('admin')).not.toContain('users');
    expect(ids('super_admin')).toEqual(expect.arrayContaining(['users', 'health', 'jobs', 'debug']));
  });

  it('drops groups left empty', () => {
    expect(visibleGroups('guest').map((group) => group.label)).not.toContain('Servidor');
  });

  it('knows every section id', () => {
    for (const item of SETTINGS_GROUPS.flatMap((group) => group.items)) expect(settingsSection(item.id)).toBe(item.id);
    expect(canSee({ id: 'debug', label: '', icon: '', tone: 'gray', access: 'super_admin' }, 'admin')).toBe(false);
  });
});

describe('two-step verification helpers', () => {
  it('turns the server SVG into an image source', () => {
    const url = svgDataUrl('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    expect(url.startsWith('data:image/svg+xml;base64,')).toBe(true);
    expect(atob(url.split(',')[1])).toContain('<svg');
  });

  it('removes the spaces authenticator apps show', () => {
    expect(cleanCode(' 123 456 ')).toBe('123456');
  });
});

describe('help pages', () => {
  it('points guide images at the server assets', () => {
    const html = '<img alt="x" src="/assets/guide-a.png"><a href="/assets/keep">';
    expect(absolutizeAssets(html, (path) => `http://host:3002${path}`)).toBe('<img alt="x" src="http://host:3002/assets/guide-a.png"><a href="/assets/keep">');
  });
});

describe('statements vault', () => {
  it('formats sizes and decimal balances', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1,5 KB');
    expect(decimalMoney(null, 'EUR')).toBe('—');
    expect(decimalMoney('1234.5', 'EUR')).toContain('1234,50');
  });
});
