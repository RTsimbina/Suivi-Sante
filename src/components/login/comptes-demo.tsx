'use client';

/**
 * Comptes de démonstration — page de connexion.
 * ────────────────────────────────────────────────────────────────────────────
 * SOURCE DE VÉRITÉ : le catalogue src/lib/comptes-demo.ts (COMPTES_DEMO), le
 * même que le seed (prisma/seed-demo.ts) et la documentation — l'affichage ne
 * peut plus diverger des comptes réellement créés (aucune liste en dur ici).
 *
 * PRÉSENTATION :
 *   - comptes regroupés par catégorie (INTERNE / EXTERNE) puis par RÔLE
 *     (ordre d'affichage stable, libellés du référentiel ROLE_LABELS) ;
 *   - badge coloré par rôle (palette claire/sombre) pour balayer la liste
 *     d'un coup d'œil, point de couleur assorti sur chaque sous-titre ;
 *   - carte = identité (initiales, nom, e-mail) + badge + actions de copie ;
 *     le détail service/usage reste en infobulle sur la carte ;
 *   - champ de filtre (nom, e-mail, rôle, service) pour s'y retrouver parmi
 *     la trentaine de comptes, avec compteur de correspondances.
 *
 * GARDE D'ENVIRONNEMENT : le bloc (identifiants + mots de passe de test +
 * boutons de copie) ne s'affiche QUE si NEXT_PUBLIC_ENV_DEMO=OUI — variable
 * de build définie uniquement sur les environnements de démonstration /
 * recette. Sur tout autre environnement (production) le bloc ne rend rien :
 * aucun identifiant ni mot de passe n'est affiché.
 *
 * Mots de passe : mêmes valeurs que prisma/seed-demo.ts (PWD_INTERNE /
 * PWD_EXTERNE) et scripts/reset_seed.mjs — réservés aux environnements de
 * développement / test, posés à la CRÉATION des comptes par le seed.
 */
import { useState } from 'react';
import { Check, ChevronDown, Copy, Search, X } from 'lucide-react';
import { COMPTES_DEMO, type CompteDemo } from '@/lib/comptes-demo';
import { ROLE_LABELS } from '@/lib/referentiels';
import { Input } from '@/components/ui/input';

/** Mots de passe de démonstration par catégorie (voir en-tête). */
const MOT_DE_PASSE_DEMO: Record<CompteDemo['categorie'], string> = {
  INTERNE: 'SuiviSante@2026',
  EXTERNE: 'Contact@2026',
};

const GROUPES_DEMO: { cle: CompteDemo['categorie']; titre: string }[] = [
  { cle: 'INTERNE', titre: 'Comptes internes (personnel de la caisse)' },
  { cle: 'EXTERNE', titre: 'Comptes externes (entreprises, assurés & prestataires)' },
];

/** Ordre d'affichage des sous-groupes par rôle, dans chaque catégorie. */
const ORDRE_ROLES_PAR_CATEGORIE: Record<CompteDemo['categorie'], CompteDemo['role'][]> = {
  INTERNE: [
    'ADMINISTRATEUR',
    'DIRECTION_GENERALE',
    'RESPONSABLE_SERVICE',
    'ACCUEIL',
    'TECHNIQUE',
    'COMPTABILITE',
    'SANTE',
  ],
  EXTERNE: ['CONTACT_ENTREPRISE', 'PORTAIL_CLIENT', 'PRESTATAIRE'],
};

/** Badge coloré par rôle — palette claire/sombre (identique aux conventions de la plateforme). */
const BADGE_ROLE: Record<string, string> = {
  ADMINISTRATEUR: 'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/40 dark:text-violet-300 dark:border-violet-800',
  DIRECTION_GENERALE: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800',
  RESPONSABLE_SERVICE: 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/40 dark:text-teal-300 dark:border-teal-800',
  ACCUEIL: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800',
  TECHNIQUE: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800',
  COMPTABILITE: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800',
  SANTE: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800',
  CONTACT_ENTREPRISE: 'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-800',
  PORTAIL_CLIENT: 'bg-cyan-50 text-cyan-700 border-cyan-200 dark:bg-cyan-950/40 dark:text-cyan-300 dark:border-cyan-800',
  PRESTATAIRE: 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200 dark:bg-fuchsia-950/40 dark:text-fuchsia-300 dark:border-fuchsia-800',
};

/** Point de couleur plein des sous-titres — même teinte que le badge du rôle. */
const POINT_ROLE: Record<string, string> = {
  ADMINISTRATEUR: 'bg-violet-400',
  DIRECTION_GENERALE: 'bg-indigo-400',
  RESPONSABLE_SERVICE: 'bg-teal-400',
  ACCUEIL: 'bg-sky-400',
  TECHNIQUE: 'bg-amber-400',
  COMPTABILITE: 'bg-emerald-400',
  SANTE: 'bg-rose-400',
  CONTACT_ENTREPRISE: 'bg-orange-400',
  PORTAIL_CLIENT: 'bg-cyan-400',
  PRESTATAIRE: 'bg-fuchsia-400',
};

