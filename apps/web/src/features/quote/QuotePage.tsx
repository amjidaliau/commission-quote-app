import { useState } from 'react';
import { requestQuote as defaultRequestQuote, type RequestQuote } from '../../api/quoteApi.ts';
import type { QuoteRequest } from '@cq/contract';
import { QuoteForm } from './QuoteForm.tsx';
import { parseLoanForm, type LoanFormValues } from './parseLoanForm.ts';
import { QuoteResult } from './QuoteResult.tsx';
import { useQuoteRequest } from './useQuoteRequest.ts';

/** True when the form currently describes exactly the loan that was quoted. */
function describesQuotedLoan(values: LoanFormValues, quoted: QuoteRequest): boolean {
  const parsed = parseLoanForm(values);
  return (
    parsed.ok &&
    parsed.data.loanAmount === quoted.loanAmount &&
    parsed.data.loanTermInMonths === quoted.loanTermInMonths &&
    parsed.data.riskBand === quoted.riskBand
  );
}

/** Composes the form and the result. The API function is injectable so tests need no network. */
export function QuotePage({ requestQuote = defaultRequestQuote }: { requestQuote?: RequestQuote }) {
  const { state, submit, retry } = useQuoteRequest(requestQuote);
  const [stale, setStale] = useState(false);

  return (
    <div className="layout">
      <QuoteForm
        busy={state.status === 'loading'}
        serverFieldErrors={state.status === 'error' ? state.error.fieldErrors : undefined}
        onSubmit={(request) => {
          setStale(false);
          void submit(request);
        }}
        onEdit={(values) => {
          // Out of date only when the loan really differs: retyping the same amount, or changing a
          // field and changing it back, leaves the quote valid.
          if (state.status === 'success') setStale(!describesQuotedLoan(values, state.request));
        }}
      />
      <QuoteResult state={state} stale={stale} onRetry={() => void retry()} />
    </div>
  );
}
