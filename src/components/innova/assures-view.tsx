'use client';

/**
 * Vue Assurés (refactoring P2 : le monolithe de 847 lignes est découpé dans
 * le dossier `assures/`).
 *
 * Rôle de cette page principale :
 *  - orchestration : le hook useAssuresData centralise l'état et les
 *    traitements (listing, filtres, CRUD, import) ;
 *  - délégation : statistiques (stats-cards), barre d'actions (toolbar),
 *    registre des familles (familles-table) et formulaire (assure-form-dialog) ;
 *  - onglet « Budgets par famille » : budget annuel de chaque famille, saisi
 *    sur l'assuré principal, regroupé par société (budgets-familles).
 * Les rôles éditeurs (ADMINISTRATEUR / TECHNIQUE) conservent l'accès aux
 * actions ; le comportement observable est verrouillé par le test de
 * caractérisation assures-view.test.tsx.
 */
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useOngletUrl } from '@/lib/use-url-state';
import { useAssuresData } from './assures/use-assures-data';
import BudgetsFamilles from './assures/budgets-familles';
import StatsCards from './assures/stats-cards';
import Toolbar from './assures/toolbar';
import FamillesTable from './assures/familles-table';
import AssureFormDialog from './assures/assure-form-dialog';
import ViewHeader from './view-header';

export default function AssuresView({ userRole }: { userRole: string }) {
  const canEdit = userRole === 'ADMINISTRATEUR' || userRole === 'TECHNIQUE';
  const d = useAssuresData();
  // Onglet actif dans l'URL (/?vue=assures&onglet=budgets) : restauré par
  // F5/Ctrl+R, partage de lien et retour arrière — même convention que les
  // vues Technique / Reporting (avant : Tabs defaultValue, l'onglet consulté
  // était perdu à chaque actualisation).
  const [onglet, setOnglet] = useOngletUrl(['familles', 'budgets'], 'familles');

  return (
    <div className="space-y-6">
      <ViewHeader
        titre="Assurés"
        description="Registre des bénéficiaires : assuré principal et ayants droit (conjoints, enfants) rattachés aux sociétés clientes. Dépliez une famille pour voir ses ayants droit, ajoutez ou modifiez un bénéficiaire."
      />
      {/* ─── Onglets : registre des familles / budgets par société ─── */}
      <Tabs value={onglet} onValueChange={setOnglet} className="space-y-6">
        <TabsList>
          <TabsTrigger value="familles">Familles</TabsTrigger>
          <TabsTrigger value="budgets">Budgets par famille</TabsTrigger>
        </TabsList>

        <TabsContent value="familles" className="space-y-6 mt-0">
      {/* ─── Stats ─── */}
      <StatsCards
        nbPrincipaux={d.nbPrincipaux}
        nbConjoints={d.nbConjoints}
        nbEnfants={d.nbEnfants}
        societesCouvertes={d.societesCouvertes}
      />

      {/* ─── Actions ─── */}
      <Toolbar
        search={d.search}
        onSearchChange={d.changerRecherche}
        filterSociete={d.filterSociete}
        onFilterSocieteChange={d.changerFiltreSociete}
        filterType={d.filterType}
        onFilterTypeChange={d.changerFiltreType}
        societes={d.societes}
        canEdit={canEdit}
        onNouveau={d.openCreate}
        importerFichier={d.importerFichier}
      />

      {/* ─── Table des familles ─── */}
      <FamillesTable
        familles={d.filteredFamilies}
        loading={d.loading}
        expandedFamilies={d.expandedFamilies}
        toggleFamily={d.toggleFamily}
        canEdit={canEdit}
        saving={d.saving}
        supprimer={d.supprimer}
        openEdit={d.openEdit}
        pagination={d.pagination}
        changerPage={d.changerPage}
        totalBeneficiaires={d.nbPrincipaux + d.nbConjoints + d.nbEnfants}
      />
        </TabsContent>

        <TabsContent value="budgets" className="mt-0">
          <BudgetsFamilles societes={d.societes} canEdit={canEdit} />
        </TabsContent>
      </Tabs>

      {/* ─── Dialog : Formulaire ─── */}
      <AssureFormDialog
        open={d.dialogOpen}
        onOpenChange={d.setDialogOpen}
        editing={d.editingAssure}
        societes={d.societes}
        principaux={d.principaux}
        saving={d.saving}
        onEnregistrer={d.enregistrer}
        formSocieteId={d.formSocieteId} onFormSocieteIdChange={d.setFormSocieteId}
        formNom={d.formNom} onFormNomChange={d.setFormNom}
        formPrenom={d.formPrenom} onFormPrenomChange={d.setFormPrenom}
        formNSS={d.formNSS} onFormNSSChange={d.setFormNSS}
        formMatricule={d.formMatricule} onFormMatriculeChange={d.setFormMatricule}
        formTypeBenef={d.formTypeBenef} onFormTypeBenefChange={d.setFormTypeBenef}
        formAssurePrincipalId={d.formAssurePrincipalId} onFormAssurePrincipalIdChange={d.setFormAssurePrincipalId}
        formCodeFamille={d.formCodeFamille} onFormCodeFamilleChange={d.setFormCodeFamille}
        formDateNaissance={d.formDateNaissance} onFormDateNaissanceChange={d.setFormDateNaissance}
        formSexe={d.formSexe} onFormSexeChange={d.setFormSexe}
        formDateEffet={d.formDateEffet} onFormDateEffetChange={d.setFormDateEffet}
        formBareme={d.formBareme} onFormBaremeChange={d.setFormBareme}
        formTelephone={d.formTelephone} onFormTelephoneChange={d.setFormTelephone}
        formEmail={d.formEmail} onFormEmailChange={d.setFormEmail}
        formAdresse={d.formAdresse} onFormAdresseChange={d.setFormAdresse}
        formActif={d.formActif} onFormActifChange={d.setFormActif}
      />
    </div>
  );
}