/** Libellé de rôle + précision de service pour les responsables de service. */
const SERVICE_RS: Record<string, string> = {
  ACCUEIL: 'Accueil',
  TECHNIQUE: 'Technique',
  COMPTABILITE: 'Comptabilité',
  CONTROLE_MEDICAL: 'Contrôle médical',
};

function libelleRole(compte: CompteDemo): string {
  const base = ROLE_LABELS[compte.role] ?? compte.role;
  if (compte.role === 'RESPONSABLE_SERVICE' && compte.serviceResponsable) {
    return `${base} · ${SERVICE_RS[compte.serviceResponsable] ?? compte.serviceResponsable}`;
  }
  return base;
}

/** Initiales de l'avatar (2 premières lettres, préfixe « Dr. » ignoré). */
function initiales(nom: string): string {
  return nom
    .replace(/^Dr\.\s*/i, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((mot) => mot[0])
    .join('')
    .toUpperCase();
}

/** Copie robuste : Clipboard API, avec repli execCommand (contexte non sécurisé). */
async function copierTexte(valeur: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(valeur);
      return true;
    }
  } catch {
    // Clipboard API refusée/indisponible — tentative de repli ci-dessous.
  }
  try {
    const zone = document.createElement('textarea');
    zone.value = valeur;
    zone.setAttribute('readonly', '');
    zone.style.position = 'fixed';
    zone.style.opacity = '0';
    document.body.appendChild(zone);
    zone.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(zone);
    return ok;
  } catch {
    return false;
  }
}

/** Bouton de copie avec retour visuel « Copié » (2 s). */
function BoutonCopier({ valeur, libelle, compact }: { valeur: string; libelle: string; compact?: boolean }) {
  const [copie, setCopie] = useState(false);

  async function gererCopie() {
    if (await copierTexte(valeur)) {
      setCopie(true);
      setTimeout(() => setCopie(false), 2000);
    }
  }

  return (
    <button
      type="button"
      onClick={gererCopie}
      aria-label={copie ? `Copié — ${libelle}` : libelle}
      title={copie ? 'Copié !' : 'Copier'}
      className={`flex shrink-0 items-center justify-center rounded-full text-suivi-ink-soft transition-colors hover:text-suivi-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-suivi-brand dark:focus-visible:outline-suivi-brand-clair ${
        compact ? 'h-8 w-8' : 'h-6 w-6'
      }`}
    >
      {copie ? (
        <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
      ) : (
        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
      )}
    </button>
  );
}

/** Carte d'un compte : identité (initiales, nom, e-mail) + badge de rôle + copies. */
function CarteCompte({
  compte,
  onPrefill,
}: {
  compte: CompteDemo;
  onPrefill: (email: string, password: string) => void;
}) {
  const mdpCompte = MOT_DE_PASSE_DEMO[compte.categorie];
  const libelle = libelleRole(compte);
  return (
    <div className="flex items-center justify-between gap-1 rounded-lg border border-border bg-card transition-colors hover:border-suivi-brand/50 has-[button:active]:border-suivi-brand focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-suivi-brand dark:focus-within:outline-suivi-brand-clair">
      {/* Zone cliquable principale : pré-remplit le formulaire */}
      <button
        type="button"
        onClick={() => onPrefill(compte.email, mdpCompte)}
        title={`${compte.nom} — ${compte.service}. ${compte.usage}. Cliquez pour pré-remplir le formulaire.`}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:border-suivi-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-suivi-brand dark:focus-visible:outline-suivi-brand-clair"
      >
        <span
          aria-hidden="true"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-semibold text-suivi-ink-soft"
        >
          {initiales(compte.nom)}
        </span>
        <span className="min-w-0">
          <span className="block truncate text-xs font-medium">{compte.nom}</span>
          <span className="block truncate font-mono text-[11px] text-suivi-ink-soft">
            {compte.email}
          </span>
        </span>
      </button>
      {/* Badge + boutons de copie — frères du bouton de pré-remplissage
          (jamais imbriqués : un <button> ne peut pas en contenir un autre) */}
      <span className="flex shrink-0 flex-col items-center gap-0.5 pr-1.5">
        <span
          title={libelle}
          className={`max-w-[120px] truncate rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
            BADGE_ROLE[compte.role] ?? 'bg-muted text-suivi-ink-soft border-border'
          }`}
        >
          {libelle}
        </span>
        <span className="flex">
          <BoutonCopier valeur={compte.email} libelle={`Copier l'identifiant ${compte.email}`} compact />
          <BoutonCopier valeur={mdpCompte} libelle={`Copier le mot de passe de ${compte.email}`} compact />
        </span>
      </span>
    </div>
  );
}

