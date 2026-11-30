import {
  quoteRequestSchema,
  toFieldErrors,
  type FieldErrors,
  type QuoteRequest,
} from '@cq/contract';

/** Raw form state: inputs hold strings, so we control parsing instead of trusting `valueAsNumber`. */
export interface LoanFormValues {
  loanAmount: string;
  loanTermInMonths: string;
  riskBand: string;
}

export const EMPTY_FORM: LoanFormValues = { loanAmount: '', loanTermInMonths: '', riskBand: '' };

export type ParseResult =
  { ok: true; data: QuoteRequest } | { ok: false; fieldErrors: FieldErrors };

const PLAIN_DECIMAL = /^\d+(\.\d+)?$/;
const PLAIN_INTEGER = /^\d+$/;

/**
 * Staff type amounts the way they read them ("$450,000", "450 000"), so separators and a leading
 * "$" are accepted. Everything else must be a plain decimal: no exponents ("1e6"), no signs, no
 * hex, which `Number()` would otherwise accept.
 */
export function normaliseAmount(raw: string): string {
  return raw.trim().replace(/^\$/, '').replace(/[,\s]/g, '');
}

function parseAmount(raw: string): number | string {
  const value = normaliseAmount(raw);
  if (value === '') return 'Enter the loan amount';
  if (!PLAIN_DECIMAL.test(value)) return 'Enter the loan amount as a number, for example 450000';
  return Number(value);
}

function parseTerm(raw: string): number | string {
  const value = raw.trim();
  if (value === '') return 'Enter the loan term in months';
  if (PLAIN_DECIMAL.test(value) && !PLAIN_INTEGER.test(value)) {
    return 'Loan term must be a whole number of months';
  }
  if (!PLAIN_INTEGER.test(value))
    return 'Enter the loan term in months as a number, for example 360';
  return Number(value);
}

/**
 * Turns form strings into a contract-valid request. Format problems are reported in plain words
 * first; business rules (limits, decimals, band) come from the shared contract schema, so the UI
 * and the API can never disagree about what is valid.
 */
export function parseLoanForm(values: LoanFormValues): ParseResult {
  const amount = parseAmount(values.loanAmount);
  const term = parseTerm(values.loanTermInMonths);

  const fieldErrors: FieldErrors = {};
  if (typeof amount === 'string') fieldErrors.loanAmount = [amount];
  if (typeof term === 'string') fieldErrors.loanTermInMonths = [term];

  const result = quoteRequestSchema.safeParse({
    loanAmount: typeof amount === 'number' ? amount : 0,
    loanTermInMonths: typeof term === 'number' ? term : 1,
    riskBand: values.riskBand,
  });

  if (result.success && Object.keys(fieldErrors).length === 0) {
    return { ok: true, data: result.data };
  }
  if (!result.success) {
    const schemaErrors = toFieldErrors(result.error);
    for (const [field, messages] of Object.entries(schemaErrors) as [
      keyof FieldErrors,
      string[],
    ][]) {
      fieldErrors[field] ??= messages; // a format error wins over a limit error for the same field
    }
  }
  return { ok: false, fieldErrors };
}

/** "360" -> "30 years", "18" -> "1 year 6 months". Shown live under the term field. */
export function describeTerm(raw: string): string | undefined {
  const value = raw.trim();
  if (!PLAIN_INTEGER.test(value)) return undefined;
  const months = Number(value);
  if (months < 1) return undefined;
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const parts = [
    years > 0 ? `${years} ${years === 1 ? 'year' : 'years'}` : '',
    rest > 0 ? `${rest} ${rest === 1 ? 'month' : 'months'}` : '',
  ].filter(Boolean);
  return parts.join(' ');
}
