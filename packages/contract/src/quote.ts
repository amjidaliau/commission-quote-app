import { z } from 'zod';

/**
 * The agreed Commission Quote API contract.
 *
 * The vendor owns this contract; we mirror it here as a single source of truth used by:
 *   - the web app (client-side validation before a request is sent),
 *   - the backend-for-frontend (server-side validation of untrusted browser input, and
 *     validation of the vendor's response before we trust it),
 *   - the vendor mock (so the mock cannot drift from the contract we build against).
 *
 * See docs/vendor-commission-quote-api.openapi.yaml for the HTTP-level contract.
 */

export const RISK_BANDS = ['LOW', 'MEDIUM', 'HIGH'] as const;
export type RiskBand = (typeof RISK_BANDS)[number];

/**
 * Business limits for a quote request. The vendor contract does not publish limits, so these are
 * our lending platform's guard rails (documented in docs/DESIGN_DECISIONS.md). They keep obviously
 * wrong input (a $0 loan, a 900-year term, a typo with extra zeros) from reaching the vendor.
 */
export const LOAN_LIMITS = {
  minLoanAmount: 1_000,
  maxLoanAmount: 10_000_000,
  minTermMonths: 1,
  maxTermMonths: 360,
} as const;

const aud = (value: number) =>
  value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD', maximumFractionDigits: 0 });

/** True when a number has no more than two decimal places (cents), tolerant of float noise. */
export function hasAtMostTwoDecimals(value: number): boolean {
  const cents = value * 100;
  return Math.abs(cents - Math.round(cents)) < 1e-6;
}

export const quoteRequestSchema = z.strictObject({
  loanAmount: z
    .number({ error: 'Enter the loan amount as a number' })
    .min(LOAN_LIMITS.minLoanAmount, {
      error: `Loan amount must be at least ${aud(LOAN_LIMITS.minLoanAmount)}`,
    })
    .max(LOAN_LIMITS.maxLoanAmount, {
      error: `Loan amount must be no more than ${aud(LOAN_LIMITS.maxLoanAmount)}`,
    })
    .refine(hasAtMostTwoDecimals, { error: 'Loan amount can have at most 2 decimal places' }),
  loanTermInMonths: z
    .number({ error: 'Enter the loan term in months as a number' })
    .int({ error: 'Loan term must be a whole number of months' })
    .min(LOAN_LIMITS.minTermMonths, {
      error: `Loan term must be at least ${LOAN_LIMITS.minTermMonths} month`,
    })
    .max(LOAN_LIMITS.maxTermMonths, {
      error: `Loan term must be no more than ${LOAN_LIMITS.maxTermMonths} months (30 years)`,
    }),
  riskBand: z.enum(RISK_BANDS, { error: 'Select a risk band: LOW, MEDIUM or HIGH' }),
});

export type QuoteRequest = z.infer<typeof quoteRequestSchema>;

/**
 * Response from the vendor. Deliberately a non-strict object: we are a tolerant reader, so a vendor
 * adding a field later does not break us, while unknown fields are stripped rather than passed on.
 *
 * commissionRate is a decimal fraction (0.0065 means 0.65%). The contract names the field but not
 * its unit; this assumption is recorded in docs/DESIGN_DECISIONS.md and must be confirmed with the
 * vendor before go-live.
 */
export const quoteResponseSchema = z.object({
  quoteId: z.string().min(1).max(128),
  commissionRate: z.number().min(0).max(1),
  totalCommission: z.number().min(0),
});

export type QuoteResponse = z.infer<typeof quoteResponseSchema>;

export type FieldErrors = Partial<Record<keyof QuoteRequest | 'form', string[]>>;

/** Flattens a Zod error into `{ field: [messages] }`, the shape both the API and the UI use. */
export function toFieldErrors(error: z.ZodError): FieldErrors {
  const out: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const field = issue.path.length > 0 ? String(issue.path[0]) : 'form';
    const message =
      issue.code === 'unrecognized_keys'
        ? `Unexpected field: ${issue.keys.join(', ')}`
        : issue.message;
    (out[field] ??= []).push(message);
  }
  return out as FieldErrors;
}
