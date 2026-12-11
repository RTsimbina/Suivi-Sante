'use client';

/**
 * Aide & Prise en main — la plateforme n'avait AUCUNE page d'aide (constat
 * du chantier UX : grep « aide|guide|glossaire » vide sur tout innova/).
 * Un nouvel utilisateur découvrait ~18 modules à plat, sans description ni
 * vocabulaire.
 *
 * Contenu FACTUEL : modules et rôles synchronisés avec allNavItems
 * (src/app/page.tsx) et le README (rôles, périmètre) ; glossaire tiré du code
 * (DIC = demandes d'informations complémentaires, barème = taux de couverture
 * + plafond, imports ISA/Sage, appels de fonds et leurs 5 modes de calcul).
 * Ne pas inventer de fonctionnalité ici : chaque phrase décrit ce qui existe.
 *
 * PARTIE GÉRÉE (cahier §1 et §2) : les « Guides » sont des contenus stockés
 * en base (GuideAide), créés et tenus à jour par l'Administrateur système et
 * la Direction Générale — niveau MODIFICATION du module « aide » dans la
 * matrice d'accès (usePeutModifier). Consultation : tous les rôles internes.
 * Toute écriture passe par /api/aide et est journalisée dans le Journal de
 * Bord ; la sécurité reste côté serveur (le masquage des boutons est un
 * confort, pas la garde).
 */