export function ComptesDemo({
  onPrefill,
}: {
  onPrefill: (email: string, password: string) => void;
}) {
  // Filtre de recherche (nom, e-mail, rôle, service) — déclaré AVANT le garde
  // d'environnement pour garder un ordre d'appels stable entre les rendus.
  const [filtre, setFiltre] = useState('');

  // Garde d'environnement : lu AU RENDU (inliné statiquement à la build par
  // Next.js — la condition devient constante dans le bundle de production).
  // Hors démonstration : aucun rendu, aucun identifiant affiché.
  const envDemo = process.env.NEXT_PUBLIC_ENV_DEMO === 'OUI';
  if (!envDemo || COMPTES_DEMO.length === 0) return null;

  const q = filtre.trim().toLowerCase();
  const correspond = (c: CompteDemo) =>
    !q || [c.email, c.nom, c.service, libelleRole(c)].some((v) => v.toLowerCase().includes(q));
  const visibles = COMPTES_DEMO.filter(correspond).length;

  return (
    // <details> ouvert par défaut : les comptes sont directement visibles
    // (le contenu reste repliable, donc les tests et le clavier passent).
    <details open className="group mt-4 rounded-2xl border border-dashed border-border bg-card">
      <summary className="flex min-h-11 cursor-pointer select-none list-none items-center justify-center gap-2 rounded-2xl px-4 text-xs font-medium text-suivi-ink-soft transition-colors hover:text-suivi-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-suivi-brand dark:focus-visible:outline-suivi-brand-clair [&::-webkit-details-marker]:hidden">
        {`Comptes de démonstration (${COMPTES_DEMO.length})`}
        <ChevronDown
          className="h-3.5 w-3.5 transition-transform group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>
      <div className="border-t border-dashed border-border p-4">
        {/* Filtre de recherche */}
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-suivi-ink-soft"
            aria-hidden="true"
          />
          <Input
            type="text"
            value={filtre}
            onChange={(e) => setFiltre(e.target.value)}
            placeholder="Filtrer par nom, e-mail, rôle ou service…"
            aria-label="Filtrer les comptes de démonstration"
            className="h-9 rounded-lg pl-9 pr-8 text-xs"
          />
          {filtre && (
            <button
              type="button"
              onClick={() => setFiltre('')}
              aria-label="Effacer le filtre"
              className="absolute right-1 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-suivi-ink-soft transition-colors hover:text-suivi-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-suivi-brand dark:focus-visible:outline-suivi-brand-clair"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
        {q && (
          <p role="status" className="mt-1.5 text-[11px] text-suivi-ink-soft">
            {visibles} compte{visibles > 1 ? 's' : ''} sur {COMPTES_DEMO.length} correspondent au filtre.
          </p>
        )}

        <div className="mt-3 space-y-4">
          {GROUPES_DEMO.map((groupe) => {
            const comptes = COMPTES_DEMO.filter((c) => c.categorie === groupe.cle && correspond(c));
            const mdp = MOT_DE_PASSE_DEMO[groupe.cle];
            if (comptes.length === 0) return null;
            return (
              <section key={groupe.cle} className="space-y-2">
                {/* En-tête de catégorie + mot de passe partagé du groupe */}
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg bg-muted/60 px-3 py-2">
                  <p className="text-xs font-semibold">{groupe.titre}</p>
                  <p className="flex items-center gap-1.5 text-[11px] text-suivi-ink-soft">
                    mot de passe :{' '}
                    <code className="rounded bg-card px-1.5 py-0.5 font-mono">{mdp}</code>
                    <BoutonCopier
                      valeur={mdp}
                      libelle={`Copier le mot de passe du groupe « ${groupe.titre} »`}
                    />
                  </p>
                </div>
                {/* Sous-groupes par rôle (ordre stable, libellés du référentiel) */}
                {ORDRE_ROLES_PAR_CATEGORIE[groupe.cle].map((role) => {
                  const duRole = comptes.filter((c) => c.role === role);
                  if (duRole.length === 0) return null;
                  return (
                    <div key={role} className="space-y-1.5">
                      <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-suivi-ink-soft">
                        <span
                          aria-hidden="true"
                          className={`h-1.5 w-1.5 rounded-full ${POINT_ROLE[role] ?? 'bg-suivi-ink-soft'}`}
                        />
                        {`${ROLE_LABELS[role] ?? role} (${duRole.length})`}
                      </p>
                      <div className="grid gap-1.5 sm:grid-cols-2">
                        {duRole.map((compte) => (
                          <CarteCompte key={compte.email} compte={compte} onPrefill={onPrefill} />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </section>
            );
          })}
          {visibles === 0 && (
            <p className="py-4 text-center text-xs text-suivi-ink-soft">
              Aucun compte ne correspond à « {filtre.trim()} ».
            </p>
          )}
        </div>
        <p className="mt-3 text-center text-[11px] text-suivi-ink-soft">
          Cliquez sur un compte pour pré-remplir le formulaire ; les icônes copient
          l&apos;identifiant ou le mot de passe. Identifiants valables uniquement sur cet
          environnement de démonstration.
        </p>
      </div>
    </details>
  );
}
