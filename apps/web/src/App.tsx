import { QuotePage } from './features/quote/QuotePage.tsx';

export function App() {
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="app-header">
        <div className="container header-inner">
          <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
            <rect width="32" height="32" rx="7" />
            <path d="M9 20.5 14 15l3.5 3.5L23 12" />
          </svg>
          <div>
            <p className="eyebrow">Lending Platform</p>
            <h1>Commission Quotes</h1>
          </div>
        </div>
      </header>
      <main id="main" className="container">
        <p className="intro">
          Generate a commission quote for a loan application. Quotes come from the vendor Commission
          Quote service.
        </p>
        <QuotePage />
      </main>
    </>
  );
}
