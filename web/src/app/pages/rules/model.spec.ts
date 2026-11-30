import { describe, expect, it } from 'vitest';
import { ruleSearchText } from '../rules';
import { type Rule, type RuleOptions, draftFromRule, draftPayload, draftProblem } from './model';

const options: RuleOptions = {
  conditions: [
    { type: 'text', key: 'transaction_name', label: 'Name', operators: [['Contains', 'like'], ['Is empty', 'is_null']], options: null },
    { type: 'number', key: 'transaction_amount', label: 'Amount', operators: [['Greater than', '>']], options: null },
  ],
  actions: [
    { type: 'select', key: 'set_transaction_category', label: 'Category', options: [['Food', 'cat-1']] },
    { type: 'multi_select', key: 'set_transaction_tags', label: 'Tags', options: [['Trip', 'tag-1'], ['Work', 'tag-2']] },
    { type: 'function', key: 'exclude_transaction', label: 'Exclude', options: null },
  ],
};

const rule: Rule = {
  id: 'rule-1',
  name: 'Comida',
  resource_type: 'transaction',
  active: true,
  effective_date: '2026-01-01',
  conditions: [
    { condition_type: 'transaction_name', operator: 'like', value: 'Mercadona', sub_conditions: [] },
    {
      condition_type: 'compound',
      operator: 'or',
      value: null,
      sub_conditions: [
        { condition_type: 'transaction_amount', operator: '>', value: '10', sub_conditions: [] },
        { condition_type: 'transaction_name', operator: 'is_null', value: null, sub_conditions: [] },
      ],
    },
  ],
  actions: [
    { action_type: 'set_transaction_tags', value: 'tag-1,tag-2' },
    { action_type: 'exclude_transaction', value: null },
  ],
};

describe('rule drafts', () => {
  it('round-trips a rule with a compound group into create/update arguments', () => {
    const payload = draftPayload(draftFromRule(rule, options), rule);
    expect(payload).toEqual({
      name: 'Comida',
      active: true,
      effective_date: '2026-01-01',
      conditions: [
        { condition_type: 'transaction_name', operator: 'like', value: 'Mercadona' },
        {
          condition_type: 'compound',
          operator: 'or',
          sub_conditions_attributes: [
            { condition_type: 'transaction_amount', operator: '>', value: '10' },
            { condition_type: 'transaction_name', operator: 'is_null' },
          ],
        },
      ],
      actions: [{ action_type: 'set_transaction_tags', value: 'tag-1,tag-2' }, { action_type: 'exclude_transaction' }],
    });
  });

  it('clears the date only when the rule had one', () => {
    const draft = draftFromRule(rule, options);
    draft.effective_date = '';
    expect(draftPayload(draft, rule)['effective_date']).toBeNull();
    expect('effective_date' in draftPayload(draft, { effective_date: null })).toBe(false);
  });

  it('starts new rules with one condition and one action, and asks for missing values', () => {
    const draft = draftFromRule(null, options);
    expect(draft.conditions).toHaveLength(1);
    expect(draft.actions[0]).toMatchObject({ action_type: 'set_transaction_category', value: 'cat-1' });
    expect(draftProblem(draft, options)).toBe('Completa el valor de «Descripción».');
    draft.conditions[0].value = 'Mercadona';
    expect(draftProblem(draft, options)).toBeNull();
    draft.actions = [];
    expect(draftProblem(draft, options)).toBe('Añade al menos una acción.');
  });

  it('finds rules by name or by what they do', () => {
    expect(ruleSearchText(rule)).toContain('mercadona');
    expect(ruleSearchText(rule)).toContain('excluir');
    expect(ruleSearchText(rule)).toContain('comida');
  });
});
