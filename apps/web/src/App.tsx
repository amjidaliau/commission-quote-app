import { ThemeToggle } from './components/ThemeToggle.tsx';
import { QuotePage } from './features/quote/QuotePage.tsx';

export function App() {
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>

      <header className="app-header">
        <div className="container header-inner">
          <div className="brand">
            <svg className="brand-mark" viewBox="0 0 40 40" aria-hidden="true">
              <defs>
                <linearGradient id="brand-gradient" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0" stopColor="#58003a" />
                  <stop offset="1" stopColor="#de313b" />
                </linearGradient>
              </defs>
              <rect width="40" height="40" rx="11" fill="url(#brand-gradient)" />
              <path
                d="M12 26.5 18 20l4.5 4.5L29 16"
                fill="none"
                stroke="#fff"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <div className="brand-text">
              <span className="brand-eyebrow">Lending Platform</span>
              <span className="brand-name">Commission Quotes</span>
            </div>
          </div>
          <div className="header-actions">
            <span
              className="env-badge"
              title="Quotes come from a mock of the vendor API until the real API is available"
            >
              <span className="env-dot" aria-hidden="true" />
              <span className="env-label">Mock vendor</span>
            </span>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <section className="hero" aria-labelledby="page-title">
        <div className="container hero-inner">
          <h1 id="page-title">Generate a commission quote</h1>
          <p className="hero-lead">
            Enter the loan details from the application. We send them securely to the commission
            vendor and show you the quote straight away.
          </p>
          <ol className="steps" aria-label="How it works">
            <li>
              <span aria-hidden="true">1</span> Enter loan details
            </li>
            <li>
              <span aria-hidden="true">2</span> Generate quote
            </li>
            <li>
              <span aria-hidden="true">3</span> Copy the quote ID to the application
            </li>
          </ol>
        </div>
      </section>

      <main id="main" className="container main">
        <QuotePage />
      </main>

      <footer className="app-footer">
        <div className="container footer-inner">
          <span>Commission quotes are calculated by the vendor. Rates shown are indicative.</span>
          <span>Need help? Quote the reference shown with any error.</span>
        </div>
      </footer>
    </>
  );
}
