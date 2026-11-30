import { describe, expect, it } from 'vitest';
import { calculateCommission, commissionRateBps } from '../src/commission.ts';

describe('commissionRateBps', () => {
  it.each([
    ['LOW', 360, 65],
    ['MEDIUM', 360, 55],
    ['HIGH', 360, 40],
    ['LOW', 36, 55],
    ['HIGH', 12, 30],
    ['MEDIUM', 37, 55],
  ] as const)('%s risk over %i months pays %i bps', (riskBand, loanTermInMonths, expected) => {
    expect(commissionRateBps({ riskBand, loanTermInMonths })).toBe(expected);
  });
});

describe('calculateCommission', () => {
  it('returns the rate as a decimal fraction and the commission in dollars', () => {
    expect(
      calculateCommission({ loanAmount: 500_000, loanTermInMonths: 360, riskBand: 'LOW' }),
    ).toEqual({
      commissionRate: 0.0065,
      totalCommission: 3250,
    });
  });

  it('rounds to the nearest cent without floating point drift', () => {
    // 1,234.57 * 0.55% = 6.790135 -> $6.79
    expect(
      calculateCommission({ loanAmount: 1234.57, loanTermInMonths: 120, riskBand: 'MEDIUM' })
        .totalCommission,
    ).toBe(6.79);
    // 100,000.10 * 0.40% = 400.0004 -> $400.00
    expect(
      calculateCommission({ loanAmount: 100_000.1, loanTermInMonths: 240, riskBand: 'HIGH' })
        .totalCommission,
    ).toBe(400);
  });

  it('handles the largest allowed loan exactly', () => {
    expect(
      calculateCommission({ loanAmount: 10_000_000, loanTermInMonths: 360, riskBand: 'LOW' })
        .totalCommission,
    ).toBe(65_000);
  });
});
