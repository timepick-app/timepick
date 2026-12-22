import { captureReactException } from '@sentry/react';
import { Component, type ReactNode, type ErrorInfo } from 'react';
import { ErrorFallback } from './ErrorFallback';

export class ErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  // Journal : `onCaughtError` de la racine, avec la pile des composants.
  componentDidCatch(error: Error, info: ErrorInfo): void {
    captureReactException(error, info);
  }

  render(): ReactNode {
    if (this.state.hasError) return <ErrorFallback />;

    return this.props.children;
  }
}
