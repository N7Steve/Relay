import { describe, expect, it } from 'vitest';
import { androidApkUrl, androidReleaseLabel, sha256Hex } from './admin-api';
import { allCurrencies } from './family';

const text = (value: string) => new TextEncoder().encode(value);

describe('settings admin helpers', () => {
  it('computes SHA-256 like the server expects', () => {
    expect(sha256Hex(text(''))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex(text('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    // Two blocks of padding.
    expect(sha256Hex(text('a'.repeat(64)))).toBe('ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb');
  });

  it('lists currencies with names', () => {
    const currencies = allCurrencies();
    expect(currencies.some((currency) => currency.code === 'EUR')).toBe(true);
    expect(currencies.find((currency) => currency.code === 'EUR')?.name).toBeTruthy();
  });

  it('links the bundled Android APK through the API with its version and size', () => {
    expect(androidApkUrl({ version_code: 42 })).toBe('/api/v1/android/updates/42/apk');
    expect(androidReleaseLabel({ version_name: '1.4.0', size: 19_084_288 })).toBe('Versión 1.4.0 · 18,2 MB');
  });
});
