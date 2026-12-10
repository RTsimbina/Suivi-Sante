'use client';

/**
 * Onglet « Budgets par famille » de la vue Assurés (demande de gestion) :
 * pour UNE société cliente, chaque famille (assuré PRINCIPAL + ses ayants
 * droit) peut porter un budget annuel. La consommation (montants payés des
 * dossiers de la famille) est recalculée par l'API — jamais saisie ici.
 *
 * Présentateur : le sélecteur de société pilote la vue (« selon la société où
 * travaille l'assuré principal »), le tableau permet la saisie du budget par
 * famille avec contrôle de dépassement visuel (barre + badge), et les
 * totaux de la société sont affichés en tête. Les montants sont formatés
 * localement (fr-FR + « Ar ») — la lib money tire @prisma/client, réservée
 * au serveur.
 */
import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Loader2, Users, Wallet, PiggyBank, Coins } from 'lucide-react';
import { toast } from 'sonner';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { FamilleBudget, FamilleBudgetsReponse, Societe } from './types';

/** Formatage montant (fr-FR + Ar) — les montants arrivent en number. */
function montantAr(n: number | null): string {
  if (n === null) return '—';
  return `${n.toLocaleString('fr-FR')} Ar`;
}

interface BudgetsFamillesProps {
  societes: Societe[];
  canEdit: boolean;
}

