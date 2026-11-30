import { useId, useRef, useState, type FormEvent } from 'react';
import {
  LOAN_LIMITS,
  RISK_BANDS,
  type FieldErrors,
  type QuoteRequest,
  type RiskBand,
} from '@cq/contract';
import { formatGrouped } from '../../lib/format.ts';
import {
  describeTerm,
  EMPTY_FORM,
  normaliseAmount,
  parseLoanForm,
  type LoanFormValues,
} from './parseLoanForm.ts';

const RISK_BAND_LABELS: Record<RiskBand, { label: string; hint: string }> = {
  LOW: { label: 'Low', hint: 'Strong serviceability' },
  MEDIUM: { label: 'Medium', hint: 'Standard profile' },
  HIGH: { label: 'High', hint: 'Elevated risk' },
};

type FieldName = keyof LoanFormValues;
const FIELD_ORDER: FieldName[] = ['loanAmount', 'loanTermInMonths', 'riskBand'];

interface QuoteFormProps {
  busy: boolean;
  /** Field errors the server returned (should be rare: the same schema runs client side). */
  serverFieldErrors?: FieldErrors;
  onSubmit: (request: QuoteRequest) => void;
  /** Called with the raw values after every change. */
  onEdit?: (values: LoanFormValues) => void;
}

export function QuoteForm({ busy, serverFieldErrors, onSubmit, onEdit }: QuoteFormProps) {
  const id = useId();
  const [values, setValues] = useState<LoanFormValues>(EMPTY_FORM);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitted, setSubmitted] = useState(false);
  const amountRef = useRef<HTMLInputElement>(null);
  const termRef = useRef<HTMLInputElement>(null);
  const bandRef = useRef<HTMLInputElement>(null);

  // When the server returns new field errors, show them. Adjusting state during render (rather
  // than in an effect) is React's recommended way to react to a changed prop.
  const [seenServerErrors, setSeenServerErrors] = useState(serverFieldErrors);
  if (serverFieldErrors !== seenServerErrors) {
    setSeenServerErrors(serverFieldErrors);
    if (serverFieldErrors && Object.keys(serverFieldErrors).length > 0)
      setErrors(serverFieldErrors);
  }

  function focusField(field: FieldName) {
    const ref = { loanAmount: amountRef, loanTermInMonths: termRef, riskBand: bandRef }[field];
    ref.current?.focus();
  }

  function update(field: FieldName, value: string) {
    const next = { ...values, [field]: value };
    setValues(next);
    onEdit?.(next);
    // After the first submit, keep errors in step with what the user types.
    if (submitted) {
      const result = parseLoanForm(next);
      setErrors(result.ok ? {} : result.fieldErrors);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setSubmitted(true);
    const result = parseLoanForm(values);
    if (!result.ok) {
      setErrors(result.fieldErrors);
      const first = FIELD_ORDER.find((field) => result.fieldErrors[field]);
      if (first) focusField(first);
      return;
    }
    setErrors({});
    onSubmit(result.data);
  }

  function tidyAmount() {
    const normalised = normaliseAmount(values.loanAmount);
    if (/^\d+(\.\d{1,2})?$/.test(normalised)) {
      setValues((v) => ({ ...v, loanAmount: formatGrouped(Number(normalised)) }));
    }
  }

  const errorId = (field: FieldName) => `${id}-${field}-error`;
  const fieldError = (field: FieldName) =>
    errors[field]?.[0] ? (
      <p className="field-error" id={errorId(field)}>
        {errors[field][0]}
      </p>
    ) : null;
  const describedBy = (field: FieldName, hintId?: string) =>
    [errors[field] ? errorId(field) : undefined, hintId].filter(Boolean).join(' ') || undefined;
  const termHint = describeTerm(values.loanTermInMonths);

  return (
    <form
      className="card quote-form"
      onSubmit={handleSubmit}
      noValidate
      aria-labelledby={`${id}-title`}
    >
      <h2 id={`${id}-title`} className="card-title">
        Loan details
      </h2>

      <div className={`field ${errors.loanAmount ? 'has-error' : ''}`}>
        <label htmlFor={`${id}-amount`}>Loan amount</label>
        <div className="input-affix">
          <span className="affix" aria-hidden="true">
            $
          </span>
          <input
            ref={amountRef}
            id={`${id}-amount`}
            name="loanAmount"
            inputMode="decimal"
            autoComplete="off"
            placeholder="500,000"
            value={values.loanAmount}
            onChange={(e) => update('loanAmount', e.target.value)}
            onBlur={tidyAmount}
            aria-invalid={Boolean(errors.loanAmount)}
            aria-describedby={describedBy('loanAmount', `${id}-amount-hint`)}
          />
        </div>
        <p className="hint" id={`${id}-amount-hint`}>
          ${formatGrouped(LOAN_LIMITS.minLoanAmount)} to ${formatGrouped(LOAN_LIMITS.maxLoanAmount)}
        </p>
        {fieldError('loanAmount')}
      </div>

      <div className={`field ${errors.loanTermInMonths ? 'has-error' : ''}`}>
        <label htmlFor={`${id}-term`}>Loan term</label>
        <div className="input-affix">
          <input
            ref={termRef}
            id={`${id}-term`}
            name="loanTermInMonths"
            inputMode="numeric"
            autoComplete="off"
            placeholder="360"
            value={values.loanTermInMonths}
            onChange={(e) => update('loanTermInMonths', e.target.value)}
            aria-invalid={Boolean(errors.loanTermInMonths)}
            aria-describedby={describedBy('loanTermInMonths', `${id}-term-hint`)}
          />
          <span className="affix" aria-hidden="true">
            months
          </span>
        </div>
        <p className="hint" id={`${id}-term-hint`}>
          {termHint ? `${termHint}. ` : ''}
          {LOAN_LIMITS.minTermMonths} to {LOAN_LIMITS.maxTermMonths} months
        </p>
        {fieldError('loanTermInMonths')}
      </div>

      <fieldset
        className={`field ${errors.riskBand ? 'has-error' : ''}`}
        aria-invalid={Boolean(errors.riskBand)}
        aria-describedby={describedBy('riskBand')}
      >
        <legend>Risk band</legend>
        <div className="segmented">
          {RISK_BANDS.map((band, index) => (
            <label key={band} className="segment">
              <input
                ref={index === 0 ? bandRef : undefined}
                type="radio"
                name="riskBand"
                value={band}
                checked={values.riskBand === band}
                onChange={() => update('riskBand', band)}
              />
              <span className="segment-body">
                <span className="segment-label">{RISK_BAND_LABELS[band].label}</span>
                <span className="segment-hint">{RISK_BAND_LABELS[band].hint}</span>
              </span>
            </label>
          ))}
        </div>
        {fieldError('riskBand')}
      </fieldset>

      <button type="submit" className="primary" disabled={busy} aria-disabled={busy}>
        {busy ? (
          <>
            <span className="spinner" aria-hidden="true" /> Generating quote…
          </>
        ) : (
          'Generate Quote'
        )}
      </button>
    </form>
  );
}
