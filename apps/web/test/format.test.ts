import { describe, expect, it } from 'vitest';
import { formatCurrency, formatGrouped, formatLoanAmount, formatRate } from '../src/lib/format.ts';

describe('format', () => {
  it.each([
    [500000, '500,000'],
    [250000.5, '250,000.50'],
    [1234.56, '1,234.56'],
  ])('groups %d as %s', (value, expected) => {
    expect(formatGrouped(value)).toBe(expected);
  });

  it('shows cents on loan amounts only when there are any', () => {
    expect(formatLoanAmount(500000)).toBe('$500,000');
    expect(formatLoanAmount(250000.5)).toBe('$250,000.50');
  });

  it('always shows commission to the cent and rates as percentages', () => {
    expect(formatCurrency(3250)).toBe('$3,250.00');
    expect(formatRate(0.0065)).toBe('0.65%');
    expect(formatRate(0.003)).toBe('0.30%');
  });
});
