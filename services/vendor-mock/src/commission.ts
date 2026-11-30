import type { QuoteRequest, RiskBand } from '@cq/contract';

/**
 * Illustrative commission pricing used by the MOCK vendor only. The real vendor owns the actual
 * calculation; we only need deterministic, plausible numbers to build and test against.
 *
 * Rates are held in basis points (1 bp = 0.01%) and money in integer cents, so no floating point
 * arithmetic touches a dollar amount until the final conversion back to dollars.
 */
export const BASE_RATE_BPS: Readonly<Record<RiskBand, number>> = {
  LOW: 65, // 0.65%
  MEDIUM: 55, // 0.55%
  HIGH: 40, // 0.40%
};

/** Short loans carry more clawback risk for the vendor, so they pay a slightly lower rate. */
export const SHORT_TERM_MONTHS = 36;
export const SHORT_TERM_ADJUSTMENT_BPS = -10;

export interface CommissionCalculation {
  commissionRate: number;
  totalCommission: number;
}

export function commissionRateBps({
  riskBand,
  loanTermInMonths,
}: Pick<QuoteRequest, 'riskBand' | 'loanTermInMonths'>): number {
  const adjustment = loanTermInMonths <= SHORT_TERM_MONTHS ? SHORT_TERM_ADJUSTMENT_BPS : 0;
  return BASE_RATE_BPS[riskBand] + adjustment;
}

export function calculateCommission(request: QuoteRequest): CommissionCalculation {
  const rateBps = commissionRateBps(request);
  const loanCents = Math.round(request.loanAmount * 100);
  // Round half up to the nearest cent. Max value is 1e9 cents * 65 bps, well inside 2^53.
  const commissionCents = Math.round((loanCents * rateBps) / 10_000);
  return {
    commissionRate: rateBps / 10_000,
    totalCommission: commissionCents / 100,
  };
}
