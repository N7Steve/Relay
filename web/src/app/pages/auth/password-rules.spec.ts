import { PASSWORD_RULES, meetsPasswordRules, safeReturnPath } from './password-rules';

describe('password rules', () => {
  it('match the classic sign-up requirements', () => {
    expect(meetsPasswordRules('Password1!')).toBe(true);
    expect(meetsPasswordRules('password1!')).toBe(false);
    expect(meetsPasswordRules('PASSWORD1!')).toBe(false);
    expect(meetsPasswordRules('Password!!')).toBe(false);
    expect(meetsPasswordRules('Password12')).toBe(false);
    expect(meetsPasswordRules('Pa1!')).toBe(false);
  });

  it('say which requirement is missing', () => {
    const failing = PASSWORD_RULES.filter((rule) => !rule.test('abcdefgh')).map((rule) => rule.key);
    expect(failing).toEqual(['case', 'number', 'special']);
  });
});

describe('safeReturnPath', () => {
  it('keeps in-app paths and refuses external ones', () => {
    expect(safeReturnPath('/settings?section=members')).toBe('/settings?section=members');
    expect(safeReturnPath('//evil.example')).toBe('/');
    expect(safeReturnPath('/\\evil.example')).toBe('/');
    expect(safeReturnPath('https://evil.example')).toBe('/');
    expect(safeReturnPath(undefined, '/login')).toBe('/login');
  });
});
