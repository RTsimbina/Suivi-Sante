/**
 * neon-diag.mjs — Diagnostic complet Neon côté GitHub Actions.
 * Lit NEON_API_KEY, NEON_PROJECT_ID et DATABASE_URL depuis l'environnement.
 * N'affiche JAMAIS de secret (URI/mot de passe masqués, tests → OK/ÉCHEC).
 *
 *  1. Liste tous les projets accessibles à la clé API.
 *  2. Pour chaque projet : endpoints (host, branche, état du compute),
 *     avec marquage explicite de l'endpoint cible du secret DATABASE_URL.
 *  3. Rôle propriétaire de la branche par défaut (updated_at = dernière
 *     rotation de mot de passe).
 *  4. Tests SQL réels : URI du secret en DIRECT et en POOLED (hôte corrigé),
 *     + test du nouveau mot de passe contre les endpoints du projet référencé
 *     par NEON_PROJECT_ID.
 */
// Résumé dans les annotations GitHub : tout ce que le script affiche est aussi
// restitué dans une annotation « Diagnostic Neon » (lisible sans ouvrir les journaux).
// Le script n'affiche jamais de secret (URI masquées) : le résumé n'en contient donc pas.
const _tampon = [];
for (const niveau of ['log', 'error']) {
  const orig = console[niveau].bind(console);
  console[niveau] = (...a) => { _tampon.push(a.map(String).join(' ')); orig(...a); };
}
process.on('exit', () => {
  const texte = _tampon.join('\n').slice(-3500);
  const encode = texte.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  process.stdout.write(`::notice title=Diagnostic Neon::${encode}\n`);
});

const API = 'https://console.neon.tech/api/v2';
const KEY = process.env.NEON_API_KEY || '';
const PROJECT_REF = process.env.NEON_PROJECT_ID || '';
const DB_URL = process.env.DATABASE_URL || '';

const h = { Authorization: `Bearer ${KEY}`, 'User-Agent': 'neon-diag' };
const get = async (p) => {
  const r = await fetch(`${API}${p}`, { headers: h });
  if (!r.ok) throw new Error(`${p} → HTTP ${r.status} ${await r.text()}`);
  return r.json();
};

const urlsplit = (u) => new URL(u);
const masque = (u) => {
  try { const x = urlsplit(u); return `${x.protocol}//${x.username}:***@${x.hostname}${x.port ? ':' + x.port : ''}${x.pathname}`; }
  catch { return '(uri illisible)'; }
};

const run = async (label, cmd, { env = {}, timeoutMs = 40000 } = {}) => {
  const { execFileSync } = await import('node:child_process');
  try {
    const out = execFileSync('bash', ['-lc', cmd], { env: { ...process.env, ...env }, timeout: timeoutMs, encoding: 'utf8' });
    console.log(`  ${label}: OK`);
    if (out.trim()) console.log(out.trim().split('\n').map((l) => `    ${l}`).join('\n'));
    return true;
  } catch (e) {
    console.log(`  ${label}: ÉCHEC`);
    const msg = String(e.stdout || e.message || '').split('\n').filter((l) => l.trim() && !l.includes('***')).slice(0, 4);
    if (msg.length) console.log(msg.map((l) => `    ${l}`).join('\n'));
    return false;
  }
};

