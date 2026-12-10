// @vitest-environment jsdom
/**
 * Tests de la page de connexion — point d'entrée critique de la plateforme.
 * Couvre : rendu, comptes démo, bascule mot de passe, messages d'erreur
 * (identifiants incorrects / compte verrouillé) et redirections par rôle.
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import LoginPage from './page';
import { purgerPreferencesSession } from '@/lib/use-preference-session';
import { signIn } from 'next-auth/react';
import { useTheme } from 'next-themes';

vi.mock('next-auth/react', () => ({
  signIn: vi.fn(),
}));

// La page lit callbackUrl via useSearchParams (sous une limite Suspense)
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('next-themes', () => ({
  useTheme: vi.fn(() => ({ theme: 'light', setTheme: vi.fn() })),
}));

const mockSignIn = vi.mocked(signIn);

/** Stub du presse-papiers (jsdom n'en fournit pas). */
function stubClipboard() {
  const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  });
  return writeText;
}

/** Remplace window.location (non navigable sous jsdom) par un stub lisible */
function stubLocation() {
  const stub = { href: '' };
  Object.defineProperty(window, 'location', {
    configurable: true,
    writable: true,
    value: stub,
  });
  return stub;
}

/** fetch mocké : /api/session/lockout et /api/auth/session configurables */
function stubFetch(opts: {
  lockout?: { locked: boolean; remainingMs?: number } | { ok: false };
  session?: { user?: { role?: string } } | null;
}) {
  const fetchMock = vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/api/session/lockout')) {
      const lockout = opts.lockout as { ok?: boolean; locked?: boolean; remainingMs?: number } | undefined;
      if (lockout && 'ok' in lockout && lockout.ok === false) {
        return Promise.resolve({ ok: false, json: () => Promise.resolve({}) });
      }
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ locked: false, ...(opts.lockout ?? {}) }),
      });
    }
    if (url.includes('/api/auth/session')) {
      return Promise.resolve({ ok: true, json: () => Promise.resolve(opts.session ?? {}) });
    }
    return Promise.reject(new Error('fetch non mocké : ' + url));
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('Page de connexion', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    mockSignIn.mockReset();
    stubLocation();
    // Préférences de session : chaque test repart d'une session neuve
    // (sessionStorage ET cache mémoire du module).
    purgerPreferencesSession();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('affiche les champs email / mot de passe et le bouton de connexion', () => {
    render(<LoginPage />);
    expect(screen.getByLabelText('Adresse e-mail')).toBeInTheDocument();
    expect(screen.getByLabelText('Mot de passe')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Se connecter' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Mot de passe oublié/ })).toBeInTheDocument();
  });

  it('n’affiche PAS le bloc comptes de démonstration hors environnement de démo', () => {
    // NEXT_PUBLIC_ENV_DEMO non défini (production) : aucun identifiant ni
    // mot de passe ne doit apparaître sur la page de connexion.
    render(<LoginPage />);
    expect(screen.queryByText(/Comptes de démonstration/)).not.toBeInTheDocument();
    expect(screen.queryByText('admin@innova.mg')).not.toBeInTheDocument();
    expect(screen.queryByText('InnovA@2026')).not.toBeInTheDocument();
    expect(screen.queryByText('Contact@2026')).not.toBeInTheDocument();
  });

  describe('environnement de démonstration (NEXT_PUBLIC_ENV_DEMO=OUI)', () => {
    /** Rend la page puis ouvre le bloc des comptes (fermé par défaut). */
    async function ouvrirBlocComptes() {
      render(<LoginPage />);
      const user = userEvent.setup();
      const bouton = screen.getByRole('button', { name: /Comptes de démonstration \(31\)/ });
      expect(bouton).toHaveAttribute('aria-expanded', 'false');
      await user.click(bouton);
      expect(bouton).toHaveAttribute('aria-expanded', 'true');
      return user;
    }

    beforeEach(() => {
      vi.stubEnv('NEXT_PUBLIC_ENV_DEMO', 'OUI');
    });

    it('garde le bloc des comptes FERMÉ par défaut (jamais ouvert sans action explicite)', () => {
      render(<LoginPage />);
      const bouton = screen.getByRole('button', { name: /Comptes de démonstration \(31\)/ });
      expect(bouton).toHaveAttribute('aria-expanded', 'false');
      // Contenu ABSENT du DOM quand fermé : aucun identifiant exposé avant
      // le clic, et le navigateur ne peut pas restaurer un état ouvert.
      expect(screen.queryByText('admin@innova.mg')).not.toBeInTheDocument();
      expect(screen.queryByText('InnovA@2026')).not.toBeInTheDocument();
    });

    it('conserve le choix explicite de l’utilisateur après remontage (équivalent F5)', async () => {
      const user = userEvent.setup();
      const premiere = render(<LoginPage />);
      await user.click(screen.getByRole('button', { name: /Comptes de démonstration \(31\)/ }));
      expect(screen.getByText('admin@innova.mg')).toBeInTheDocument();
      premiere.unmount();

      // Remontage (actualisation F5) : le bloc est encore ouvert — choix
      // explicite persisté pour la session, pas une réouverture spontanée.
      render(<LoginPage />);
      const bouton = screen.getByRole('button', { name: /Comptes de démonstration \(31\)/ });
      expect(bouton).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByText('admin@innova.mg')).toBeInTheDocument();
    });

    it('garde le bloc FERMÉ après remontage quand l’utilisateur l’a replié', async () => {
      const user = userEvent.setup();
      const premiere = render(<LoginPage />);
      const boutonInitial = screen.getByRole('button', { name: /Comptes de démonstration \(31\)/ });
      await user.click(boutonInitial); // ouvrir
      await user.click(boutonInitial); // replier
      premiere.unmount();

      // Remontage (actualisation F5) : le bloc reste FERMÉ — il ne doit
      // jamais réapparaître ouvert sans action explicite (anomalie corrigée).
      render(<LoginPage />);
      const bouton = screen.getByRole('button', { name: /Comptes de démonstration \(31\)/ });
      expect(bouton).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByText('admin@innova.mg')).not.toBeInTheDocument();
    });

    it('affiche les comptes principaux une fois ouvert, total synchronisé (31 comptes)', async () => {
      await ouvrirBlocComptes();
      // Un compte principal par rôle / service interne + tous les externes
      expect(screen.getByText('admin@innova.mg')).toBeInTheDocument();
      expect(screen.getByText('accueil@innova.mg')).toBeInTheDocument();
      expect(screen.getByText('technique@innova.mg')).toBeInTheDocument();
      expect(screen.getByText('compta@innova.mg')).toBeInTheDocument();
      expect(screen.getByText('sante@innova.mg')).toBeInTheDocument();
      expect(screen.getByText('dg@innova.mg')).toBeInTheDocument();
      expect(screen.getByText('rs-controle-medical@innova.mg')).toBeInTheDocument();
      expect(screen.getByText('portail.bni@innova.mg')).toBeInTheDocument();
      expect(screen.getByText('facturation@hopital-principal.mg')).toBeInTheDocument();
      // Profils affichés avec leur libellé de rôle (référentiel) et leur usage
      expect(screen.getByText('Direction Générale')).toBeInTheDocument();
      expect(screen.getByText('Responsable de service · Contrôle médical')).toBeInTheDocument();
      expect(screen.getByText(/Import, transmission/)).toBeInTheDocument();
      // Les mots de passe de démonstration sont visibles (env de démo)
      expect(screen.getByText('InnovA@2026')).toBeInTheDocument();
      expect(screen.getByText('Contact@2026')).toBeInTheDocument();
      // Les comptes complémentaires (rotation KPI) sont repliés par défaut
      expect(screen.getByRole('button', { name: /Voir les 9 comptes complémentaires/ })).toBeInTheDocument();
    });

    it('révèle les comptes complémentaires (rotation KPI) via l’expander', async () => {
      const user = await ouvrirBlocComptes();
      const expander = screen.getByRole('button', { name: /comptes complémentaires/ });
      expect(expander).toHaveAttribute('aria-expanded', 'false');
      await user.click(expander);
      expect(expander).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByText('technique5@innova.mg')).toBeInTheDocument();
      expect(screen.getByText('finance1@innova.mg')).toBeInTheDocument();
      expect(screen.getByText(/Masquer les 9 comptes complémentaires/)).toBeInTheDocument();
      await user.click(expander);
      expect(expander).toHaveAttribute('aria-expanded', 'false');
    });

    it('filtre les comptes (accents et casse ignorés) y compris dans les complémentaires', async () => {
      const user = await ouvrirBlocComptes();
      const filtre = screen.getByLabelText('Filtrer les comptes de démonstration');
      await user.type(filtre, 'comptabilite');
      // Seuls les comptes de comptabilité / finance restent (principaux + complémentaires)
      expect(screen.queryByText('admin@innova.mg')).not.toBeInTheDocument();
      expect(screen.getByText('compta@innova.mg')).toBeInTheDocument();
      expect(screen.getByText('compta2@innova.mg')).toBeInTheDocument();
      expect(screen.getByText('rs-comptabilite@innova.mg')).toBeInTheDocument();
      // Aucun résultat : message d'état vide
      await user.clear(filtre);
      await user.type(filtre, 'inexistant-xyz');
      expect(screen.getByText(/Aucun compte ne correspond à « inexistant-xyz »/)).toBeInTheDocument();
      // Filtre vidé : retour à la vue condensée (complémentaires repliés)
      await user.clear(filtre);
      expect(screen.getByText('admin@innova.mg')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Voir les 9 comptes complémentaires/ })).toBeInTheDocument();
    });

    it('confirme le pré-remplissage (role=status) et ramène le focus sur le champ e-mail', async () => {
      const user = await ouvrirBlocComptes();
      await user.click(screen.getByText('admin@innova.mg'));
      expect(screen.getByLabelText('Adresse e-mail')).toHaveValue('admin@innova.mg');
      const statut = screen.getByRole('status');
      expect(statut).toHaveTextContent(/Formulaire pré-rempli avec admin@innova\.mg/);
      expect(screen.getByLabelText('Adresse e-mail')).toHaveFocus();
    });

    it('pré-remplit le formulaire au clic sur un compte de démonstration', async () => {
      const user = await ouvrirBlocComptes();
      await user.click(screen.getByText('admin@innova.mg'));
      expect(screen.getByLabelText('Adresse e-mail')).toHaveValue('admin@innova.mg');
      expect(screen.getByLabelText('Mot de passe')).toHaveValue('InnovA@2026');
    });

    it('pré-remplit le mot de passe externe pour un compte portail', async () => {
      const user = await ouvrirBlocComptes();
      await user.click(screen.getByText('portail.bni@innova.mg'));
      expect(screen.getByLabelText('Adresse e-mail')).toHaveValue('portail.bni@innova.mg');
      expect(screen.getByLabelText('Mot de passe')).toHaveValue('Contact@2026');
    });

    it('copie l’identifiant via le bouton de copie de la carte', async () => {
      const user = await ouvrirBlocComptes();
      const writeText = stubClipboard();
      await user.click(screen.getByRole('button', { name: "Copier l'identifiant admin@innova.mg" }));
      expect(writeText).toHaveBeenCalledWith('admin@innova.mg');
      // Retour visuel « Copié » sur le bouton
      expect(screen.getByRole('button', { name: /Copié/ })).toBeInTheDocument();
    });

    it('copie le mot de passe via le bouton de copie de la carte', async () => {
      const user = await ouvrirBlocComptes();
      const writeText = stubClipboard();
      await user.click(screen.getByRole('button', { name: 'Copier le mot de passe de dg@innova.mg' }));
      expect(writeText).toHaveBeenCalledWith('InnovA@2026');
    });

    it('copie le mot de passe du groupe depuis l’en-tête du groupe', async () => {
      const user = await ouvrirBlocComptes();
      const writeText = stubClipboard();
      await user.click(screen.getByRole('button', { name: /Copier le mot de passe du groupe « Comptes externes/ }));
      expect(writeText).toHaveBeenCalledWith('Contact@2026');
    });
  });

  it('bascule la visibilité du mot de passe (accessible au clavier)', async () => {
    const user = userEvent.setup();
    render(<LoginPage />);
    const pwd = screen.getByLabelText('Mot de passe');
    const toggle = screen.getByRole('button', { name: 'Afficher le mot de passe' });
    expect(pwd).toHaveAttribute('type', 'password');
    await user.click(toggle);
    expect(pwd).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: 'Masquer le mot de passe' })).toBeInTheDocument();
  });

  it('soumet les identifiants à signIn en mode credentials sans redirection serveur', async () => {
    const user = userEvent.setup();
    stubFetch({ session: { user: { role: 'ADMIN' } } });
    mockSignIn.mockResolvedValue({ ok: true, error: null, status: 200, url: '' });
    render(<LoginPage />);
    await user.type(screen.getByLabelText('Adresse e-mail'), 'admin@innova.mg');
    await user.type(screen.getByLabelText('Mot de passe'), 'x');
    await user.click(screen.getByRole('button', { name: 'Se connecter' }));
    await waitFor(() => {
      expect(mockSignIn).toHaveBeenCalledWith(
        'credentials',
        expect.objectContaining({
          email: 'admin@innova.mg',
          redirect: false,
        }),
      );
    });
  });

  it('affiche "Identifiants incorrects" quand les identifiants sont refusés', async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch({ lockout: { locked: false } });
    mockSignIn.mockResolvedValue({ ok: false, error: 'CredentialsSignin', status: 401, url: '' });
    render(<LoginPage />);
    await user.type(screen.getByLabelText('Adresse e-mail'), 'admin@innova.mg');
    await user.type(screen.getByLabelText('Mot de passe'), 'mauvais');
    await user.click(screen.getByRole('button', { name: 'Se connecter' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Identifiants incorrects');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/session/lockout',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('affiche la durée de verrouillage quand le compte est bloqué', async () => {
    const user = userEvent.setup();
    stubFetch({ lockout: { locked: true, remainingMs: 120_000 } });
    mockSignIn.mockResolvedValue({ ok: false, error: 'CredentialsSignin', status: 401, url: '' });
    render(<LoginPage />);
    await user.type(screen.getByLabelText('Adresse e-mail'), 'admin@innova.mg');
    await user.type(screen.getByLabelText('Mot de passe'), 'x');
    await user.click(screen.getByRole('button', { name: 'Se connecter' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Compte temporairement verrouillé');
    expect(alert).toHaveTextContent('2 minutes');
  });

  it("retombe sur le message générique si l'API de verrouillage est indisponible", async () => {
    const user = userEvent.setup();
    stubFetch({ lockout: { ok: false } });
    mockSignIn.mockResolvedValue({ ok: false, error: 'CredentialsSignin', status: 401, url: '' });
    render(<LoginPage />);
    await user.type(screen.getByLabelText('Adresse e-mail'), 'admin@innova.mg');
    await user.type(screen.getByLabelText('Mot de passe'), 'x');
    await user.click(screen.getByRole('button', { name: 'Se connecter' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Identifiants incorrects');
  });

  it('redirige vers /portail pour un rôle externe PORTAIL_CLIENT', async () => {
    const user = userEvent.setup();
    const location = stubLocation();
    stubFetch({ session: { user: { role: 'PORTAIL_CLIENT' } } });
    mockSignIn.mockResolvedValue({ ok: true, error: null, status: 200, url: '' });
    render(<LoginPage />);
    await user.type(screen.getByLabelText('Adresse e-mail'), 'client@externe.mg');
    await user.type(screen.getByLabelText('Mot de passe'), 'x');
    await user.click(screen.getByRole('button', { name: 'Se connecter' }));
    await waitFor(() => {
      expect(location.href).toBe('/portail');
    });
  });

  it('redirige vers /portail pour un rôle externe CONTACT_ENTREPRISE', async () => {
    const user = userEvent.setup();
    const location = stubLocation();
    stubFetch({ session: { user: { role: 'CONTACT_ENTREPRISE' } } });
    mockSignIn.mockResolvedValue({ ok: true, error: null, status: 200, url: '' });
    render(<LoginPage />);
    await user.type(screen.getByLabelText('Adresse e-mail'), 'contact@entreprise.mg');
    await user.type(screen.getByLabelText('Mot de passe'), 'x');
    await user.click(screen.getByRole('button', { name: 'Se connecter' }));
    await waitFor(() => {
      expect(location.href).toBe('/portail');
    });
  });

  it('redirige vers / pour un rôle interne', async () => {
    const user = userEvent.setup();
    const location = stubLocation();
    stubFetch({ session: { user: { role: 'ADMIN' } } });
    mockSignIn.mockResolvedValue({ ok: true, error: null, status: 200, url: '' });
    render(<LoginPage />);
    await user.type(screen.getByLabelText('Adresse e-mail'), 'admin@innova.mg');
    await user.type(screen.getByLabelText('Mot de passe'), 'x');
    await user.click(screen.getByRole('button', { name: 'Se connecter' }));
    await waitFor(() => {
      expect(location.href).toBe('/');
    });
  });
});
