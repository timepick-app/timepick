import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { toastSuccess } = vi.hoisted(() => ({ toastSuccess: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: toastSuccess, error: vi.fn() } }));
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => false }));
vi.mock('@/services/api', () => ({ default: { post: vi.fn() } }));
vi.mock('@/services/public-config.service', () => ({
  getPublicConfig: async () => ({ sentryDsn: null, feedbackForwarding: 'off' }),
}));

import api from '@/services/api';
import { ErrorBoundary } from '../ErrorBoundary';

function Boom(): never {
  throw new Error('boom');
}

describe('ErrorBoundary', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.removeItem('auth_token');
  });

  it('sans session, ne propose pas de signaler le problème', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );

    expect(screen.queryByRole('button', { name: 'Signaler ce problème' })).not.toBeInTheDocument();
  });

  it('avec une session, envoie un signalement sans contexte React au-dessus de la carte', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    localStorage.setItem('auth_token', 'jwt');
    vi.mocked(api.post).mockResolvedValue({ data: { data: { id: 'f1', acknowledgementSent: true } } });
    const user = userEvent.setup();

    // La fenêtre lit la configuration de l'instance : la carte vit sous `QueryProvider` dans l'application.
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <ErrorBoundary>
          <Boom />
        </ErrorBoundary>
      </QueryClientProvider>,
    );
    const report = screen.getByRole('button', { name: 'Signaler ce problème' });
    await user.click(report);

    expect(screen.getByRole('radio', { name: 'Quelque chose ne marche pas' })).toBeChecked();
    await user.type(screen.getByRole('textbox', { name: "Que s'est-il passé ?" }), 'Écran blanc');
    await user.click(screen.getByRole('button', { name: 'Envoyer' }));

    expect(api.post).toHaveBeenCalledWith('/me/feedback', expect.objectContaining({ type: 'bug', message: 'Écran blanc' }));
    expect(toastSuccess).toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(report).toHaveFocus();
  });

  it('affiche le fallback quand un enfant lève une erreur', () => {
    // Supprime le bruit console attendu de React + ErrorBoundary
    vi.spyOn(console, 'error').mockImplementation(() => {});

    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );

    expect(screen.getByText(/erreur est survenue/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /recharger la page/i })).toBeInTheDocument();
  });

  it('rend les enfants normaux sans afficher le fallback', () => {
    render(
      <ErrorBoundary>
        <div>ok</div>
      </ErrorBoundary>,
    );

    expect(screen.getByText('ok')).toBeInTheDocument();
    expect(screen.queryByText(/erreur est survenue/i)).not.toBeInTheDocument();
  });
});
