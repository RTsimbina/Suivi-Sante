// ─── test-garde-base.mjs — Tests du garde anti-production (BUG-009/010) ─────
// Exécution : node scripts/test-garde-base.mjs
// Vérifie les fonctions PURES de scripts/garde-base.mjs (variante booléenne —
// les fonctions exit(1) délèguent leur logique à ces prédicats).
// Sortie : 0 si tout passe, 1 sinon.
import {
  memeBasePostgres,
  estCibleRecetteValide,
  estCibleNonProductionValide,
} from './garde-base.mjs';

let echecs = 0;
const cas = (nom, ok) => {
  console.log(`  ${ok ? '✅' : '❌'} ${nom}`);
  if (!ok) echecs++;
};

console.log('🧪 garde-base.mjs — comparaison d\'URI et garde RECETTE\n');

// ── memeBasePostgres ──────────────────────────────────────────────────────
cas('même base, paramètres sslmode différents → true',
  memeBasePostgres(
    'postgresql://user:secret@ep-ref-abc.eu-central-1.aws.neon.tech/recette?sslmode=require',
    'postgres://autre:pwd@ep-ref-abc.eu-central-1.aws.neon.tech/recette?channel_binding=require&connect_timeout=30',
  ) === true);

cas('hôte différent → false',
  memeBasePostgres(
    'postgresql://user:secret@ep-prod-xyz.eu-central-1.aws.neon.tech/recette',
    'postgresql://user:secret@ep-ref-abc.eu-central-1.aws.neon.tech/recette',
  ) === false);

cas('base différente, même hôte → false',
  memeBasePostgres(
    'postgresql://user:secret@ep-ref-abc.eu-central-1.aws.neon.tech/recette',
    'postgresql://user:secret@ep-ref-abc.eu-central-1.aws.neon.tech/demo',
  ) === false);

cas('URI non PostgreSQL (file:) → false',
  memeBasePostgres('file:./dev.db', 'postgresql://u:p@h/db') === false);

cas('URI vide/invalide → false',
  memeBasePostgres('', 'postgresql://u:p@h/db') === false);

cas('hôte Neon poolé vs direct de la MÊME base → true (normalisation -pooler)',
  memeBasePostgres(
    'postgresql://user:secret@ep-ref-abc-pooler.eu-central-1.aws.neon.tech/recette?sslmode=require',
    'postgresql://user:secret@ep-ref-abc.eu-central-1.aws.neon.tech/recette',
  ) === true);

cas('poolé vs poolé (même base) → true',
  memeBasePostgres(
    'postgresql://user:secret@ep-ref-abc-pooler.eu-central-1.aws.neon.tech/recette',
    'postgresql://user:secret@ep-ref-abc-pooler.eu-central-1.aws.neon.tech/recette?connect_timeout=30',
  ) === true);

// ── estCibleRecetteValide ─────────────────────────────────────────────────
const URI_RECETTE = 'postgresql://u:p@ep-ref-abc.neon.tech/recette?sslmode=require';
const URI_PROD = 'postgresql://u:p@ep-prod-xyz.neon.tech/prod?sslmode=require';

cas('acquittement RECETTE + URI valide → true',
  estCibleRecetteValide({ uri: URI_RECETTE, cible: 'RECETTE' }) === true);

cas('sans acquittement CIBLE_PURGE → false',
  estCibleRecetteValide({ uri: URI_RECETTE, cible: '' }) === false);

cas('acquittement autre que RECETTE (ex. PURGE) → false',
  estCibleRecetteValide({ uri: URI_RECETTE, cible: 'PURGE' }) === false);

cas('URI absente → false',
  estCibleRecetteValide({ uri: '', cible: 'RECETTE' }) === false);

cas('URI non PostgreSQL → false',
  estCibleRecetteValide({ uri: 'mysql://u:p@h/db', cible: 'RECETTE' }) === false);

cas('cible identique à la production → false',
  estCibleRecetteValide({ uri: URI_PROD, uriProduction: URI_PROD, cible: 'RECETTE' }) === false);

cas('cible = production avec paramètres d\'URI différents → false',
  estCibleRecetteValide({
    uri: 'postgresql://u:autrepwd@ep-prod-xyz.neon.tech/prod?connect_timeout=30',
    uriProduction: URI_PROD,
    cible: 'RECETTE',
  }) === false);

cas('cible test ≠ production → true',
  estCibleRecetteValide({ uri: URI_RECETTE, uriProduction: URI_PROD, cible: 'RECETTE' }) === true);

cas('cible = production via hôte POOLÉ de la même base → false',
  estCibleRecetteValide({
    uri: 'postgresql://u:p@ep-prod-xyz-pooler.neon.tech/prod?sslmode=require',
    uriProduction: URI_PROD,
    cible: 'RECETTE',
  }) === false);

// ── liste blanche uriRecette (URI inconnue refusée) ───────────────────────

cas('cible = base de recette déclarée → true',
  estCibleRecetteValide({ uri: URI_RECETTE, uriRecette: URI_RECETTE, cible: 'RECETTE' }) === true);

cas('cible = recette déclarée (poolé vs direct) → true',
  estCibleRecetteValide({
    uri: 'postgresql://u:p@ep-ref-abc-pooler.neon.tech/recette',
    uriRecette: URI_RECETTE,
    cible: 'RECETTE',
  }) === true);

cas('URI INCONNUE (ni recette déclarée, ni production) → false',
  estCibleRecetteValide({
    uri: 'postgresql://u:p@ep-inconnu-999.neon.tech/autre',
    uriRecette: URI_RECETTE,
    cible: 'RECETTE',
  }) === false);

cas('URI inconnue + pas d\'URI de recette déclarée → true (rétrocompatible)',
  estCibleRecetteValide({ uri: URI_RECETTE, uriRecette: '', cible: 'RECETTE' }) === true);

// ── estCibleNonProductionValide (seed démo, non destructif) ────────────

cas('seed démo : URI démo valide, sans référence production → true',
  estCibleNonProductionValide({ uri: 'postgresql://u:p@ep-demo.neon.tech/demo' }) === true);

cas('seed démo : URI absente → false',
  estCibleNonProductionValide({ uri: '' }) === false);

cas('seed démo : URI non PostgreSQL → false',
  estCibleNonProductionValide({ uri: 'mysql://u:p@h/db' }) === false);

cas('seed démo : cible = production → false',
  estCibleNonProductionValide({ uri: URI_PROD, uriProduction: URI_PROD }) === false);

cas('seed démo : cible = production via hôte poolé → false',
  estCibleNonProductionValide({
    uri: 'postgresql://u:p@ep-prod-xyz-pooler.neon.tech/prod',
    uriProduction: URI_PROD,
  }) === false);

cas('seed démo : cible démo ≠ production → true',
  estCibleNonProductionValide({ uri: 'postgresql://u:p@ep-demo.neon.tech/demo', uriProduction: URI_PROD }) === true);

console.log(echecs === 0 ? '\n🎉 garde-base : TOUS LES TESTS PASSENT' : `\n❌ ${echecs} test(s) en échec`);
process.exit(echecs === 0 ? 0 : 1);
