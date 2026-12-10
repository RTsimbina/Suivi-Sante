// @vitest-environment jsdom
/**
 * Tests du dialog de création / rectification des barèmes (service
 * technique) : préremplissage depuis une version existante, soumission
 * POST /api/baremes (versionnage daté), refus en cas de chevauchement (409).
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import BaremeDialog from './bareme-dialog';
import type { BaremeDetail } from './types';

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  window.HTMLElement.prototype.hasPointerCapture = () => false;
  window.HTMLElement.prototype.setPointerCapture = vi.fn();
  window.HTMLElement.prototype.releasePointerCapture = vi.fn();
  if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    } as unknown as typeof ResizeObserver;
  }
});

afterEach(() => vi.unstubAllGlobals());

const BAREME_EXISTANT: BaremeDetail = {
  id: 'b1',
  prestation: 'CONSULTATION_SIMPLE',
  tauxCouverture: 80,
  plafond: 1000000,
  active: true,
  version: 2,
  valideDu: '2026-01-01T00:00:00.000Z',
  valideAu: null,
};

function comboboxAvec(valeur: string): HTMLElement {
  const sel = screen.getAllByRole('combobox').find((s) => s.querySelector(`option[value="${valeur}"]`));
  if (!sel) throw new Error(`Select introuvable pour l'option ${valeur}`);
  return sel;
}

function stubPost(reponse: { status: number; body: unknown }) {
  const post = vi.fn((_url: string, _init?: RequestInit) =>
    Promise.resolve({ ok: reponse.status < 400, status: reponse.status, json: () => Promise.resolve(reponse.body) })
  );
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    if (String(url) === '/api/baremes' && init?.method === 'POST') return post(url, init);
    return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
  }));
  return { post };
}

describe('BaremeDialog — création d\u2019un nouveau barème', () => {
  it('envoie la nouvelle version au serveur (POST /api/baremes) et recharge', async () => {
    const { post } = stubPost({ status: 200, body: { bareme: { version: 1 } } });
    const onEnregistre = vi.fn();
    const user = userEvent.setup();
    render(
      <BaremeDialog open onOpenChange={() => {}} societeId="soc-1" bareme={null} onEnregistre={onEnregistre} />
    );

    await user.selectOptions(comboboxAvec('CONSULTATION_SIMPLE'), 'CONSULTATION_SIMPLE');
    await user.type(screen.getByPlaceholderText('80'), '80');
    await user.type(screen.getByPlaceholderText('1000000'), '1000000');
    await user.click(screen.getByRole('button', { name: 'Créer le barème' }));

    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    const body = JSON.parse(String(post.mock.calls[0]?.[1]?.body ?? '{}'));
    expect(body.societeId).toBe('soc-1');
    expect(body.prestation).toBe('CONSULTATION_SIMPLE');
    expect(body.tauxCouverture).toBe(80);
    expect(body.plafond).toBe(1000000);
    expect(body.motif).toBeUndefined();
    expect(onEnregistre).toHaveBeenCalledTimes(1);
  });
});

describe('BaremeDialog — rectification d\u2019un barème existant', () => {
  it('préremplit la version existante et envoie un motif de rectification', async () => {
    const { post } = stubPost({ status: 200, body: { bareme: { version: 3 } } });
    const onEnregistre = vi.fn();
    const user = userEvent.setup();
    render(
      <BaremeDialog open onOpenChange={() => {}} societeId="soc-1" bareme={BAREME_EXISTANT} onEnregistre={onEnregistre} />
    );

    // Préremplissage depuis la version courante
    expect(screen.getByDisplayValue('80')).toBeInTheDocument();
    expect(screen.getByDisplayValue('1000000')).toBeInTheDocument();
    expect(screen.getByText(/Rectifier le barème — CONSULTATION_SIMPLE \(v2\)/)).toBeInTheDocument();

    // Le service technique rectifie le taux → nouvelle version
    await user.clear(screen.getByDisplayValue('80'));
    await user.type(screen.getByPlaceholderText('80'), '85');
    await user.click(screen.getByRole('button', { name: 'Rectifier' }));

    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    const body = JSON.parse(String(post.mock.calls[0]?.[1]?.body ?? '{}'));
    expect(body.tauxCouverture).toBe(85);
    expect(body.motif).toContain('Rectification du barème CONSULTATION_SIMPLE (v2)');
    expect(onEnregistre).toHaveBeenCalledTimes(1);
  });

  it('ne recharge pas en cas de chevauchement (409) — aucune écriture', async () => {
    const { post } = stubPost({
      status: 409,
      body: { erreur: 'Chevauchement', versionsEnConflit: [{ version: 2 }] },
    });
    const onEnregistre = vi.fn();
    const user = userEvent.setup();
    render(
      <BaremeDialog open onOpenChange={() => {}} societeId="soc-1" bareme={BAREME_EXISTANT} onEnregistre={onEnregistre} />
    );

    await user.click(screen.getByRole('button', { name: 'Rectifier' }));
    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(onEnregistre).not.toHaveBeenCalled();
  });
});