import { useCallback, useEffect, useState } from 'react';
import {
  BookOpen, Building2, Calculator, FileText, Globe, Heart, HeartPulse,
  Inbox, LayoutDashboard, LifeBuoy, ListChecks, Loader2, MessageCircle,
  Pencil, Plus, Shield, Stethoscope, Trash2, TrendingUp, Users, Wrench, Zap,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import ViewHeader from './view-header';
import { usePeutModifier } from '@/lib/permissions-context';

/** Un module réel de la barre latérale (key = clé d'URL /?vue=…). */
interface ModuleAide {
  key: string;
  label: string;
  description: string;
  roles: string;
  icone: typeof LayoutDashboard;
}

/** Guide géré (partie en base — /api/aide). */
interface GuideItem {
  id: string;
  titre: string;
  categorie: string;
  contenu: string;
  ordre: number;
  updatedAt: string;
}

interface FormulaireGuide {
  id: string | null;
  titre: string;
  categorie: string;
  contenu: string;
  ordre: string;
}

const FORMULAIRE_VIDE: FormulaireGuide = { id: null, titre: '', categorie: 'Prise en main', contenu: '', ordre: '0' };

/** Synchronisé avec allNavItems (page.tsx) — libellés et rôles réels. */
const MODULES: ModuleAide[] = [
  { key: 'direction', label: 'Direction Générale', description: 'Vue d’ensemble : volumes reçus/traités/payés, délais moyens, répartition par société.', roles: 'Administrateur, Direction Générale', icone: LayoutDashboard },
  { key: 'import', label: 'Accueil (dépôt)', description: 'Point d’entrée du traitement : dépôt et historique des dossiers reçus.', roles: 'Administrateur, Accueil', icone: Inbox },
  { key: 'dossiers', label: 'Table des Dossiers', description: 'Consultation et suivi de tous les dossiers : recherche, filtres (statut, catégorie, urgents), détail complet.', roles: 'Tous les rôles internes de traitement', icone: FileText },
  { key: 'technique', label: 'Service Technique', description: 'Analyse des dossiers : barèmes par société (taux de couverture, plafonds), exclusions, imports ISA, calcul du ticket modérateur.', roles: 'Administrateur, Technique', icone: Wrench },
  { key: 'comptabilite', label: 'Comptabilité', description: 'Facturation et paiements : imports Sage, vérification et règlement des dossiers, rapprochement.', roles: 'Administrateur, Comptabilité', icone: Calculator },
  { key: 'reporting', label: 'Reporting', description: 'Suivi des contrats, appels de fonds et rapport mensuel — la finance côté sociétés clientes.', roles: 'Administrateur, Comptabilité', icone: TrendingUp },
  { key: 'assures', label: 'Assurés', description: 'Registre des bénéficiaires (famille dépliable) et budgets par famille : budget annuel de chaque famille, consommation recalculée depuis les dossiers payés, par société.', roles: 'Tous les rôles internes', icone: Heart },
  { key: 'prestataires', label: 'Prestataires', description: 'Annuaire des cliniques et pharmacies, liaison sociétés ↔ prestataires, fiches détaillées.', roles: 'Tous les rôles internes', icone: Stethoscope },
  { key: 'societes', label: 'Sociétés Client', description: 'Référentiel des sociétés clientes : contacts, contrats, barèmes associés.', roles: 'Administrateur, Technique, Santé, Comptabilité', icone: Building2 },
  { key: 'sante', label: 'Contrôle Santé', description: 'Vérification d’assuré, consultation des actes et simulation de remboursement.', roles: 'Administrateur, Santé', icone: HeartPulse },
  { key: 'utilisateurs', label: 'Gestion Utilisateurs', description: 'Création des comptes, rôles, activation/désactivation, liaison avec le portail.', roles: 'Administrateur', icone: Users },
  { key: 'configuration', label: 'Configuration Bots', description: 'Statut des bots de suivi, messagerie et historique des conversations.', roles: 'Administrateur', icone: Zap },
  { key: 'journal', label: 'Journal de Bord', description: 'Traçabilité : toute opération sensible est journalisée dans des tables d’audit immuables.', roles: 'Administrateur', icone: Shield },
  { key: 'kpi-collaborateurs', label: 'KPI – Performance Collaborateurs', description: 'Productivité par collaborateur — globale, ou bornée au service pour les responsables.', roles: 'Administrateur, Direction Générale, Responsable de service', icone: TrendingUp },
  { key: 'ma-performance', label: 'Mon tableau de bord', description: 'Votre tableau de bord personnel : volumes traités, délais, respect des objectifs, dossiers qui demandent votre attention — mesuré côté serveur sur votre seul compte, jamais celui d’un autre.', roles: 'Tous les rôles internes (Direction Générale incluse)', icone: TrendingUp },
  { key: 'ia', label: 'Intelligence IA', description: 'Analyses et prédictions sur les volumes de dossiers.', roles: 'Rôles internes de traitement', icone: ListChecks },
  { key: 'chat', label: 'Assistant IA', description: 'Réponses aux questions prédéfinies selon votre rôle.', roles: 'Rôles internes de traitement', icone: MessageCircle },
  { key: 'portail', label: 'Portail Client', description: 'Aperçu du portail externe : ce que voient les entreprises clientes et leurs assurés.', roles: 'Rôles internes de traitement', icone: Globe },
];

/** Date de référence du filtre de période, synchronisée avec page.tsx. */
const DATES_REFERENCE: { vue: string; date: string }[] = [
  { vue: 'Direction, Dossiers, Technique, Comptabilité, IA, Santé', date: 'Date de réception des dossiers' },
  { vue: 'Reporting', date: 'Date de début des contrats' },
  { vue: 'Journal de Bord', date: 'Date de modification' },
  { vue: 'KPI / Mon tableau de bord', date: 'Date d’affectation des dossiers' },
];

/** Glossaire — chaque définition décrit l’usage réel dans la plateforme. */
const GLOSSAIRE: { terme: string; definition: string }[] = [
  { terme: 'Dossier', definition: 'Une demande de santé reçue d’une société cliente : réceptionné à l’Accueil, analysé par le Service Technique, facturé et réglé en Comptabilité.' },
  { terme: 'Assuré / Ayant droit', definition: 'Le salarié assuré (principal) et les bénéficiaires rattachés (famille). Chacun appartient à une société cliente et peut porter un barème.' },
  { terme: 'Barème', definition: 'Grille tarifaire associée à un assuré ou une société : taux de couverture et plafonds, appliqués par le Service Technique.' },
  { terme: 'Ticket modérateur', definition: 'La part restant à la charge de l’assuré, calculée automatiquement par le Service Technique à partir du barème.' },
  { terme: 'DIC', definition: 'Demande d’Informations Complémentaires : le dossier attend une pièce ou précision — son état est visible dans la cartographie du circuit.' },
  { terme: 'Appel de fonds', definition: 'Montant demandé à la société cliente pour financer les prestations. À la création, un des 5 modes de calcul est choisi (dépenses réelles du mois, fonds de roulement, budget annuel ÷ 2, cumul du trimestre, formule % masse salariale) et le montant est proposé automatiquement.' },
  { terme: 'Imports ISA / Sage', definition: 'Imports de fichiers : ISA côté Service Technique (paramétrage technique), Sage côté Comptabilité (données de facturation).' },
  { terme: 'Rapprochement', definition: 'En Comptabilité : vérification croisée entre factures et paiements avant règlement définitif.' },
];

export default function AideView() {
  const estDemo = process.env.NEXT_PUBLIC_ENV_DEMO === 'OUI';
  // Partie gérée : niveau MODIFICATION du module « aide » (matrice d'accès) —
  // ADMIN et Direction Générale par défaut ; la décision finale reste serveur.
  const peutEditer = usePeutModifier('aide');

  const [guides, setGuides] = useState<GuideItem[]>([]);
  const [chargementGuides, setChargementGuides] = useState(true);
  const [dialogOuvert, setDialogOuvert] = useState(false);
  const [formulaire, setFormulaire] = useState<FormulaireGuide>(FORMULAIRE_VIDE);
  const [enregistrement, setEnregistrement] = useState(false);
  const [aSupprimer, setASupprimer] = useState<GuideItem | null>(null);

  const chargerGuides = useCallback(async () => {
    try {
      const res = await fetch('/api/aide');
      if (!res.ok) return;
      const data = await res.json();
      setGuides(data.guides ?? []);
    } catch { /* silencieux : la partie gérée reste vide */ }
    finally { setChargementGuides(false); }
  }, []);

  useEffect(() => { chargerGuides(); }, [chargerGuides]);

  function ouvrirCreation() {
    setFormulaire(FORMULAIRE_VIDE);
    setDialogOuvert(true);
  }

  function ouvrirEdition(guide: GuideItem) {
    setFormulaire({ id: guide.id, titre: guide.titre, categorie: guide.categorie, contenu: guide.contenu, ordre: String(guide.ordre) });
    setDialogOuvert(true);
  }

  async function enregistrer() {
    const payload = {
      titre: formulaire.titre.trim(),
      categorie: formulaire.categorie.trim(),
      contenu: formulaire.contenu.trim(),
      ordre: Number(formulaire.ordre) || 0,
    };
    if (payload.titre.length < 3 || payload.categorie.length < 2 || payload.contenu.length < 10) {
      toast.error('Titre (3+), catégorie (2+) et contenu (10+ caractères) sont requis.');
      return;
    }
    setEnregistrement(true);
    try {
      const res = await fetch('/api/aide', {
        method: formulaire.id ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formulaire.id ? { id: formulaire.id, ...payload } : payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.erreur ?? `Enregistrement refusé (${res.status}).`);
        return;
      }
      toast.success(formulaire.id ? 'Guide mis à jour (journalisé).' : 'Guide publié (journalisé).');
      setDialogOuvert(false);
      await chargerGuides();
    } catch {
      toast.error('Enregistrement impossible (erreur réseau).');
    } finally {
      setEnregistrement(false);
    }
  }

  async function supprimer() {
    if (!aSupprimer) return;
    try {
      const res = await fetch(`/api/aide?id=${aSupprimer.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.erreur ?? `Suppression refusée (${res.status}).`);
        return;
      }
      toast.success('Guide retiré de la consultation (journalisé).');
      await chargerGuides();
    } catch {
      toast.error('Suppression impossible (erreur réseau).');
    } finally {
      setASupprimer(null);
    }
  }

  return (
    <div className="space-y-6 max-w-5xl">
      <ViewHeader
        titre="Aide & Prise en main"
        description="Comment naviguer, à quoi sert chaque module et le vocabulaire de la plateforme."
      />

      {/* ─── Démarrer en 4 points ─── */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <Carte titre="Naviguer par sections" icone={LifeBuoy}>
          La barre latérale regroupe les modules par section (Pilotage,
          Traitement, Gestion, Santé, Configuration, IA, Client). Vous ne voyez
          que les modules autorisés par votre rôle : un module absent de votre
          barre nécessite un autre rôle — demandez-le à votre administrateur.
        </Carte>
        <Carte titre="Chaque module a une adresse" icone={Globe}>
          L’adresse (/?vue=nom-du-module) est stable : elle survit à F5 et
          Ctrl+R, se partage par lien et s’ouvre dans un nouvel onglet.
        </Carte>
        <Carte titre="Le filtre de période" icone={TrendingUp}>
          La barre en haut filtre les statistiques et les tableaux par période.
          Sa date de référence change selon le module — le libellé exact est
          affiché dans la barre :
          <ul className="mt-2 space-y-1">
            {DATES_REFERENCE.map((d) => (
              <li key={d.vue} className="text-xs">
                <span className="font-medium text-foreground">{d.vue}</span>
                {' '}→ {d.date}
              </li>
            ))}
          </ul>
        </Carte>
        <Carte titre="Créer un dossier" icone={Inbox}>
          Le bouton « Nouveau dossier » en bas de la barre latérale (rôles
          Administrateur, Accueil, Technique et Comptabilité) ouvre le
          formulaire complet de réception.
        </Carte>
      </section>

      {/* ─── Le circuit d'un dossier ─── */}
      <section className="rounded-lg border bg-card p-4 md:p-5">
        <h3 className="font-semibold flex items-center gap-2 mb-2">
          <ListChecks className="h-4 w-4 text-brand-600" />
          Le circuit d’un dossier
        </h3>
        <ol className="text-sm text-muted-foreground space-y-1.5 list-decimal list-inside">
          <li><span className="font-medium text-foreground">Dépôt</span> — la réception enregistre le dossier (Accueil / Nouveau dossier).</li>
          <li><span className="font-medium text-foreground">Analyse</span> — le Service Technique applique le barème, vérifie les exclusions ; si une pièce manque, une DIC est demandée.</li>
          <li><span className="font-medium text-foreground">Facturation et règlement</span> — la Comptabilité vérifie, comptabilise et règle ; un rapprochement contrôle les paiements.</li>
          <li><span className="font-medium text-foreground">Pilotage</span> — Direction Générale, KPI et Reporting suivent volumes, délais et finance.</li>
        </ol>
      </section>

      {/* ─── Guides (partie gérée — cahier §1/§2) ─── */}
      <section>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h3 className="font-semibold flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-brand-600" />
            Guides
          </h3>
          {peutEditer && (
            <Button size="sm" onClick={ouvrirCreation} className="h-8 text-xs">
              <Plus className="h-3.5 w-3.5 mr-1" />
              Nouveau guide
            </Button>
          )}
        </div>
        {chargementGuides ? (
          <div className="space-y-2">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : guides.length === 0 ? (
          <p className="text-sm text-muted-foreground rounded-lg border bg-card p-4">
            Aucun guide pour le moment.{' '}
            {peutEditer
              ? 'Créez le premier avec « Nouveau guide » — procédures pas à pas, règles internes, FAQ.'
              : 'Ils apparaîtront ici dès leur publication par l’administrateur ou la direction.'}
          </p>
        ) : (
          <div className="space-y-3">
            {guides.map((g) => (
              <article key={g.id} className="rounded-lg border bg-card p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Badge variant="outline" className="text-[10px]">{g.categorie}</Badge>
                    <h4 className="font-medium text-sm mt-1.5">{g.titre}</h4>
                  </div>
                  {peutEditer && (
                    <div className="flex gap-1 shrink-0">
                      <Button
                        variant="ghost" size="icon" className="h-7 w-7 text-info-500 hover:text-info-700"
                        onClick={() => ouvrirEdition(g)} title="Modifier" aria-label="Modifier le guide"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost" size="icon" className="h-7 w-7 text-red-400 hover:text-red-600"
                        onClick={() => setASupprimer(g)} title="Supprimer" aria-label="Supprimer le guide"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  )}
                </div>
                <div className="text-xs text-muted-foreground mt-2 whitespace-pre-line leading-relaxed">{g.contenu}</div>
                <p className="text-[10px] text-muted-foreground/70 mt-2">
                  Mis à jour le {new Date(g.updatedAt).toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' })}
                </p>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* ─── Vos modules ─── */}
      <section>
        <h3 className="font-semibold flex items-center gap-2 mb-3">
          <BookOpen className="h-4 w-4 text-brand-600" />
          À quoi sert chaque module
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {MODULES.map((m) => {
            const Icone = m.icone;
            return (
              <div key={m.key} className="rounded-lg border bg-card p-3.5 hover:shadow-sm transition-shadow">
                <p className="font-medium text-sm flex items-center gap-2">
                  <Icone className="h-4 w-4 text-brand-600 shrink-0" />
                  {m.label}
                </p>
                <p className="text-xs text-muted-foreground mt-1.5">{m.description}</p>
                <p className="text-[10px] text-muted-foreground/80 mt-2">Accès : {m.roles}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* ─── Glossaire ─── */}
      <section>
        <h3 className="font-semibold flex items-center gap-2 mb-3">
          <BookOpen className="h-4 w-4 text-brand-600" />
          Glossaire
        </h3>
        <dl className="rounded-lg border bg-card divide-y">
          {GLOSSAIRE.map((g) => (
            <div key={g.terme} className="p-3.5">
              <dt className="text-sm font-medium">{g.terme}</dt>
              <dd className="text-xs text-muted-foreground mt-1">{g.definition}</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* ─── Comptes de démonstration (environnement démo seulement) ─── */}
      {estDemo && (
        <section className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-4">
          <p className="text-sm font-medium text-amber-800 dark:text-amber-300">Environnement de démonstration</p>
          <p className="text-xs text-amber-700 dark:text-amber-400 mt-1">
            Les comptes de démonstration (un par rôle) sont affichés directement
            sur l’écran de connexion — connectez-vous avec chacun pour voir
            la barre latérale changer selon le rôle.
          </p>
        </section>
      )}

      {/* ─── Éditeur de guide (MODIFICATION — sécurité serveur en dernier recours) ─── */}
      <Dialog open={dialogOuvert} onOpenChange={setDialogOuvert}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{formulaire.id ? 'Modifier le guide' : 'Nouveau guide'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <label htmlFor="guide-titre" className="text-xs font-medium">Titre</label>
              <Input
                id="guide-titre"
                value={formulaire.titre}
                onChange={(e) => setFormulaire(f => ({ ...f, titre: e.target.value }))}
                placeholder="Ex. : Déposer un dossier pas à pas"
                className="mt-1"
                maxLength={120}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_90px] gap-2">
              <div>
                <label htmlFor="guide-categorie" className="text-xs font-medium">Catégorie</label>
                <Input
                  id="guide-categorie"
                  value={formulaire.categorie}
                  onChange={(e) => setFormulaire(f => ({ ...f, categorie: e.target.value }))}
                  placeholder="Ex. : Circuit d'un dossier"
                  className="mt-1"
                  maxLength={60}
                />
              </div>
              <div>
                <label htmlFor="guide-ordre" className="text-xs font-medium">Ordre</label>
                <Input
                  id="guide-ordre"
                  type="number" min={0} max={999}
                  value={formulaire.ordre}
                  onChange={(e) => setFormulaire(f => ({ ...f, ordre: e.target.value }))}
                  className="mt-1"
                />
              </div>
            </div>
            <div>
              <label htmlFor="guide-contenu" className="text-xs font-medium">Contenu</label>
              <Textarea
                id="guide-contenu"
                rows={10}
                value={formulaire.contenu}
                onChange={(e) => setFormulaire(f => ({ ...f, contenu: e.target.value }))}
                placeholder={'Étape 1 — ...\nÉtape 2 — ...\n\nPoints d’attention :\n- ...'}
                className="mt-1"
                maxLength={20000}
              />
              <p className="text-[11px] text-muted-foreground mt-1">
                Paragraphes séparés par des lignes vides ; le texte conserve les retours à la ligne.
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOuvert(false)}>Annuler</Button>
            <Button onClick={enregistrer} disabled={enregistrement} className="bg-brand-600 hover:bg-brand-700 text-white">
              {enregistrement && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
              {formulaire.id ? 'Enregistrer' : 'Publier'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirmation de retrait (journalisée, réversible par recréation) */}
      <AlertDialog open={!!aSupprimer} onOpenChange={(o) => { if (!o) setASupprimer(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Retirer ce guide de la consultation ?</AlertDialogTitle>
            <AlertDialogDescription>
              « {aSupprimer?.titre} » ne sera plus visible dans l’aide. L’opération
              est journalisée dans le Journal de Bord.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction onClick={supprimer} className="bg-red-600 hover:bg-red-700 text-white">
              Retirer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** Carte d’une section « Démarrer » : icône + titre + texte libre. */
function Carte({ titre, icone: Icone, children }: { titre: string; icone: typeof LayoutDashboard; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border bg-card p-4">
      <p className="font-medium text-sm flex items-center gap-2 mb-1.5">
        <Icone className="h-4 w-4 text-brand-600 shrink-0" />
        {titre}
      </p>
      <div className="text-xs text-muted-foreground">{children}</div>
    </div>
  );
}
