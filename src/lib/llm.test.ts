/**
 * Durcissement du LLM conversationnel (P2 cahier des charges) :
 *   - quota quotidien distribué → échec propre (null) sans appel sortant ;
 *   - limitation de débit par minute → échec propre sans appel sortant ;
 *   - chaque requête sortante est bornée par un signal d'annulation (timeout) ;
 *   - chaque appel est journalisé (fournisseur, modèle, statut, durée) sans
 *     jamais journaliser le contenu des messages.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { checkRateLimit, modelesLlm } = vi.hoisted(() => {
  // checkRateLimit : distingué par clé (quota journalier vs débit minute).
  const reponses = new Map<string, { allowed: boolean; count: number; limit: number; resetSeconds: number }>();
  const checkRateLimit = vi.fn(async ({ key }: { key: string }) => {
    const r = reponses.get(key.startsWith('llm:quota') ? 'quota' : 'debit');
    return r ?? { allowed: true, count: 1, limit: 10, resetSeconds: 60 };
  });
  return { checkRateLimit, modelesLlm: reponses };
});

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit,
  intFromEnv: vi.fn((_nom: string, defaut: number) => defaut),
}));

// Aucun SDK local en test : le flux passe par les fournisseurs HTTP.
vi.mock('z-ai-web-dev-sdk', () => ({
  default: {
    create: vi.fn(async () => {
      throw new Error('SDK indisponible en test');
    }),
  },
}));

import { callLLM } from './llm';

const fetchMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  modelesLlm.clear();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  // Configuration complète : le flux atteint l'encadrement puis l'appel sortant.
  vi.stubEnv('LLM_BASE_URL', 'https://llm.example.com/v1');
  vi.stubEnv('LLM_API_KEY', 'cle-de-test');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function reponseOk() {
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'réponse' } }] }), text: async () => '' };
}

describe('Encadrement du LLM (P2)', () => {
  it('quota journalier atteint → null, AUCUN appel sortant, avertissement journalisé', async () => {
    modelesLlm.set('quota', { allowed: false, count: 201, limit: 200, resetSeconds: 3600 });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const res = await callLLM('sys', 'message utilisateur');

    expect(res).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('quota journalier'));
    warn.mockRestore();
  });

  it('limitation de débit franchie → null, AUCUN appel sortant', async () => {
    modelesLlm.set('debit', { allowed: false, count: 11, limit: 10, resetSeconds: 60 });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const res = await callLLM('sys', 'message utilisateur');

    expect(res).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('limitation de débit'));
    warn.mockRestore();
  });

  it('appel autorisé → fetch borné par un signal (timeout) et journalisé statut=ok', async () => {
    fetchMock.mockResolvedValue(reponseOk());
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = await callLLM('sys', 'message utilisateur');

    expect(res).toBe('réponse');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const options = fetchMock.mock.calls[0][1] as RequestInit;
    expect(options.signal).toBeDefined(); // AbortSignal.timeout posé
    expect(info).toHaveBeenCalledWith(expect.stringContaining('statut=ok'));
    expect(info).toHaveBeenCalledWith(expect.stringContaining('provider=openai'));
    // Le contenu des messages n'est JAMAIS journalisé
    for (const appel of info.mock.calls) {
      expect(String(appel[0])).not.toContain('message utilisateur');
    }
    err.mockRestore();
    info.mockRestore();
  });

  it('échec de l\u2019appel sortant → null, journalisé statut=echec', async () => {
    fetchMock.mockRejectedValue(new Error('réseau indisponible'));
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = await callLLM('sys', 'message utilisateur');

    expect(res).toBeNull();
    expect(info).toHaveBeenCalledWith(expect.stringContaining('statut=echec'));
    err.mockRestore();
    info.mockRestore();
  });
});
