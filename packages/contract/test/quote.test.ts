import { describe, expect, it } from 'vitest';
import {
  hasAtMostTwoDecimals,
  LOAN_LIMITS,
  quoteRequestSchema,
  quoteResponseSchema,
  toFieldErrors,
} from '../src/index.ts';

const valid = { loanAmount: 500_000, loanTermInMonths: 360, riskBand: 'LOW' } as const;

function fieldErrorsFor(input: unknown) {
  const result = quoteRequestSchema.safeParse(input);
  if (result.success) throw new Error('expected validation to fail');
  return toFieldErrors(result.error);
}

describe('quoteRequestSchema', () => {
  it('accepts a valid request', () => {
    expect(quoteRequestSchema.parse(valid)).toEqual(valid);
  });

  it('accepts the exact boundary values', () => {
    expect(
      quoteRequestSchema.safeParse({
        loanAmount: LOAN_LIMITS.minLoanAmount,
        loanTermInMonths: LOAN_LIMITS.minTermMonths,
        riskBand: 'HIGH',
      }).success,
    ).toBe(true);
    expect(
      quoteRequestSchema.safeParse({
        loanAmount: LOAN_LIMITS.maxLoanAmount,
        loanTermInMonths: LOAN_LIMITS.maxTermMonths,
        riskBand: 'MEDIUM',
      }).success,
    ).toBe(true);
  });

  it.each([
    ['zero', 0],
    ['negative', -50_000],
    ['below minimum', 999.99],
    ['above maximum', 10_000_000.01],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['three decimal places', 1000.005],
    ['a numeric string', '500000'],
    ['null', null],
  ])('rejects a loan amount that is %s', (_label, loanAmount) => {
    expect(fieldErrorsFor({ ...valid, loanAmount }).loanAmount).toHaveLength(1);
  });

  it.each([
    ['zero', 0],
    ['fractional', 12.5],
    ['above 30 years', 361],
    ['negative', -12],
    ['a string', '12'],
  ])('rejects a loan term that is %s', (_label, loanTermInMonths) => {
    expect(fieldErrorsFor({ ...valid, loanTermInMonths }).loanTermInMonths).toBeDefined();
  });

  it.each(['low', 'VERY_HIGH', '', 1])('rejects risk band %j', (riskBand) => {
    expect(fieldErrorsFor({ ...valid, riskBand }).riskBand).toBeDefined();
  });

  it('reports every missing field at once', () => {
    expect(Object.keys(fieldErrorsFor({})).sort()).toEqual([
      'loanAmount',
      'loanTermInMonths',
      'riskBand',
    ]);
  });

  it('rejects unexpected fields so typos and injection attempts are not silently dropped', () => {
    expect(fieldErrorsFor({ ...valid, commissionRate: 0.5 }).form).toEqual([
      'Unexpected field: commissionRate',
    ]);
  });
});

describe('hasAtMostTwoDecimals', () => {
  it('treats float representation noise as whole cents', () => {
    // 0.1 + 0.2 is 0.30000000000000004 in binary floating point, but it is still 30 cents.
    expect(hasAtMostTwoDecimals(0.1 + 0.2)).toBe(true);
    expect(hasAtMostTwoDecimals(1234.56)).toBe(true);
    expect(hasAtMostTwoDecimals(19.99)).toBe(true);
    expect(hasAtMostTwoDecimals(1.001)).toBe(false);
  });
});

describe('quoteResponseSchema', () => {
  it('strips fields the contract does not define (tolerant reader)', () => {
    const parsed = quoteResponseSchema.parse({
      quoteId: 'q-1',
      commissionRate: 0.0065,
      totalCommission: 3250,
      internalMargin: 0.2,
    });
    expect(parsed).toEqual({ quoteId: 'q-1', commissionRate: 0.0065, totalCommission: 3250 });
  });

  it.each([
    { quoteId: '', commissionRate: 0.01, totalCommission: 1 },
    { quoteId: 'q', commissionRate: 1.5, totalCommission: 1 },
    { quoteId: 'q', commissionRate: 0.01, totalCommission: -1 },
    { quoteId: 'q', commissionRate: '0.01', totalCommission: 1 },
  ])('rejects a malformed vendor response %j', (body) => {
    expect(quoteResponseSchema.safeParse(body).success).toBe(false);
  });
});