export default function BudgetsFamilles({ societes, canEdit }: BudgetsFamillesProps) {
  const [societeId, setSocieteId] = useState('');
  const [familles, setFamilles] = useState<FamilleBudget[]>([]);
  const [totaux, setTotaux] = useState<FamilleBudgetsReponse['totaux'] | null>(null);
  const [loading, setLoading] = useState(false);
  const [erreur, setErreur] = useState(false);
  // Brouillons d'édition (chaîne saisie) + ligne en cours d'enregistrement
  const [brouillons, setBrouillons] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);

  // Auto-sélection : la première société de la liste (le référentiel est déjà
  // chargé par la vue mère), sans écraser un choix utilisateur.
  useEffect(() => {
    if (!societeId && societes.length > 0) setSocieteId(societes[0].id);
  }, [societes, societeId]);

  const charger = useCallback(async (sid: string) => {
    if (!sid) return;
    setLoading(true);
    setErreur(false);
    try {
      const res = await fetch(`/api/assures/budgets?societeId=${encodeURIComponent(sid)}`);
      if (!res.ok) throw new Error(`Erreur ${res.status}`);
      const data: FamilleBudgetsReponse = await res.json();
      setFamilles(data.familles);
      setTotaux(data.totaux);
      setBrouillons({});
    } catch {
      // Échec HTTP ou réseau : bandeau d'erreur avec bouton Réessayer —
      // jamais une liste vide qui ressemblerait à « aucune famille ».
      setErreur(true);
      toast.error('Impossible de charger les budgets de la société.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (societeId) charger(societeId);
  }, [societeId, charger]);

  async function enregistrer(f: FamilleBudget) {
    const brut = (brouillons[f.id] ?? '').trim();
    // Champ vide = retrait du budget (null) ; sinon nombre >= 0 (validé par Zod côté serveur)
    const valeur = brut === '' ? null : Number(brut);
    setSavingId(f.id);
    try {
      const res = await fetch('/api/assures/budgets', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assureId: f.id, budgetAnnuel: valeur }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.erreur || 'Erreur réseau');
      toast.success(data.message || 'Budget enregistré.');
      await charger(societeId);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erreur lors de l’enregistrement.');
    } finally {
      setSavingId(null);
    }
  }

  const societeNom = societes.find((s) => s.id === societeId)?.nom;

  return (
    <div className="space-y-4">
      {/* ─── Sélecteur de société (regroupement demandé) ─── */}
      <div className="flex flex-col sm:flex-row gap-3 sm:items-center justify-between">
        <div className="flex items-center gap-2">
          <label htmlFor="budget-societe" className="text-sm font-medium whitespace-nowrap">
            Société :
          </label>
          <select
            id="budget-societe"
            value={societeId}
            onChange={(e) => setSocieteId(e.target.value)}
            className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          >
            {societes.length === 0 && <option value="">Aucune société</option>}
            {societes.map((s) => (
              <option key={s.id} value={s.id}>{s.nom}</option>
            ))}
          </select>
        </div>
        {societeNom && (
          <p className="text-xs text-muted-foreground">
            Budgets des familles dont l’assuré principal travaille chez {societeNom}
          </p>
        )}
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
        </div>
      ) : erreur ? (
        <Card>
          <CardContent className="text-center py-12">
            <AlertTriangle className="h-8 w-8 mx-auto mb-2 text-red-500" />
            <p className="text-sm font-medium">Impossible de charger les budgets</p>
            <Button variant="outline" size="sm" className="mt-3" onClick={() => charger(societeId)}>
              Réessayer
            </Button>
          </CardContent>
        </Card>
      ) : familles.length === 0 ? (
        <Card>
          <CardContent className="text-center py-12 text-muted-foreground">
            <Users className="h-10 w-10 mx-auto mb-2 opacity-30" />
            <p className="text-sm">Aucune famille budgétée possible : cette société n’a pas d’assuré principal enregistré</p>
            <p className="text-xs mt-1">Ajoutez d’abord des assurés dans l’onglet « Familles ».</p>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* ─── Totaux de la société ─── */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCarte icone={PiggyBank} label="Budget total" valeur={montantAr(totaux ? totaux.budgetTotal : null)} />
            <StatCarte icone={Coins} label="Consommé (dossiers payés)" valeur={montantAr(totaux ? totaux.consommeTotal : null)} />
            <StatCarte
              icone={Wallet}
              label="Reste global"
              valeur={montantAr(totaux ? totaux.budgetTotal - totaux.consommeTotal : null)}
              alerte={!!totaux && totaux.budgetTotal - totaux.consommeTotal < 0}
            />
            <StatCarte
              icone={Users}
              label="Familles sans budget"
              valeur={totaux ? String(totaux.famillesSansBudget) : '—'}
            />
          </div>

          {/* ─── Tableau : une ligne par famille ─── */}
          <Card className="border shadow-sm">
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/30">
                      <th className="text-left py-2.5 px-3 text-[11px] font-semibold text-muted-foreground uppercase">Famille</th>
                      <th className="text-left py-2.5 px-3 text-[11px] font-semibold text-muted-foreground uppercase hidden md:table-cell">Matricule</th>
                      <th className="text-left py-2.5 px-3 text-[11px] font-semibold text-muted-foreground uppercase hidden lg:table-cell">Ayants droit</th>
                      <th className="text-left py-2.5 px-3 text-[11px] font-semibold text-muted-foreground uppercase">Budget annuel</th>
                      <th className="text-right py-2.5 px-3 text-[11px] font-semibold text-muted-foreground uppercase">Consommé</th>
                      <th className="text-right py-2.5 px-3 text-[11px] font-semibold text-muted-foreground uppercase hidden md:table-cell">Reste</th>
                      <th className="text-left py-2.5 px-3 text-[11px] font-semibold text-muted-foreground uppercase hidden xl:table-cell w-40">Avancement</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {familles.map((f) => (
                      <LigneBudget
                        key={f.id}
                        famille={f}
                        canEdit={canEdit}
                        saving={savingId === f.id}
                        brouillon={brouillons[f.id]}
                        onBrouillonChange={(v) => setBrouillons((b) => ({ ...b, [f.id]: v }))}
                        onEnregistrer={() => enregistrer(f)}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

// ─── Statistique simple (totaux) ─────────────────────────────────────────────

function StatCarte({ icone: Icone, label, valeur, alerte }: {
  icone: typeof Wallet;
  label: string;
  valeur: string;
  alerte?: boolean;
}) {
  return (
    <Card className={cn('border shadow-sm', alerte && 'border-red-300 dark:border-red-800')}>
      <CardContent className="p-3.5">
        <p className="text-[11px] text-muted-foreground flex items-center gap-1.5">
          <Icone className="h-3.5 w-3.5" /> {label}
        </p>
        <p className={cn('text-lg font-bold mt-0.5', alerte && 'text-red-600 dark:text-red-400')}>{valeur}</p>
      </CardContent>
    </Card>
  );
}

// ─── Ligne du tableau : budget éditable + barre de consommation ──────────────

function LigneBudget({
  famille: f,
  canEdit,
  saving,
  brouillon,
  onBrouillonChange,
  onEnregistrer,
}: {
  famille: FamilleBudget;
  canEdit: boolean;
  saving: boolean;
  brouillon?: string;
  onBrouillonChange: (v: string) => void;
  onEnregistrer: () => void;
}) {
  const valeurActuelle = brouillon ?? (f.budgetAnnuel === null ? '' : String(f.budgetAnnuel));
  const modifie = brouillon !== undefined && brouillon !== (f.budgetAnnuel === null ? '' : String(f.budgetAnnuel));
  const depasse = f.budgetAnnuel !== null && f.budgetUtilise > f.budgetAnnuel;
  const pourcentage = f.budgetAnnuel !== null && f.budgetAnnuel > 0
    ? Math.min(100, Math.round((f.budgetUtilise / f.budgetAnnuel) * 100))
    : null;

  const initiales = `${f.nom[0] ?? ''}${f.prenom ? f.prenom[0] : ''}`.toUpperCase();

  return (
    <tr className="hover:bg-muted/20 transition-colors">
      {/* Famille : l'assuré principal + le nombre de rattachés */}
      <td className="py-2.5 px-3">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0 bg-brand-100 text-brand-700 dark:bg-brand-950/40 dark:text-brand-300">
            {initiales}
          </div>
          <div className="min-w-0">
            <p className="font-medium text-sm truncate">{f.prenom ? `${f.prenom} ${f.nom}` : f.nom}</p>
            <p className="text-[11px] text-muted-foreground">Assuré principal</p>
          </div>
        </div>
      </td>
      <td className="py-2.5 px-3 text-xs text-muted-foreground font-mono hidden md:table-cell">{f.matricule || '—'}</td>
      <td className="py-2.5 px-3 text-xs text-muted-foreground hidden lg:table-cell">{f.nbAyantsDroit}</td>

      {/* Budget annuel : saisie locale + Enregistrer si modifié */}
      <td className="py-2.5 px-3">
        <div className="flex items-center gap-1.5">
          {canEdit ? (
            <>
              <Input
                type="number"
                min={0}
                step={1000}
                className="h-8 w-36 text-sm"
                value={valeurActuelle}
                onChange={(e) => onBrouillonChange(e.target.value)}
                aria-label={`Budget annuel de ${f.prenom ? `${f.prenom} ${f.nom}` : f.nom}`}
                // « Non budgétée » n'a de sens que sur une ligne sans budget
                placeholder={f.budgetAnnuel === null ? 'Non budgétée' : undefined}
              />
              {modifie && (
                <Button
                  size="sm"
                  className="h-8 px-2.5 bg-brand-600 hover:bg-brand-700 text-white"
                  onClick={onEnregistrer}
                  disabled={saving}
                >
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Enregistrer'}
                </Button>
              )}
            </>
          ) : (
            <span className="text-sm font-medium">{montantAr(f.budgetAnnuel)}</span>
          )}
        </div>
      </td>

      {/* Consommation recalculée par l'API (dossiers payés) */}
      <td className="py-2.5 px-3 text-right text-sm">{montantAr(f.budgetUtilise)}</td>
      <td className={cn('py-2.5 px-3 text-right text-sm hidden md:table-cell', depasse && 'text-red-600 dark:text-red-400 font-medium')}>
        {montantAr(f.reste)}
      </td>

      {/* Avancement : barre + badge de dépassement */}
      <td className="py-2.5 px-3 hidden xl:table-cell">
        {pourcentage === null ? (
          <span className="text-xs text-muted-foreground">—</span>
        ) : (
          <div className="flex items-center gap-2">
            <div className="h-2 flex-1 rounded-full bg-muted overflow-hidden">
              <div
                className={cn('h-full rounded-full', depasse ? 'bg-red-500' : 'bg-brand-500')}
                style={{ width: `${pourcentage}%` }}
              />
            </div>
            {depasse ? (
              <Badge className="text-[10px] bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-300">
                Dépassé
              </Badge>
            ) : (
              <span className="text-[11px] text-muted-foreground w-9 text-right">{pourcentage}%</span>
            )}
          </div>
        )}
      </td>
    </tr>
  );
}
