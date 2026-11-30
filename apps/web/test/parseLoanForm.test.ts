import { describe, expect, it } from 'vitest';
import { describeTerm, parseLoanForm } from '../src/features/quote/parseLoanForm.ts';

const form = (
  overrides: Partial<Record<'loanAmount' | 'loanTermInMonths' | 'riskBand', string>> = {},
) => ({
  loanAmount: '500000',
  loanTermInMonths: '360',
  riskBand: 'LOW',
  ...overrides,
});

describe('parseLoanForm', () => {
  it.each(['500000', '500,000', '$500,000', ' 500 000 ', '500000.00'])(
    'accepts the amount %j',
    (loanAmount) => {
      expect(parseLoanForm(form({ loanAmount }))).toEqual({
        ok: true,
        data: { loanAmount: 500_000, loanTermInMonths: 360, riskBand: 'LOW' },
      });
    },
  );

  it.each([
    ['', 'Enter the loan amount'],
    ['   ', 'Enter the loan amount'],
    ['abc', 'Enter the loan amount as a number, for example 450000'],
    ['-5000', 'Enter the loan amount as a number, for example 450000'],
    ['1e6', 'Enter the loan amount as a number, for example 450000'],
    ['0x1F4', 'Enter the loan amount as a number, for example 450000'],
    ['12.34.56', 'Enter the loan amount as a number, for example 450000'],
    ['999', 'Loan amount must be at least $1,000'],
    ['10000001', 'Loan amount must be no more than $10,000,000'],
    ['1000.555', 'Loan amount can have at most 2 decimal places'],
  ])('rejects the amount %j with %j', (loanAmount, message) => {
    expect(parseLoanForm(form({ loanAmount }))).toEqual({
      ok: false,
      fieldErrors: { loanAmount: [message] },
    });
  });

  it.each([
    ['', 'Enter the loan term in months'],
    ['12.5', 'Loan term must be a whole number of months'],
    ['ten', 'Enter the loan term in months as a number, for example 360'],
    ['-12', 'Enter the loan term in months as a number, for example 360'],
    ['0', 'Loan term must be at least 1 month'],
    ['361', 'Loan term must be no more than 360 months (30 years)'],
  ])('rejects the term %j with %j', (loanTermInMonths, message) => {
    expect(parseLoanForm(form({ loanTermInMonths }))).toEqual({
      ok: false,
      fieldErrors: { loanTermInMonths: [message] },
    });
  });

  it('requires a risk band', () => {
    const result = parseLoanForm(form({ riskBand: '' }));
    expect(result.ok).toBe(false);
    expect(!result.ok && result.fieldErrors.riskBand).toEqual([
      'Select a risk band: LOW, MEDIUM or HIGH',
    ]);
  });

  it('reports every field problem at once', () => {
    const result = parseLoanForm({ loanAmount: '', loanTermInMonths: '', riskBand: '' });
    expect(!result.ok && Object.keys(result.fieldErrors).sort()).toEqual([
      'loanAmount',
      'loanTermInMonths',
      'riskBand',
    ]);
  });
});

describe('describeTerm', () => {
  it.each([
    ['360', '30 years'],
    ['18', '1 year 6 months'],
    ['1', '1 month'],
    ['12', '1 year'],
    ['0', undefined],
    ['abc', undefined],
  ])('%j -> %j', (input, expected) => {
    expect(describeTerm(input)).toBe(expected);
  });
});
