/**
 * ─── Module LLM unifié ────────────────────────────────────────────────────────
 *
 * Supporte plusieurs fournisseurs LLM via fetch direct :
 *   - OpenAI-compatible (OpenAI, Groq, Together, etc.)
 *   - Eden AI (api.edenai.run)
 *
 * Le z-ai-web-dev-sdk est utilisé uniquement en dev local (.z-ai-config).
 *
 * Configuration sur Vercel (.env) :
 *   LLM_BASE_URL  = URL de base de l'API
 *   LLM_API_KEY   = votre clé API
 *   LLM_MODEL     = modèle (optionnel)
 *   LLM_PROVIDER  = "openai" (défaut) ou "edenai"
 */

// ─── Cache SDK (dev local uniquement) ─────────────────────────────────────────
let sdkInstance: any = null;
let sdkInitFailed = false;

async function getLocalSDK() {
  if (sdkInstance) return sdkInstance;
  if (sdkInitFailed) return null;

  try {
    const ZAI = (await import('z-ai-web-dev-sdk')).default;
    sdkInstance = await ZAI.create();
    return sdkInstance;
  } catch {
    sdkInitFailed = true;
    return null;
  }
}

// ─── Encadrement technique du service externe (P2 cahier des charges) ────────
//   - TIMEOUT : chaque appel sortant est borné (AbortSignal.timeout) — le bot
//     répond en échec propre au lieu de bloquer une fonction serverless.
//   - QUOTA : compteur DISTRIBUÉ (Redis → Postgres → mémoire) plafonnant le
//     nombre d'appels par jour — une boucle erronée ne peut pas saturer la
//     facture du fournisseur.
//   - LIMITATION DE DÉBIT : fenêtre distribuée par minute (anti-rafales).
//   - JOURNALISATION : chaque appel consigne fournisseur, modèle, statut et
//     durée — JAMAIS le contenu des messages (confidentialité).
import { checkRateLimit, intFromEnv } from '@/lib/rate-limit';

/** Délai maximal d'un appel LLM (ms). */
const TIMEOUT_DEFAUT = 30_000;
/** Appels autorisés par jour (toutes instances confondues). */
const QUOTA_JOURNALIER_DEFAUT = 200;
/** Appels autorisés par minute (toutes instances confondues). */
const DEBIT_MINUTE_DEFAUT = 10;

/** Journalise un appel (fournisseur, modèle, statut, durée — sans contenu). */
function journaliserAppel(provider: string, model: string, statut: 'ok' | 'echec', dureeMs: number): void {
  console.info(`[LLM] appel: provider=${provider} model=${model} statut=${statut} dureeMs=${dureeMs}`);
}

/**
 * Quota quotidien + limitation de débit distribués. Retourne un motif de
 * refus si l'un des deux compteurs est franchi, sinon null.
 */
async function verifierEncadrement(): Promise<string | null> {
  const jour = new Date().toISOString().slice(0, 10);
  const quota = await checkRateLimit({
    key: `llm:quota:global:${jour}`,
    limit: intFromEnv('LLM_QUOTA_JOURNALIER', QUOTA_JOURNALIER_DEFAUT),
    windowSeconds: 86_400,
  });
  if (!quota.allowed) return `quota journalier atteint (${quota.count}/${quota.limit})`;

  const debit = await checkRateLimit({
    key: 'llm:debit:global',
    limit: intFromEnv('LLM_DEBIT_MINUTE', DEBIT_MINUTE_DEFAUT),
    windowSeconds: 60,
  });
  if (!debit.allowed) return `limitation de débit (${debit.count}/${debit.limit} par minute)`;

  return null;
}

// ─── Configuration ────────────────────────────────────────────────────────────
function getConfig() {
  return {
    baseUrl: process.env.LLM_BASE_URL || '',
    apiKey: process.env.LLM_API_KEY || '',
    model: process.env.LLM_MODEL || '',
    provider: (process.env.LLM_PROVIDER || 'openai').toLowerCase(),
  };
}

// ─── Fonction principale ─────────────────────────────────────────────────────

/**
 * Appelle le LLM et retourne le texte de la réponse.
 */