try {
  let hostSecret = '';
  if (DB_URL) { try { hostSecret = urlsplit(DB_URL).hostname; } catch {} }
  // État des sections API : exécutées avec succès (apiOk) ou raison explicite
  // de l'absence (clé manquante / rejetée) — jamais de valeur de secret dans
  // ces messages.
  let apiOk = false;
  let motifApi = '';
  let cibleTrouvee = null; // projet qui porte l'endpoint du secret DATABASE_URL

  if (!KEY) {
    // Dégradation gracieuse : sans clé API, le diagnostic reste utile (tests
    // SQL ci-dessous sur l'URI du secret) au lieu d'échouer brutalement en
    // 401 sur le premier appel. La vérification côté API (projets, endpoints,
    // rôle propriétaire, appartenance du projet NEON_PROJECT_ID) est sautée
    // avec un message explicite et actionnable.
    motifApi = 'NEON_API_KEY absente';
    console.log('══ NEON_API_KEY absente — sections API sautées (projets, endpoints, rôles).');
    console.log('   Pour vérifier aussi le projet référencé par NEON_PROJECT_ID (appartenance');
    console.log("   de l'endpoint du secret, rôle propriétaire), définir le secret NEON_API_KEY.");
  } else {
    try {
      // 1. Tous les projets
      const { projects } = await get('/projects');
      console.log('══ Projets accessibles à cette clé API:');
      for (const p of projects) console.log(`  - id=${p.id} nom="${p.name}" créé=${p.created_at} branche_défaut=${p.default_branch_id || '?'}`);

      // 2. Endpoints par projet
      for (const p of projects) {
        const { endpoints } = await get(`/projects/${p.id}/endpoints`);
        console.log(`\n══ Endpoints du projet ${p.id} (${p.name}):`);
        for (const e of endpoints) {
          const marque = hostSecret && e.host === hostSecret ? '  ← ← ← CIBLE DU SECRET DATABASE_URL' : '';
          if (hostSecret && e.host === hostSecret) cibleTrouvee = p.id;
          console.log(`  - ${e.id} host=${e.host} branche=${e.branch_id}${marque}`);
        }
      }
      if (hostSecret && !cibleTrouvee) {
        console.log(`\n⚠️  L'hôte du secret (${hostSecret}) n'appartient à AUCUN projet accessible à cette clé API.`);
      }

      // 3. Rôle propriétaire (branche par défaut de chaque projet)
      for (const p of projects) {
        const bid = p.default_branch_id || p.branch_id;
        if (!bid) continue;
        try {
          const roles = await get(`/projects/${p.id}/branches/${bid}/roles`);
          const owner = roles.roles.find((r) => r.name === 'neondb_owner') || roles.roles[0];
          if (owner) console.log(`\n══ Rôle « ${owner.name} » du projet ${p.id}: updated_at=${owner.updated_at} protected=${owner.protected}`);
        } catch (e) { console.log(`  (rôles illisibles pour ${p.id}: ${e.message})`); }
      }
      apiOk = true;
    } catch (e) {
      // Clé présente mais rejetée (401/403) : dégradation gracieuse ici aussi —
      // les tests SQL restent exécutés, l'anomalie d'authentification est
      // signalée explicitement. Les autres erreurs API restent fatales.
      if (/HTTP 40[13]\b/.test(e.message)) {
        motifApi = "NEON_API_KEY présente mais rejetée par l'API Neon (authentification)";
        console.log('⚠️  ' + motifApi + '.');
        // Diagnostic du format du secret SANS le révéler (longueur, préfixe,
        // espaces) : suffit à distinguer une clé tronquée, une valeur erronée
        // (mot de passe de base, identifiant…) ou une clé bien formée mais
        // révoquée / émise par un autre compte.
        console.log(`   Format du secret (sans le révéler) : longueur=${KEY.length} · préfixe « napi_ » ${KEY.startsWith('napi_') ? 'présent' : 'ABSENT'} · espaces/sauts de ligne ${/\s/.test(KEY) ? 'DÉTECTÉS' : 'aucun'}`);
        if (!KEY.startsWith('napi_')) {
          console.log("   → La valeur ne ressemble pas à une clé API Neon (elles commencent par « napi_ ») : vérifier que le secret contient bien la CLÉ API (console.neon.tech → profil → API keys), pas un mot de passe de base ni un autre identifiant.");
        }
        if (/\s/.test(KEY)) {
          console.log('   → Espaces ou sauts de ligne dans la valeur : recoller la clé sans aucun espace ni retour à la ligne.');
        }
        if (KEY.startsWith('napi_') && KEY.length < 40) {
          console.log('   → Longueur inhabituellement faible : clé probablement TRONQUÉE lors de la copie (les clés font ~60 caractères) — recopier la clé complète.');
        }
        if (KEY.startsWith('napi_') && KEY.length >= 40 && !/\s/.test(KEY)) {
          console.log("   → Format plausible mais refusé : créer une NOUVELLE clé API dans la console du COMPTE qui possède le projet (une clé révoquée, expirée ou émise par un autre compte produit exactement cette erreur), puis mettre à jour le secret GitHub NEON_API_KEY.");
        }
        console.log('   Section API sautée ; les tests SQL continuent ci-dessous.');
      } else {
        throw e;
      }
    }
  }

  // 4. Tests SQL réels
  if (!DB_URL) { console.log('\n(secret DATABASE_URL absent — tests SQL ignorés)'); process.exit(0); }
  const PGBIN = 'pg_isready -d';
  console.log('\n══ Tests SQL (URI du secret):');
  await run('DIRECT (URI telle quelle)', `${PGBIN} "$DATABASE_URL" --timeout=25`);

  const u = urlsplit(DB_URL);
  const pooledHost = u.hostname.includes('-pooler')
    ? u.hostname
    : u.hostname.replace(/^([^.]+)\./, '$1-pooler.');
  const uriPooled = `${u.protocol}//${u.username}:${encodeURIComponent(decodeURIComponent(u.password))}@${pooledHost}:${u.port || 5432}${u.pathname}${u.search || '?sslmode=require'}`;
  await run('POOLED (hôte corrigé)', `${PGBIN} "$URI_POOLED" --timeout=25`, { env: { URI_POOLED: uriPooled } });

  // Verdict sur la cohérence du projet référencé par NEON_PROJECT_ID
  // (jamais de valeur affichée : le secret est masqué par Actions).
  if (apiOk && PROJECT_REF) {
    if (cibleTrouvee === PROJECT_REF) {
      console.log('\n✅ NEON_PROJECT_ID : le projet référencé porte bien l\'endpoint du secret DATABASE_URL.');
    } else if (cibleTrouvee) {
      console.log('\n⚠️  NEON_PROJECT_ID ne désigne PAS le projet qui porte l\'endpoint du secret DATABASE_URL (hôte trouvé sur un AUTRE projet) : corriger le secret.');
    } else if (hostSecret) {
      console.log('\n⚠️  Aucun projet accessible ne porte l\'hôte du secret DATABASE_URL.');
    }
  }

  // Test du mot de passe du secret contre les endpoints du projet référencé
  // par NEON_PROJECT_ID (nécessite une clé API acceptée — sauté avec rappel
  // sinon). La valeur de NEON_PROJECT_ID n'est jamais affichée (secret).
  if (PROJECT_REF && apiOk) {
    try {
      const { endpoints } = await get(`/projects/${PROJECT_REF}/endpoints`);
      for (const e of endpoints) {
        if (e.host === hostSecret) continue; // déjà testé
        const uriAlt = `${u.protocol}//${u.username}:${encodeURIComponent(decodeURIComponent(u.password))}@${e.host}:${u.port || 5432}${u.pathname}${u.search || '?sslmode=require'}`;
        await run(`SECRET vs endpoint du projet référencé (${e.id})`, `psql "$URI_ALT" -t -c "SELECT 'CONNECTE ' || current_database();"`, { env: { URI_ALT: uriAlt }, timeoutMs: 45000 });
      }
    } catch (e) {
      if (/HTTP 404\b/.test(e.message)) {
        console.log('⚠️  Projet référencé par NEON_PROJECT_ID INTROUVABLE (HTTP 404) :');
        console.log('   la valeur du secret ne correspond à aucun projet accessible par');
        console.log("   cette clé API — vérifier l'ID dans l'URL console.neon.tech/app/projects/<id>.");
      } else {
        console.log(`  (endpoints du projet référencé illisibles: ${e.message})`);
      }
    }
  } else if (PROJECT_REF && motifApi) {
    console.log(`  (vérification croisée SECRET vs endpoints du projet référencé impossible — ${motifApi})`);
  }
} catch (e) {
  console.error('DIAGNOSTIC EN ÉCHEC:', e.message);
  process.exit(1);
}
