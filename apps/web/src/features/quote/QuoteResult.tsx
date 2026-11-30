import { useEffect, useRef, useState } from 'react';
import { formatCurrency, formatLoanAmount, formatRate, formatTimestamp } from '../../lib/format.ts';
import { errorCopy } from './errorMessages.ts';
import { describeTerm } from './parseLoanForm.ts';
import type { QuoteState } from './useQuoteRequest.ts';

interface QuoteResultProps {
  state: QuoteState;
  /** The form changed after this quote was produced. */
  stale: boolean;
  onRetry: () => void;
}

/**
 * The result panel is a polite live region: screen readers hear "Generating quote", then the
 * result. Errors use role="alert" so they are announced straight away.
 */
export function QuoteResult({ state, stale, onRetry }: QuoteResultProps) {
  return (
    <section
      className={`card quote-result is-${state.status}`}
      aria-labelledby="result-title"
      aria-busy={state.status === 'loading'}
    >
      <h2 id="result-title" className="card-title">
        Commission quote
      </h2>
      <div aria-live="polite">
        {state.status === 'idle' && <EmptyView />}
        {state.status === 'loading' && <LoadingView />}
        {state.status === 'success' && <SuccessView state={state} stale={stale} />}
      </div>
      {state.status === 'error' && <ErrorView state={state} onRetry={onRetry} />}
    </section>
  );
}

function EmptyView() {
  return (
    <div className="empty">
      <svg className="empty-icon" viewBox="0 0 48 48" aria-hidden="true">
        <rect x="8" y="6" width="32" height="36" rx="6" />
        <path d="M16 17h16M16 24h16M16 31h9" />
      </svg>
      <p className="empty-title">No quote yet</p>
      <p>Enter the loan details and select Generate Quote to see the commission.</p>
    </div>
  );
}

function LoadingView() {
  return (
    <div className="loading">
      <p className="loading-text">
        <span className="spinner" aria-hidden="true" /> Contacting the commission service…
      </p>
      <div className="skeleton skeleton-hero" />
      <div className="skeleton" />
      <div className="skeleton skeleton-sm" />
    </div>
  );
}

function SuccessView({
  state,
  stale,
}: {
  state: Extract<QuoteState, { status: 'success' }>;
  stale: boolean;
}) {
  const { quote, request, receivedAt } = state;
  const [copied, setCopied] = useState(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(resetTimer.current), []);

  async function copyId() {
    try {
      await navigator.clipboard.writeText(quote.quoteId);
      setCopied(true);
      clearTimeout(resetTimer.current);
      resetTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard can be blocked by the browser; the ID is still selectable on screen.
    }
  }

  return (
    <div className={`success ${stale ? 'is-stale' : ''}`}>
      {stale && (
        <p className="notice" role="status">
          The loan details have changed since this quote. Generate a new quote to update it.
        </p>
      )}
      <div className="total">
        <p className="total-label">Total commission</p>
        <p className="total-value" data-testid="total-commission">
          {formatCurrency(quote.totalCommission)}
        </p>
        <p className="total-rate">
          at <strong data-testid="commission-rate">{formatRate(quote.commissionRate)}</strong> of{' '}
          {formatLoanAmount(request.loanAmount)}
        </p>
      </div>

      <div className="quote-id-box">
        <div>
          <p className="quote-id-label">Quote ID</p>
          <code className="quote-id">{quote.quoteId}</code>
        </div>
        <button type="button" className="pill-button" onClick={copyId}>
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>

      <dl className="details">
        <div>
          <dt>Loan</dt>
          <dd>
            {`${formatLoanAmount(request.loanAmount)} over ${describeTerm(String(request.loanTermInMonths))}, ${request.riskBand.toLowerCase()} risk`}
          </dd>
        </div>
        <div>
          <dt>Generated</dt>
          <dd>{formatTimestamp(receivedAt)}</dd>
        </div>
      </dl>
    </div>
  );
}

function ErrorView({
  state,
  onRetry,
}: {
  state: Extract<QuoteState, { status: 'error' }>;
  onRetry: () => void;
}) {
  const { title, description } = errorCopy(state.error);
  return (
    <div className="error-panel" role="alert">
      <svg className="error-icon" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="10" />
        <path d="M12 7v6M12 16.5v.5" />
      </svg>
      <div>
        <p className="error-title">{title}</p>
        <p>{description}</p>
        {state.error.requestId && (
          <p className="reference">
            Reference: <code>{state.error.requestId}</code>
          </p>
        )}
        {state.error.retryable && (
          <button type="button" className="pill-button pill-solid" onClick={onRetry}>
            Try again
          </button>
        )}
      </div>
    </div>
  );
}