export async function callLLM(
  systemPrompt: string,
  userMessage: string,
  options?: { model?: string }
): Promise<string | null> {
  const { baseUrl, apiKey, model: envModel, provider } = getConfig();
  const model = options?.model || envModel;

  // 0. Essayer le SDK local (z-ai-web-dev-sdk avec .z-ai-config)
  const sdk = await getLocalSDK();
  if (sdk) {
    try {
      const result = await sdk.chat.completions.create({
        model: model || 'glm-4-flash',
        messages: [
          { role: 'assistant', content: systemPrompt },
          { role: 'user', content: userMessage },
        ],
        thinking: { type: 'disabled' },
      });
      const content = result?.choices?.[0]?.message?.content;
      if (content) return content;
    } catch (err) {
      console.error('[LLM] Erreur SDK local:', err instanceof Error ? err.message : err);
    }
  }

  // Vérifier la configuration fetch
  if (!baseUrl || !apiKey) {
    console.error('[LLM] Aucune configuration LLM. Ajoutez LLM_BASE_URL et LLM_API_KEY dans .env');
    return null;
  }

  // Encadrement (quota + débit) AVANT tout appel sortant — échec propre.
  const motifRefus = await verifierEncadrement();
  if (motifRefus) {
    console.warn(`[LLM] Appel refusé : ${motifRefus}`);
    return null;
  }
  const debut = Date.now();

  // 1. Eden AI
  if (provider === 'edenai') {
    const texte = await callEdenAI(baseUrl, apiKey, model || 'openai/gpt-4o-mini', systemPrompt, userMessage);
    journaliserAppel('edenai', model || 'openai/gpt-4o-mini', texte ? 'ok' : 'echec', Date.now() - debut);
    return texte;
  }

  // 2. OpenAI-compatible (défaut)
  const texte = await callOpenAICompatible(baseUrl, apiKey, model || 'gpt-4o-mini', systemPrompt, userMessage);
  journaliserAppel('openai', model || 'gpt-4o-mini', texte ? 'ok' : 'echec', Date.now() - debut);
  return texte;
}

// ─── OpenAI-compatible fetch ─────────────────────────────────────────────────
async function callOpenAICompatible(
  baseUrl: string,
  apiKey: string,
  model: string,
  systemPrompt: string,
  userMessage: string,
): Promise<string | null> {
  // Si l'URL se termine par /v1, on construit /chat/completions
  // Sinon on utilise l'URL telle quelle
  const url = baseUrl.replace(/\/+$/, '') + '/chat/completions';

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      signal: AbortSignal.timeout(intFromEnv('LLM_TIMEOUT_MS', TIMEOUT_DEFAUT)),
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userMessage },
        ],
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      console.error('[LLM] Erreur API OpenAI-compatible:', res.status, errText);
      return null;
    }

    const data = await res.json();
    return data?.choices?.[0]?.message?.content || null;
  } catch (err) {
    console.error('[LLM] Erreur fetch OpenAI-compatible:', err instanceof Error ? err.message : err);
    return null;
  }
}

// ─── Eden AI fetch ───────────────────────────────────────────────────────────
async function callEdenAI(
  baseUrl: string,
  apiKey: string,
  model: string,
  systemPrompt: string,
  userMessage: string,
): Promise<string | null> {
  // model format: "provider/model" (ex: "openai/gpt-4o-mini")
  const [provider, ...modelParts] = model.split('/');
  const modelName = modelParts.join('/') || 'gpt-4o-mini';

  const url = baseUrl.replace(/\/+$/, '') + '/v2/ai/text/chat';

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      signal: AbortSignal.timeout(intFromEnv('LLM_TIMEOUT_MS', TIMEOUT_DEFAUT)),
      body: JSON.stringify({
        response_as_dict: true,
        attributes_as_list: false,
        show_original_response: false,
        providers: provider,
        text: userMessage,
        chatbot_global_action: systemPrompt,
        model: modelName,
        temperature: 0.7,
        max_tokens: 1024,
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      console.error('[LLM] Erreur API Eden AI:', res.status, errText);
      return null;
    }

    const data = await res.json();

    // Réponse Eden AI : { "openai": { "status": "success", "generated_text": "..." } }
    const providerResult = data?.[provider];
    if (providerResult?.status === 'success' && providerResult?.generated_text) {
      return providerResult.generated_text;
    }

    console.error('[LLM] Réponse Eden AI inattendue:', JSON.stringify(data).slice(0, 300));
    return null;
  } catch (err) {
    console.error('[LLM] Erreur fetch Eden AI:', err instanceof Error ? err.message : err);
    return null;
  }
}

// Purge code mort : verifierLLM supprimé (jamais référencé hors de ce module).