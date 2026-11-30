import { useState } from 'react';
import { requestQuote as defaultRequestQuote, type RequestQuote } from '../../api/quoteApi.ts';
import { QuoteForm } from './QuoteForm.tsx';
import { QuoteResult } from './QuoteResult.tsx';
import { useQuoteRequest } from './useQuoteRequest.ts';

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
        onEdit={() => {
          if (state.status === 'success') setStale(true);
        }}
      />
      <QuoteResult state={state} stale={stale} onRetry={() => void retry()} />
    </div>
  );
}
