'use client';

/**
 * Comptes de démonstration — page de connexion.
 * ────────────────────────────────────────────────────────────────────────────
 * SOURCE DE VÉRITÉ : le catalogue src/lib/comptes-demo.ts (COMPTES_DEMO), le
 * même que le seed (prisma/seed-demo.ts) et la documentation — l'affichage ne
 * peut plus diverger des comptes réellement créés (aucune liste en dur ici).
 *
 * PRÉSENTATION (lisibilité) :
 *   - Vue condensée par défaut : un compte « principal » par rôle (et par
 *     service pour les responsables — comptesPrincipauxDemo) ; les comptes de
 *     rotation (technique2-5, finance2, …) restent accessibles via
 *     l'expander « comptes complémentaires ».
 *   - Filtre instantané (rôle, nom, e-mail, service, usage — insensible aux
 *     accents) : quand une recherche est active, elle traverse AUSSI les
 *     comptes complémentaires (filtrerComptesDemo sur le groupe complet).
 *   - Rôle mis en avant dans chaque carte ; l'usage du compte est visible
 *     (une ligne tronquée) au lieu d'être réservé à l'infobulle.
 *   - Retour de pré-remplissage : message role="status" + focus ramené sur le
 *     champ e-mail (sur mobile le bloc se trouve sous le formulaire).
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
import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Copy, Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { usePreferenceSession } from '@/lib/use-preference-session';
import {
  COMPTES_DEMO,
  comptesComplementairesDemo,
  comptesPrincipauxDemo,
  filtrerComptesDemo,
  libelleRoleDemo,
  type CompteDemo,
} from '@/lib/comptes-demo';

/** Mots de passe de démonstration par catégorie (voir en-tête). */
const MOT_DE_PASSE_DEMO: Record<CompteDemo['categorie'], string> = {
  INTERNE: 'InnovA@2026',
  EXTERNE: 'Contact@2026',
};

const GROUPES_DEMO: { cle: CompteDemo['categorie']; titre: string }[] = [
  { cle: 'INTERNE', titre: 'Comptes internes (personnel de la caisse)' },
  { cle: 'EXTERNE', titre: 'Comptes externes (entreprises, assurés & prestataires)' },
];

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

/** Carte d'un compte : rôle mis en avant, e-mail, usage ; clic = pré-remplir. */
function CarteCompte({
  compte,
  onPrefill,
}: {
  compte: CompteDemo;
  onPrefill: (compte: CompteDemo) => void;
}) {
  const mdpCompte = MOT_DE_PASSE_DEMO[compte.categorie];
  return (
    // min-w-0 : la ligne d'usage en `truncate` a une largeur minimale de
    // contenu importante — sans ce garde, la carte déborderait de la grille.
    <div className="flex min-h-11 min-w-0 items-stretch justify-between gap-1 rounded-lg border border-border bg-card transition-colors has-[button:active]:border-suivi-brand focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-suivi-brand dark:focus-within:outline-suivi-brand-clair">
      {/* Zone cliquable principale : pré-remplit le formulaire */}
      <button
        type="button"
        onClick={() => onPrefill(compte)}
        title={`${compte.nom} — ${compte.service}. ${compte.usage}. Cliquez pour pré-remplir le formulaire.`}
        aria-label={`${libelleRoleDemo(compte)} — ${compte.nom}. Pré-remplir le formulaire de connexion.`}
        className="min-w-0 flex-1 rounded-lg px-3 py-1.5 text-left transition-colors hover:border-suivi-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-suivi-brand dark:focus-visible:outline-suivi-brand-clair"
      >
        <span className="flex items-center gap-2">
          <span className="shrink-0 whitespace-nowrap rounded-full bg-suivi-brand/10 px-2 py-0.5 text-[11px] font-semibold text-suivi-brand dark:text-suivi-brand-clair">
            {libelleRoleDemo(compte)}
          </span>
          <span className="min-w-0 truncate font-mono text-xs font-medium">{compte.email}</span>
        </span>
        <span className="mt-0.5 block truncate text-[11px] leading-snug text-suivi-ink-soft">
          {compte.usage}
        </span>
      </button>
      {/* Boutons de copie — frères du bouton de pré-remplissage
          (jamais imbriqués : un <button> ne peut pas en contenir un autre) */}
      <span className="flex shrink-0 items-center pr-1.5">
        <BoutonCopier valeur={compte.email} libelle={`Copier l'identifiant ${compte.email}`} compact />
        <BoutonCopier valeur={mdpCompte} libelle={`Copier le mot de passe de ${compte.email}`} compact />
      </span>
    </div>
  );
}

