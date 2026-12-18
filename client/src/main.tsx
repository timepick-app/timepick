import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { reactErrorHandler } from '@sentry/react'
import { I18nextProvider } from 'react-i18next'
import i18n from './i18n/config'
import './index.css'
import App from './App.tsx'
import { initErrorTracking } from './lib/errorTracking'

// E4 cleanup: evict orphan localStorage keys from deleted POC pages.
// One-shot — gated by 'timepick:e4-cleanup-done' flag so subsequent boots are no-op.
try {
  if (localStorage.getItem('timepick:e4-cleanup-done') === null) {
    localStorage.removeItem('timepick:email-poc:slots')
    localStorage.removeItem('timepick:email-poc-v2:body-mjml')
    localStorage.setItem('timepick:e4-cleanup-done', '1')
  }
} catch {
  // localStorage unavailable (private mode, quota exceeded) — ignore.
}

// Non bloquant : le rendu n'attend pas la réponse de `/public/config`.
void initErrorTracking()

// `onUncaughtError` remplace le défaut de React 19 (qui relayait à `window.onerror`) ;
// les erreurs interceptées par `ErrorBoundary` sont remontées par son `componentDidCatch`.
createRoot(document.getElementById('root')!, {
  onUncaughtError: reactErrorHandler(),
}).render(
  <StrictMode>
    <I18nextProvider i18n={i18n}>
      <App />
    </I18nextProvider>
  </StrictMode>,
)
