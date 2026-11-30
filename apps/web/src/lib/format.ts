const currency = new Intl.NumberFormat('en-AU', {
  style: 'currency',
  currency: 'AUD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const wholeCurrency = new Intl.NumberFormat('en-AU', {
  style: 'currency',
  currency: 'AUD',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const percent = new Intl.NumberFormat('en-AU', {
  style: 'percent',
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});

const grouped = new Intl.NumberFormat('en-AU', { maximumFractionDigits: 0 });
const groupedCents = new Intl.NumberFormat('en-AU', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const time = new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeStyle: 'short' });

/** $3,250.00 */
export const formatCurrency = (value: number) => currency.format(value);
/** $500,000 for whole dollars, $1,234.50 when there are cents. */
export const formatLoanAmount = (value: number) =>
  Number.isInteger(value) ? wholeCurrency.format(value) : currency.format(value);
/** 0.0065 -> 0.65% */
export const formatRate = (fraction: number) => percent.format(fraction);
/** 500000 -> 500,000 and 250000.5 -> 250,000.50 (used to tidy the amount field on blur) */
export const formatGrouped = (value: number) =>
  Number.isInteger(value) ? grouped.format(value) : groupedCents.format(value);
export const formatTimestamp = (date: Date) => time.format(date);