export function ComptesDemo({
  onPrefill,
}: {
  onPrefill: (email: string, password: string) => void;
}) {
  // Garde d'environnement : lu AU RENDU (inliné statiquement à la build par
  // Next.js — la condition devient constante dans le bundle de production).
  // Hors démonstration : aucun rendu, aucun identifiant affiché.
  const envDemo = process.env.NEXT_PUBLIC_ENV_DEMO === 'OUI';
  if (!envDemo || COMPTES_DEMO.length === 0) return null;

  return <ListeComptesDemo onPrefill={onPrefill} />;
}

/**
 * Corps interactif du bloc (séparé pour respecter les règles des hooks :
 * le garde d'environnement ci-dessus retourne tôt avant tout useState).
 */
function ListeComptesDemo({ onPrefill }: { onPrefill: (email: string, password: string) => void }) {
  const [requete, setRequete] = useState('');
  // État d'ouverture du bloc : préférence de SESSION (choix explicite de
  // l'utilisateur, conservé par F5/Ctrl+R dans le même onglet, fermé par
  // défaut dans une nouvelle session). Un <details> NATIF était utilisé ici —
  // les navigateurs Chromium restauraient l'état « open » des <details> à
  // l'actualisation via la sérialisation d'état des formulaires : le bloc
  // réapparaissait ouvert alors que l'utilisateur l'avait replié (anomalie
  // « comptes de démonstration s'ouvrent automatiquement après F5 »). La
  // divulgation contrôlée ci-dessous rend le comportement déterministe :
  // contenu ABSENT du DOM quand fermé, donc rien à restaurer pour le
  // navigateur, et la préférence ne vit que dans notre sessionStorage.
  const [ouvert, setOuvert] = usePreferenceSession('connexion:comptes-demo', false);
  // Expander des comptes complémentaires (rotation KPI) : état TEMPORAIRE de
  // la session courante — pas une préférence, réinitialisé à chaque charge.
  const [voirTous, setVoirTous] = useState(false);
  const [messagePrefill, setMessagePrefill] = useState<string | null>(null);
  const minuteurPrefill = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Nettoyage du minuteur du message de pré-remplissage au démontage.
  useEffect(() => {
    return () => {
      if (minuteurPrefill.current) clearTimeout(minuteurPrefill.current);
    };
  }, []);

  function gererPrefill(compte: CompteDemo) {
    onPrefill(compte.email, MOT_DE_PASSE_DEMO[compte.categorie]);
    setMessagePrefill(compte.email);
    if (minuteurPrefill.current) clearTimeout(minuteurPrefill.current);
    minuteurPrefill.current = setTimeout(() => setMessagePrefill(null), 6000);
    // Sur mobile le bloc se trouve sous le formulaire : ramener le champ
    // e-mail au premier plan pour montrer le résultat du clic.
    document.getElementById('email')?.focus();
  }

  const rechercheActive = requete.trim() !== '';
  const totalCorrespondants = GROUPES_DEMO.reduce((total, groupe) => {
    const groupeComptes = COMPTES_DEMO.filter((c) => c.categorie === groupe.cle);
    return total + filtrerComptesDemo(groupeComptes, requete).length;
  }, 0);

  return (
    // Divulgation contrôlée, fermée par défaut (préférence de session) : les
    // 31 comptes portaient la carte du formulaire à ~2 400 px de haut — le
    // héros (étiré par flex) poussait le titre H1 sous la ligne de flottaison
    // (premier écran vide). Replié, la connexion tient dans l'écran ; les
    // comptes restent à un clic. Fermé, le contenu est ABSENT du DOM : le
    // navigateur ne peut plus le ré-ouvrir à l'actualisation (fini la
    // restauration d'état <details> de Chromium) et les tests/clavier passent
    // (bouton aria-expanded + aria-controls).
    <div className="mt-4 rounded-2xl border border-dashed border-border bg-card">
      <button
        type="button"
        onClick={() => setOuvert(v => !v)}
        aria-expanded={ouvert}
        aria-controls="comptes-demo-contenu"
        className="flex min-h-11 w-full cursor-pointer select-none items-center justify-center gap-2 rounded-2xl px-4 text-xs font-medium text-suivi-ink-soft transition-colors hover:text-suivi-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-suivi-brand dark:focus-visible:outline-suivi-brand-clair"
      >
        Comptes de démonstration ({COMPTES_DEMO.length})
        <ChevronDown
          className={`h-3.5 w-3.5 transition-transform ${ouvert ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>
      {ouvert && (
      <div id="comptes-demo-contenu" className="border-t border-dashed border-border p-4">
        {/* Filtre instantané : traverse aussi les comptes complémentaires */}
        <div className="relative mb-3">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-suivi-ink-soft"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={requete}
            onChange={(e) => setRequete(e.target.value)}
            placeholder="Filtrer par rôle, nom, e-mail ou usage…"
            aria-label="Filtrer les comptes de démonstration"
            className="h-9 rounded-lg pl-9 text-xs placeholder:text-suivi-ink-soft"
          />
        </div>

        {/* Retour de pré-remplissage (annoncé aux lecteurs d'écran) */}
        {messagePrefill && (
          <p
            role="status"
            className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs leading-relaxed text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
          >
            Formulaire pré-rempli avec <span className="font-mono">{messagePrefill}</span> — vérifiez
            puis cliquez sur « Se connecter ».
          </p>
        )}

        {/* Aucun résultat de recherche */}
        {rechercheActive && totalCorrespondants === 0 && (
          <p className="mb-3 rounded-lg border border-dashed border-border px-3 py-2 text-center text-xs leading-relaxed text-suivi-ink-soft">
            Aucun compte ne correspond à « {requete.trim()} ». Effacez le filtre pour revoir les{' '}
            {COMPTES_DEMO.length} comptes.
          </p>
        )}

        <div className="space-y-3">
          {GROUPES_DEMO.map((groupe) => {
            const comptesGroupe = COMPTES_DEMO.filter((c) => c.categorie === groupe.cle);
            const correspondants = filtrerComptesDemo(comptesGroupe, requete);
            const mdp = MOT_DE_PASSE_DEMO[groupe.cle];
            if (correspondants.length === 0) return null;

            // Vue condensée hors recherche : principaux + complémentaires repliés.
            // Recherche active : liste plate de tous les correspondants.
            const principaux = rechercheActive
              ? correspondants
              : comptesPrincipauxDemo(correspondants);
            const complementaires = rechercheActive
              ? []
              : comptesComplementairesDemo(correspondants);

            return (
              <div key={groupe.cle} className="space-y-1.5">
                <p className="flex items-center gap-1.5 text-[11px] font-semibold text-suivi-ink-soft">
                  <span>
                    {groupe.titre} — {correspondants.length}/{comptesGroupe.length} comptes · mot de
                    passe :{' '}
                    <code className="rounded bg-muted px-1.5 py-0.5 font-mono">{mdp}</code>
                  </span>
                  <BoutonCopier
                    valeur={mdp}
                    libelle={`Copier le mot de passe du groupe « ${groupe.titre} »`}
                  />
                </p>
                <div className="grid gap-1.5">
                  {principaux.map((compte) => (
                    <CarteCompte key={compte.email} compte={compte} onPrefill={gererPrefill} />
                  ))}
                </div>
                {complementaires.length > 0 && (
                  <div>
                    <button
                      type="button"
                      onClick={() => setVoirTous(!voirTous)}
                      aria-expanded={voirTous}
                      className="flex items-center gap-1.5 rounded px-1 py-1 text-[11px] font-medium text-suivi-ink-soft transition-colors hover:text-suivi-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-suivi-brand dark:focus-visible:outline-suivi-brand-clair"
                    >
                      <ChevronDown
                        className={`h-3 w-3 transition-transform ${voirTous ? 'rotate-180' : ''}`}
                        aria-hidden="true"
                      />
                      {voirTous ? 'Masquer les' : 'Voir les'} {complementaires.length} comptes
                      complémentaires (rotation KPI, tests multi-collaborateurs)
                    </button>
                    {voirTous && (
                      <div className="mt-1.5 grid gap-1.5">
                        {complementaires.map((compte) => (
                          <CarteCompte key={compte.email} compte={compte} onPrefill={gererPrefill} />
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <p className="mt-3 text-center text-[11px] leading-relaxed text-suivi-ink-soft">
          Cliquez sur un compte pour pré-remplir le formulaire, sur ⧉ pour copier l&apos;identifiant
          ou le mot de passe. Le filtre retrouve un compte parmi les {COMPTES_DEMO.length} ;
          identifiants valables uniquement sur cet environnement de démonstration.
        </p>
      </div>
      )}
    </div>
  );
}
