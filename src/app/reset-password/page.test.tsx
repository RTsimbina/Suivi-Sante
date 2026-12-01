// @vitest-environment jsdom
/**
 * Tests de non-régression B-01 — formulaire « Mot de passe oublié » (étape 1).
 * Avant correctif : la condition de validation était inversée — un e-mail
 * valide déclenchait « Veuillez saisir une adresse e-mail valide. » et la
 * demande n'était jamais envoyée, rendant la page inutilisable ; un e-mail
 * invalide passait la garde.
 * La soumission passe par fireEvent.submit : la validation contrainte HTML5
 * (type="email" required) n'est pas déclenchée, seule la logique applicative
 * l'est — celle qui portait le bug.
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ResetPasswordPage from './page';

// La page lit le jeton via useSearchParams (sous une limite Suspense)
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(), // sans jeton → étape 1 (RequestForm)
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }),
}));

/** fetch mocké : la route /api/auth/forgot-password est la cible du formulaire. */
function stubFetchReponse(ok: boolean, body: object = {}) {
  const fetchMock = vi.fn(
    (_input: RequestInfo | URL, _init?: RequestInit) =>
      Promise.resolve({ ok, status: ok ? 200 : 400, json: () => Promise.resolve(body) }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function saisirEtSoumettre(email: string) {
  const champ = screen.getByLabelText('Adresse e-mail');
  if (email) await userEvent.type(champ, email);
  fireEvent.submit(champ.closest('form') as HTMLFormElement);
}

describe('B-01 — validation e-mail du formulaire « Mot de passe oublié »', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it('accepte une adresse e-mail valide et envoie la demande (condition inversée avant correctif)', async () => {
    const fetchMock = stubFetchReponse(true);
    render(<ResetPasswordPage />);
    await saisirEtSoumettre('utilisateur@suivisante.mg');
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/auth/forgot-password',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
    expect((fetchMock.mock.calls[0] as unknown[])[1]).toMatchObject({
      body: JSON.stringify({ email: 'utilisateur@suivisante.mg' }),
    });
    expect(await screen.findByText('Lien envoyé')).toBeInTheDocument();
    expect(screen.queryByText('Veuillez saisir une adresse e-mail valide.')).not.toBeInTheDocument();
  });

  it('refuse une adresse e-mail invalide sans appel réseau', async () => {
    const fetchMock = stubFetchReponse(true);
    render(<ResetPasswordPage />);
    await saisirEtSoumettre('adresse-invalide');
    expect(
      await screen.findByText('Veuillez saisir une adresse e-mail valide.'),
    ).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuse un champ vide sans appel réseau', async () => {
    const fetchMock = stubFetchReponse(true);
    render(<ResetPasswordPage />);
    await saisirEtSoumettre('');
    expect(
      await screen.findByText('Veuillez saisir une adresse e-mail valide.'),
    ).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
