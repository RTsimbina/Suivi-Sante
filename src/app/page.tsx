'use client';

import { useState, useEffect, useMemo, useCallback, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  LayoutDashboard, Inbox, Wrench, Calculator, Brain, MessageCircle,
  FileText, Menu, X, Globe, Upload, FileBarChart, Plus,
  Heart, Stethoscope, Building2, Zap, HeartPulse, Shield, Users,
  TrendingUp, Gauge, LifeBuoy, ShieldCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { useAuth } from '@/lib/auth-context';
import { PeriodeProvider, usePeriode } from '@/lib/periode-context';
import { NiveauxProvider, useNiveauVue } from '@/lib/permissions-context';
import { niveauAuMoins, type NiveauPermission } from '@/lib/modules-permissionnables';
import { resoudreVue, PARAM_VUE } from '@/lib/navigation';
import PeriodFilter from '@/components/innova/period-filter';
import UserMenu from '@/components/innova/user-menu';
import UtilisateursView from '@/components/innova/utilisateurs-view';
import { ThemeToggle } from '@/components/theme-toggle';
import { NotificationsCloche } from '@/components/innova/notifications-cloche';
import DirectionView from '@/components/innova/direction-view';
import TechniqueView from '@/components/innova/technique-view';
import ComptabiliteView from '@/components/innova/comptabilite-view';
import IaView from '@/components/innova/ia-view';
import AssistantView from '@/components/innova/assistant-view';
import DossiersView from '@/components/innova/dossiers-view';
import ImportView from '@/components/innova/import-view';
import ReportingView from '@/components/innova/reporting-view';
import PortailView from '@/components/innova/portail-view';
import DossierForm from '@/components/innova/dossier-form';
import AssuresView from '@/components/innova/assures-view';
import PrestatairesView from '@/components/innova/prestataires-view';
import ConfigurationView from '@/components/innova/configuration-view';
import SocietesView from '@/components/innova/societes-view';
import SanteView from '@/components/innova/sante-view';
import JournalView from '@/components/innova/journal-view';
import ProfilView from '@/components/innova/profil-view';
import KpiCollaborateursView from '@/components/innova/kpi-collaborateurs/kpi-collaborateurs-view';
import MaPerformanceView from '@/components/innova/kpi-collaborateurs/ma-performance-view';
import AideView from '@/components/innova/aide-view';
import PermissionsView from '@/components/innova/permissions/permissions-view';

type View = 'direction' | 'dossiers' | 'technique' | 'comptabilite' | 'import' | 'reporting' | 'ia' | 'chat' | 'portail' | 'assures' | 'prestataires' | 'societes' | 'utilisateurs' | 'permissions' | 'profil' | 'configuration' | 'sante' | 'journal' | 'kpi-collaborateurs' | 'ma-performance' | 'aide';

interface Kpis {
  direction: { totalRecus: number; totalTraites: number; totalPayes: number; totalRejetes: number; delaiMoyenGlobal: number; montantTotalReclame: number; montantTotalPaye: number; tauxRejet: number };
  technique: { totalAnalyses: number; totalValides: number; totalRejetes: number; delaiMoyenAnalyse: number; montantTotalValide: number; enCours: number };
  comptabilite: { decomptesRecus: number; paiementsEffectues: number; montantTotalPaye: number; enCoursPaiement: number };
  productivite: { gestionnaireNom: string; service: string; nbDossiers: number; montantTraite: number; tempsMoyenTraitement: number }[];
  parSociete: { societeNom: string; nbDossiers: number; montantReclame: number; montantPaye: number; coutMoyen: number }[];
  volumeMensuel: { mois: string; nbDossiers: number }[];
}

// ─── Deux niveaux d'administration (cahier des charges) ────────────────────
// ADMINISTRATEUR : administration technique et fonctionnelle globale (toutes
// les vues + Accès & Permissions). DIRECTION_GENERALE : vision transversale
// en CONSULTATION (circuit, gestion, finance, journal, utilisateurs) ; ses
// écritures restent refusées côté serveur (baseline Edge readOnly + matrice).
// La Configuration Bots et le Portail Client restent hors périmètre DG.
const allNavItems: { key: View; label: string; icon: typeof LayoutDashboard; badge?: string; section?: string; roles: string[] }[] = [
  { key: 'direction', label: 'Direction Générale', icon: LayoutDashboard, section: 'PILOTAGE', roles: ['ADMINISTRATEUR', 'DIRECTION_GENERALE'] },
  { key: 'import', label: 'Accueil', icon: Inbox, section: 'TRAITEMENT', roles: ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'ACCUEIL'] },
  { key: 'dossiers', label: 'Table des Dossiers', icon: FileText, section: 'PILOTAGE', roles: ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE', 'RESPONSABLE_SERVICE'] },
  // Vue Kanban SUPPRIMÉE (circuit cible) — la vue Liste + le détail dossier
  // sont les seules voies de consultation et de changement de statut.
  { key: 'technique', label: 'Service Technique', icon: Wrench, section: 'TRAITEMENT', roles: ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'TECHNIQUE', 'RESPONSABLE_SERVICE'] },
  { key: 'comptabilite', label: 'Comptabilité', icon: Calculator, section: 'TRAITEMENT', roles: ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'COMPTABILITE'] },
  { key: 'reporting', label: 'Reporting', icon: FileBarChart, section: 'FINANCE', roles: ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'COMPTABILITE'] },

  { key: 'assures', label: 'Assurés', icon: Heart, section: 'GESTION', roles: ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE'] },
  { key: 'prestataires', label: 'Prestataires', icon: Stethoscope, section: 'GESTION', roles: ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE'] },
  { key: 'societes', label: 'Sociétés Client', icon: Building2, section: 'GESTION', roles: ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'TECHNIQUE', 'SANTE', 'COMPTABILITE'] },
  { key: 'sante', label: 'Contrôle Santé', icon: HeartPulse, badge: 'Santé', section: 'SANTE', roles: ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'SANTE'] },
  { key: 'utilisateurs', label: 'Gestion Utilisateurs', icon: Users, section: 'CONFIGURATION', roles: ['ADMINISTRATEUR', 'DIRECTION_GENERALE'] },
  { key: 'permissions', label: 'Accès & Permissions', icon: ShieldCheck, section: 'CONFIGURATION', roles: ['ADMINISTRATEUR'] },
  { key: 'configuration', label: 'Configuration Bots', icon: Zap, section: 'CONFIGURATION', roles: ['ADMINISTRATEUR'] },
  { key: 'journal', label: 'Journal de Bord', icon: Shield, section: 'CONFIGURATION', roles: ['ADMINISTRATEUR', 'DIRECTION_GENERALE'] },
  // ─── Module KPI — Performance des collaborateurs ─────────────────────────
  // ADMINISTRATEUR (global + paramétrage) ; DIRECTION_GENERALE (consultation
  // globale, R1) ; RESPONSABLE_SERVICE (portée forcée côté serveur à son
  // service, R2 — l'UI n'affiche que son service, la garde est serveur).
  { key: 'kpi-collaborateurs', label: 'KPI – Performance Collaborateurs', icon: TrendingUp, section: 'CONFIGURATION', roles: ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'RESPONSABLE_SERVICE'] },
  // « Mon tableau de bord » — espace personnel de CHAQUE utilisateur (vues
  // internes uniquement, Direction Générale incluse) : le serveur mesure
  // toujours l'utilisateur authentifié (JWT), propre à chacun.
  { key: 'ma-performance', label: 'Mon tableau de bord', icon: Gauge, section: 'PILOTAGE', roles: ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'RESPONSABLE_SERVICE', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE'] },
  { key: 'ia', label: 'Intelligence IA', icon: Brain, badge: 'IA', section: 'IA', roles: ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE'] },
  { key: 'chat', label: 'Assistant IA', icon: MessageCircle, badge: 'Questions', section: 'IA', roles: ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE'] },
  { key: 'portail', label: 'Portail Client', icon: Globe, badge: 'Demo', section: 'CLIENT', roles: ['ADMINISTRATEUR', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE'] },
  // Aide & prise en main : visible de TOUS les rôles internes — un nouvel
  // utilisateur y trouve la navigation, le circuit d'un dossier, le rôle de
  // chaque module et le glossaire (aucune page d'aide n'existait avant).
  { key: 'aide', label: 'Aide & Prise en main', icon: LifeBuoy, section: 'AIDE', roles: ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'RESPONSABLE_SERVICE', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE'] },
];

/** Vues concernées par le filtre de période (la barre n'y est affichée que pour elles). */
const VUES_AVEC_PERIODE: View[] = ['direction', 'dossiers', 'technique', 'comptabilite', 'reporting', 'ia', 'journal', 'sante', 'kpi-collaborateurs', 'ma-performance'];

/** Date de référence du filtre de période, définie explicitement par module. */
const DATE_REFERENCE_PAR_VUE: Partial<Record<View, string>> = {
  direction: 'Date de réception des dossiers',
  dossiers: 'Date de réception des dossiers',
  technique: 'Date de réception des dossiers',
  comptabilite: 'Date de réception des dossiers',
  ia: 'Date de réception des dossiers',
  sante: 'Date de réception des dossiers',
  reporting: 'Date de début des contrats',
  journal: 'Date de modification',
  'kpi-collaborateurs': "Date d'affectation des dossiers",
  'ma-performance': "Date d'affectation des dossiers",
};

export default function Home() {
  return (
    // useSearchParams (vue + période) exige une limite Suspense pour le prerender
    <Suspense fallback={null}>
      <PeriodeProvider>
        <ContenuSante />
      </PeriodeProvider>
    </Suspense>
  );
}

function ContenuSante() {
  const { role, isAuthenticated, isLoading: authLoading } = useAuth();
  const router = useRouter();
  const { queryString: qsPeriode } = usePeriode();
  const searchParams = useSearchParams();
  const [kpis, setKpis] = useState<Kpis | null>(null);
  const [loadingKpis, setLoadingKpis] = useState(true);
  // État d'erreur du chargement des KPIs : sans lui, un échec de /api/kpis
  // laissait les tableaux de bord bloqués en squelette à l'infini (kpis null).
  const [erreurKpis, setErreurKpis] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [formKey, setFormKey] = useState(0);
  // Niveaux d'accès EFFECTIFS (défauts du rôle + surcharges de la matrice
  // « Accès & Permissions ») — chargés après la session ; menus et garde de
  // vue s'appuient dessus. Échec de chargement = matrice vide : les menus
  // suivent le rôle seul (la sécurité reste appliquée côté serveur).
  const [niveaux, setNiveaux] = useState<Record<string, NiveauPermission> | null>(null);

  // Rediriger les utilisateurs portail vers leur page dédiée
  useEffect(() => {
    if (role === 'PORTAIL_CLIENT' || role === 'CONTACT_ENTREPRISE') {
      router.replace('/portail');
    } else if (role === 'PRESTATAIRE') {
      router.replace('/portail-prestataire');
    }
  }, [role, router]);

  // Niveaux effectifs — une seule requête par session de page ; les modules
  // « Aucun accès » (matrice) disparaissent du menu et de la garde d'URL.
  useEffect(() => {
    if (!isAuthenticated) { setNiveaux(null); return; }
    let vivant = true;
    fetch('/api/permissions/mes-permissions')
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(d => { if (vivant) setNiveaux(d.niveaux ?? {}); })
      .catch(() => { if (vivant) setNiveaux({}); });
    return () => { vivant = false; };
  }, [isAuthenticated]);

  // Filtrer la navigation selon le rôle, puis selon la matrice d'accès
  // (module « Aucun accès » = masqué — la garde serveur reste en dernier recours).
  const navItems = useMemo(() => {
    if (!role) return [];
    return allNavItems.filter(item =>
      item.roles.includes(role) &&
      (niveaux ? niveaux[item.key] !== 'AUCUN' : true),
    );
  }, [role, niveaux]);

  // ─── Vue active résolue depuis l'URL (/?vue=...) ─────────────────────────
  // L'URL est la source de vérité : après F5/Ctrl+R ou partage de lien, le
  // module consulté est restauré. Une vue absente, inconnue ou NON autorisée
  // pour le rôle retombe sur la vue par défaut du rôle et l'URL est corrigée
  // (router.replace) pour refléter la page réellement affichée — la garde de
  // rôle existante est ainsi préservée, sans boucle (vue valide ⇒ null).
  const clesAutorisees = useMemo(() => navItems.map(n => n.key), [navItems]);
  const { vue: vueResolue, urlCanonique } = useMemo(
    () => resoudreVue(searchParams.get(PARAM_VUE), role, clesAutorisees),
    [searchParams, role, clesAutorisees],
  );
  // Fallback de typage uniquement : vueResolue est toujours non-null ici
  // (les rôles portail sont redirigés vers leur page dédiée ci-dessus avant
  // tout rendu de contenu, et isViewAllowed reste false pour eux).
  const view = (vueResolue ?? 'direction') as View;

  useEffect(() => {
    if (urlCanonique) router.replace(urlCanonique, { scroll: false });
  }, [urlCanonique, router]);

  // Vérifier si l'utilisateur peut créer des dossiers (rôle ET niveau de la
  // matrice ≥ MODIFICATION sur la Table des Dossiers)
  const peutModifierDossiers = useNiveauVue('dossiers');
  const canCreateDossier = niveaux !== null &&
    (role === 'ADMINISTRATEUR' || role === 'ACCUEIL' || role === 'TECHNIQUE' || role === 'COMPTABILITE') &&
    niveauAuMoins(peutModifierDossiers, 'MODIFICATION');

  // Défense en profondeur : s'assurer que la vue actuelle est autorisée pour le rôle
  // (le rôle SANTE ne doit jamais voir les vues financières : reporting, comptabilite, direction)
  const isViewAllowed = navItems.some(n => n.key === view);

  // Chargement (et relance) des KPIs — extrait en callback pour que les vues
  // de tableau de bord puissent proposer un bouton « Réessayer » (ErreurKpis).
  const fetchKpis = useCallback(async () => {
    try {
      // Le filtre de période est transmis à l'API : les indicateurs, graphiques
      // et tableaux de bord reflètent automatiquement la période sélectionnée.
      const url = qsPeriode ? `/api/kpis?${qsPeriode}` : '/api/kpis';
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Erreur ${res.status} de l'API kpis`);
      const data = await res.json();
      setKpis(data);
      setErreurKpis(false);
    } catch {
      // Échec HTTP ou réseau : état d'erreur dédié (bandeau + Réessayer dans
      // les vues Direction / Technique / Comptabilité), jamais un squelette
      // éternel. Le proxy gère déjà la redirection 401.
      console.error('[KPIS] Chargement impossible');
      setKpis(null);
      setErreurKpis(true);
    } finally {
      setLoadingKpis(false);
    }
  }, [qsPeriode]);

  useEffect(() => {
    if (isAuthenticated) fetchKpis();
  }, [isAuthenticated, fetchKpis]);

  function handleDossierCreated() {
    setFormOpen(false);
    setFormKey(k => k + 1);
    // Re-fetch KPIs (avec la période sélectionnée) via le même chemin
    // d'état (succès / erreur) que le chargement initial.
    fetchKpis();
  }

  // Group nav items by section
  const sections = navItems.reduce<Record<string, typeof navItems>>((acc, item) => {
    const section = item.section || 'OTHER';
    if (!acc[section]) acc[section] = [];
    acc[section].push(item);
    return acc;
  }, {});

  // Loading state
  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-brand-600 border-t-transparent" />
          <p className="text-sm text-muted-foreground">Chargement...</p>
        </div>
      </div>
    );
  }

  // Chargement des niveaux d'accès (APRÈS tous les hooks) : écran bref et
  // cohérent — aucun menu qui s'affiche puis se réduit (pas de changement
  // visuel incohérent pendant la restauration de session).
  if (isAuthenticated && !niveaux) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-brand-600 border-t-transparent" />
          <p className="text-sm text-muted-foreground">Chargement des accès…</p>
        </div>
      </div>
    );
  }

  return (
    // Niveaux d'accès partagés aux vues (masquage des actions en Consultation)
    <NiveauxProvider niveaux={niveaux ?? {}}>
    <div className="h-dvh flex overflow-hidden bg-background">
      {/* Mobile overlay */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 bg-black/30 lg:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      {/* Sidebar — bleu nuit (identité de la connexion) : surface sombre
          constante dans les deux thèmes, navigation claire et hiérarchisée */}
      <aside className={cn(
        'fixed inset-y-0 left-0 z-50 w-64 bg-sidebar text-sidebar-foreground border-r border-sidebar-border flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 lg:shadow-none shadow-xl',
        sidebarOpen ? 'translate-x-0' : '-translate-x-full'
      )}>
        {/* Logo */}
        <div className="p-4 border-b border-sidebar-border flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white shadow-md shadow-brand-600/30 border border-sidebar-border">
              <img src="/icon-192.png" alt="Logo InnovA" width={26} height={26} />
            </div>
            <div>
              <h1 className="font-bold text-sm leading-tight">InnovA</h1>
              <p className="text-[10px] text-sidebar-foreground/60">Suivi des Dossiers Santé</p>
            </div>
          </div>
          <Button variant="ghost" size="icon" className="lg:hidden h-7 w-7 text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-white" aria-label="Fermer le menu de navigation" onClick={() => setSidebarOpen(false)}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        {/* Navigation grouped by section */}
        <ScrollArea className="min-h-0 flex-1 py-2">
          <nav className="space-y-3 px-3">
            {Object.entries(sections).map(([section, items]) => (
              <div key={section}>
                <p className="text-[10px] font-semibold text-sidebar-foreground/45 uppercase tracking-wider px-3 mb-1">{section}</p>
                <div className="space-y-0.5">
                  {items.map((item) => {
                    const Icon = item.icon;
                    const active = view === item.key;
                    return (
                      // Navigation par URL réelles : chaque module possède une
                      // adresse stable (/?vue=<clé>), ouvrable dans un nouvel
                      // onglet et restaurée à l'identique par F5/Ctrl+R.
                      <Link
                        key={item.key}
                        href={`/?vue=${item.key}`}
                        onClick={() => setSidebarOpen(false)}
                        className={cn(
                          'w-full flex items-center gap-3 px-3 py-2 rounded-xl text-sm font-medium transition-all',
                          active
                            ? 'bg-brand-600 text-white shadow-md shadow-brand-950/40'
                            : 'text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-foreground'
                        )}
                      >
                        <Icon className={cn('h-4 w-4 shrink-0', active ? 'text-white' : 'text-sidebar-foreground/55 group-hover:text-sidebar-foreground')} />
                        <span className="flex-1 text-left">{item.label}</span>
                        {item.badge && (
                          <Badge variant="outline" className="text-[9px] h-4 px-1.5 border-transparent bg-white/10 text-sidebar-foreground">
                            {item.badge}
                          </Badge>
                        )}
                      </Link>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        </ScrollArea>

        {/* Footer */}
        <div className="p-3 border-t border-sidebar-border">
          {canCreateDossier && (
            <Dialog open={formOpen} onOpenChange={setFormOpen}>
              <DialogTrigger asChild>
                <Button className="w-full rounded-full bg-brand-600 hover:bg-brand-500 text-xs h-9 shadow-md shadow-brand-950/40">
                  <Plus className="h-3.5 w-3.5 mr-1.5" />
                  Nouveau dossier
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                  <DialogTitle>Enregistrer un nouveau dossier</DialogTitle>
                </DialogHeader>
                <DossierForm key={formKey} onSuccess={handleDossierCreated} />
              </DialogContent>
            </Dialog>
          )}
          <div className="px-3 py-2 mt-2 rounded-xl bg-white/5">
            <p className="text-[10px] text-sidebar-foreground/55">InnovA v2.0</p>
            <p className="text-[10px] text-sidebar-foreground/45">{new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}</p>
          </div>
        </div>
      </aside>

      {/* Main content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top bar — figée : le shell est en hauteur bornée (h-screen +
            overflow-hidden) et le défilement se fait DANS <main> ci-dessous */}
        <header className="h-14 border-b bandeau-innova flex items-center px-4 gap-3 shrink-0">
          <Button variant="ghost" size="icon" className="lg:hidden h-8 w-8" aria-label="Ouvrir le menu de navigation" onClick={() => setSidebarOpen(true)}>
            <Menu className="h-5 w-5" />
          </Button>
          <div className="flex items-center gap-2">
            {(() => {
              // La vue « profil » (menu utilisateur) n'est pas dans la sidebar :
              // titre et icône dédiés, cohérents avec /?vue=profil.
              const Icon = view === 'profil' ? Users : navItems.find(n => n.key === view)?.icon || LayoutDashboard;
              return <Icon className="h-4 w-4 text-brand-600 dark:text-brand-400" />;
            })()}
            <h2 className="font-semibold text-sm">
              {view === 'profil' ? 'Mon Profil' : navItems.find(n => n.key === view)?.label || 'InnovA'}
            </h2>
          </div>
          <div className="ml-auto flex items-center gap-2">
            {/* Badge d'environnement véridique : l'ancien « En ligne » fixe ne
                mesurait aucun état réseau et induisait en erreur. En
                démonstration (NEXT_PUBLIC_ENV_DEMO=OUI — même variable que le
                bloc des comptes de démonstration de la connexion), on annonce
                l'environnement clairement ; ailleurs rien n'est affiché. */}
            {process.env.NEXT_PUBLIC_ENV_DEMO === 'OUI' && (
              <Badge variant="outline" className="text-[10px] border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40">
                <span className="mr-1 h-1.5 w-1.5 rounded-full bg-amber-500 inline-block" />
                Environnement de démonstration
              </Badge>
            )}
            {/* Workflow REÇU 2026-12 : notifications in-app (compteur non lues,
                liste, marquer comme lu, actualisation sans reconnexion). */}
            <NotificationsCloche />
            <ThemeToggle />
            <UserMenu onProfilClick={() => router.push(`/?vue=profil`)} />
          </div>
        </header>

        {/* Barre de filtre par période — réutilisable, visible sur les vues concernées */}
        {isViewAllowed && VUES_AVEC_PERIODE.includes(view) && (
          <div className="border-b bg-muted/30 px-4 py-2 flex justify-start lg:justify-end shrink-0">
            <PeriodFilter dateRefLabel={DATE_REFERENCE_PAR_VUE[view]} />
          </div>
        )}

        {/* Page content — garde : ne rien rendre si la vue n'est pas autorisée */}
        <main className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6">
          {isViewAllowed && view === 'direction' && <DirectionView kpis={kpis} loading={loadingKpis} erreur={erreurKpis} onReessayer={fetchKpis} />}
          {isViewAllowed && view === 'dossiers' && <DossiersView />}
          {isViewAllowed && view === 'technique' && <TechniqueView kpis={kpis} loading={loadingKpis} erreur={erreurKpis} onReessayer={fetchKpis} />}
          {isViewAllowed && view === 'comptabilite' && <ComptabiliteView kpis={kpis} loading={loadingKpis} erreur={erreurKpis} onReessayer={fetchKpis} />}
          {isViewAllowed && view === 'import' && <ImportView />}
          {isViewAllowed && view === 'reporting' && <ReportingView />}
          {isViewAllowed && view === 'ia' && <IaView />}
          {isViewAllowed && view === 'chat' && <div className="h-[calc(100vh-8rem)] rounded-xl border bg-card overflow-hidden shadow-sm"><AssistantView /></div>}
          {isViewAllowed && view === 'portail' && <PortailView />}
          {isViewAllowed && view === 'assures' && <AssuresView userRole={role || ''} />}
          {isViewAllowed && view === 'prestataires' && <PrestatairesView userRole={role || ''} />}
          {isViewAllowed && view === 'societes' && <SocietesView userRole={role || ''} />}
          {isViewAllowed && view === 'utilisateurs' && <UtilisateursView />}
          {isViewAllowed && view === 'permissions' && <PermissionsView />}
          {view === 'profil' && <ProfilView />}
          {isViewAllowed && view === 'configuration' && <ConfigurationView />}
          {isViewAllowed && view === 'journal' && <JournalView />}
          {isViewAllowed && view === 'sante' && <SanteView />}
          {isViewAllowed && view === 'kpi-collaborateurs' && <KpiCollaborateursView />}
          {isViewAllowed && view === 'ma-performance' && <MaPerformanceView />}
          {isViewAllowed && view === 'aide' && <AideView />}
        </main>
      </div>
    </div>
    </NiveauxProvider>
  );
}