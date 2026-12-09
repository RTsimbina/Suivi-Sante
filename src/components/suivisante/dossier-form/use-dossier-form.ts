'use client';

/**
 * Hook du formulaire de création de dossier (refactoring P2 — extrait du
 * monolithe dossier-form.tsx) : référentiels (sociétés, gestionnaires,
 * assurés, prestataires), champs du formulaire, calcul debouncé du ticket
 * modérateur via /api/technique/baremes, gestion des justificatifs et
 * soumission séquencée (POST dossier + PATCH champs additionnels + uploads).
 * Le numéro de dossier est généré CÔTÉ SERVEUR (fix audit P2 : avant,
 * total+1 calculé ici sur la liste — source de doublons dès deux créations
 * simultanées).
 */
import { useState, useRef, useCallback, useEffect } from 'react';
import { toast } from 'sonner';
import { getParentType } from '@/lib/prestations';
import type {
  Societe, Gestionnaire, AssureOption, PrestataireOption, CalculResult, UploadedFile,
} from './types';

interface UseDossierFormOptions {
  onSuccess?: () => void;
  defaultCategorie?: 'REMBOURSEMENT_ASSURE' | 'REGLEMENT_PRESTATAIRE';
}

export function useDossierForm({ onSuccess, defaultCategorie }: UseDossierFormOptions) {
  const [societes, setSocietes] = useState<Societe[]>([]);
  const [gestionnaires, setGestionnaires] = useState<Gestionnaire[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploadingFiles, setUploadingFiles] = useState<string[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  // Champs du formulaire
  const [beneficiaire, setBeneficiaire] = useState('');
  const [assure, setAssure] = useState('');
  const [nSS, setNSS] = useState('');
  const [societeId, setSocieteId] = useState('');
  const [dateSoins, setDateSoins] = useState('');
  const [prestataire, setPrestataire] = useState('');
  const [assuresList, setAssuresList] = useState<AssureOption[]>([]);
  const [prestatairesList, setPrestatairesList] = useState<PrestataireOption[]>([]);
  const [typeDossier, setTypeDossier] = useState('');
  const [montantReclame, setMontantReclame] = useState('');
  const [moyenPaiement, setMoyenPaiement] = useState('');
  const [observations, setObservations] = useState('');
  const [categorieDossier, setCategorieDossier] = useState(defaultCategorie || '');
  // ─── Cartographie réception TP — factures individuelles regroupées ────────
  // Un même numéro TP peut regrouper PLUSIEURS factures individuelles :
  // chacune garde son numéro et son montant ; le montant global du dossier
  // EST la somme de ses factures (calculée ici, contrôlée côté serveur).
  const [numeroTP, setNumeroTP] = useState('');
  const [factures, setFactures] = useState<{ numeroFacture: string; montant: string }[]>([
    { numeroFacture: '', montant: '' },
  ]);
  // ─── Cartographie réception RD — pièces justificatives déclarées ──────────
  // Nombre de pièces déclarées par l'assuré (concordance contrôlée avec les
  // justificatifs réellement enregistrés).
  const [nombrePiecesDeclare, setNombrePiecesDeclare] = useState('');
  // Cartographie RD : référence principale de la demande — les pièces
  // justificatives sont déposées sous ce numéro (miroir du numéro TP).
  const [numeroDemande, setNumeroDemande] = useState('');
  const [dateReception, setDateReception] = useState(new Date().toISOString().split('T')[0]);
  const [files, setFiles] = useState<UploadedFile[]>([]);

  // Ticket modérateur auto-calculation
  const [calculResult, setCalculResult] = useState<CalculResult | null>(null);
  const [calculLoading, setCalculLoading] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    fetch('/api/dossiers/societes').then(r => r.json()).then(setSocietes).catch(() => {});
    fetch('/api/dossiers/gestionnaires?service=ACCUEIL').then(r => r.json()).then(setGestionnaires).catch(() => {});
    fetch('/api/assures?limit=200').then(r => r.json()).then(data => setAssuresList(data.assures || [])).catch(() => {});
    fetch('/api/prestataires?limit=200').then(r => r.json()).then(data => setPrestatairesList(data.prestataires || [])).catch(() => {});
  }, []);

  // Debounced barème calculation
  const fetchCalcul = useCallback(async () => {
    if (!societeId || !typeDossier || !montantReclame || parseFloat(montantReclame) <= 0) {
      setCalculResult(null);
      return;
    }
    setCalculLoading(true);
    try {
      const baremesBody: Record<string, unknown> = {
          societeId,
          prestation: getParentType(typeDossier),
          montantReclame: parseFloat(montantReclame),
        };
        // Passer assureId et prestataireId pour la vérification du plafond annuel
        if (assure) baremesBody.assureId = assure;
        if (prestataire) baremesBody.prestataireId = prestataire;

      const res = await fetch('/api/technique/baremes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(baremesBody),
      });
      if (!res.ok) {
        setCalculResult(null);
        return;
      }
      const data = await res.json();
      setCalculResult(data);
    } catch {
      setCalculResult(null);
    } finally {
      setCalculLoading(false);
    }
  }, [societeId, typeDossier, montantReclame, assure, prestataire]);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!societeId || !typeDossier || !montantReclame || parseFloat(montantReclame) <= 0) {
      setCalculResult(null);
      return;
    }
    debounceRef.current = setTimeout(() => {
      fetchCalcul();
    }, 500);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [societeId, typeDossier, montantReclame, assure, prestataire, fetchCalcul]);

  // Sélection d'un assuré : préremplit N° SS et société (comportement du monolithe)
  function choisirAssure(sel: string) {
    setAssure(sel);
    const found = assuresList.find(a => a.id === sel);
    if (found) {
      setNSS(found.nSS || '');
      if (!societeId && found.societeId) setSocieteId(found.societeId);
    }
  }

  // ─── Cartographie TP : le bénéficiaire du règlement EST le prestataire ────
  // Le nom est dérivé de la sélection dans le référentiel (jamais recopié à
  // la main) — sélection vidée ⇒ bénéficiaire vidé. En RD, le champ reste la
  // saisie libre du bénéficiaire des soins (patient, possiblement rattaché).
  function choisirPrestataire(sel: string) {
    setPrestataire(sel);
    if (categorieDossier === 'REGLEMENT_PRESTATAIRE') {
      setBeneficiaire(prestatairesList.find(p => p.id === sel)?.nom ?? '');
    }
  }

  function addFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const newFiles = Array.from(e.target.files || []);
    // Cartographie : en TP le justificatif attendu est LA facture du
    // prestataire (pré-sélectionnée) ; en RD les pièces sont hétérogènes
    // (ordonnance, facture, décompte…) — type « AUTRE » à préciser.
    const typeDefaut = categorieDossier === 'REGLEMENT_PRESTATAIRE' ? 'FACTURE' : 'AUTRE';
    const uploaded: UploadedFile[] = newFiles.map(f => ({
      file: f, type: typeDefaut, id: Math.random().toString(36).slice(2),
    }));
    setFiles(prev => [...prev, ...uploaded]);
    if (fileRef.current) fileRef.current.value = '';
  }

  function removeFile(id: string) { setFiles(prev => prev.filter(f => f.id !== id)); }
  function updateFileType(id: string, type: string) { setFiles(prev => prev.map(f => f.id === id ? { ...f, type } : f)); }

  // ─── Factures individuelles du numéro TP (flux Règlement Prestataire) ─────
  // Montant global du dossier = somme des factures ; propager automatiquement
  // au champ « montant réclamé » (le calcul du ticket modérateur suit).
  function majFacture(index: number, champ: 'numeroFacture' | 'montant', valeur: string) {
    setFactures(prev => {
      const next = prev.map((f, i) => (i === index ? { ...f, [champ]: valeur } : f));
      if (categorieDossier === 'REGLEMENT_PRESTATAIRE') {
        const total = sommeFacturesSaisies(next);
        setMontantReclame(total > 0 ? String(total) : '');
      }
      return next;
    });
  }
  function ajouterFacture() {
    setFactures(prev => [...prev, { numeroFacture: '', montant: '' }]);
  }
  function supprimerFacture(index: number) {
    setFactures(prev => {
      const next = prev.filter((_, i) => i !== index);
      const final = next.length > 0 ? next : [{ numeroFacture: '', montant: '' }];
      if (categorieDossier === 'REGLEMENT_PRESTATAIRE') {
        const total = sommeFacturesSaisies(final);
        setMontantReclame(total > 0 ? String(total) : '');
      }
      return final;
    });
  }
  function sommeFacturesSaisies(lignes: { montant: string }[]): number {
    return Math.round(lignes.reduce((t, f) => t + (parseFloat(f.montant) || 0), 0) * 100) / 100;
  }
  const totalFactures = sommeFacturesSaisies(factures);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const estReglement = categorieDossier === 'REGLEMENT_PRESTATAIRE';
    const montantFinal = estReglement ? totalFactures : parseFloat(montantReclame);
    if (!beneficiaire || !societeId || !typeDossier || !dateReception || !(montantFinal > 0)) {
      toast.error('Veuillez remplir les champs obligatoires (*)');
      return;
    }
    // Cartographie — « Vérifier la validité de la date » (spécification TP et
    // RD) : une date de réception/demande dans le futur est une erreur de
    // saisie (le sélecteur la borne déjà ; garde au cas de saisie manuelle).
    if (dateReception > new Date().toISOString().split('T')[0]) {
      toast.error('La date de réception (RD : date de demande) ne peut pas être dans le futur');
      return;
    }
    // Cartographie TP : le prestataire est la contrepartie du règlement — il
    // doit être sélectionné dans le référentiel (contrôle serveur en doublon).
    if (estReglement && !prestataire) {
      toast.error('Le prestataire est obligatoire pour un règlement prestataire (TP)');
      return;
    }
    // Cartographie TP : le numéro TP est la référence principale du flux —
    // les factures individuelles sont regroupées sous ce numéro.
    if (estReglement && !numeroTP.trim()) {
      toast.error('Le numéro TP (référence principale) est obligatoire pour un règlement prestataire (TP)');
      return;
    }
    // Cartographie RD : le numéro de demande est la référence principale du
    // flux — les pièces justificatives sont déposées sous ce numéro.
    if (categorieDossier === 'REMBOURSEMENT_ASSURE' && !numeroDemande.trim()) {
      toast.error('Le numéro de demande (référence principale) est obligatoire pour un remboursement assuré (RD)');
      return;
    }
    // Cartographie TP : chaque facture individuelle garde son numéro et son
    // montant — aucune ligne incomplète n'est envoyée au serveur.
    const facturesTp: { numeroFacture: string; montant: number }[] = [];
    if (estReglement) {
      for (const ligne of factures) {
        if (!ligne.numeroFacture.trim()) {
          toast.error('Chaque facture individuelle doit porter son numéro');
          return;
        }
        const montant = parseFloat(ligne.montant);
        if (!(montant > 0)) {
          toast.error(`La facture « ${ligne.numeroFacture.trim()} » doit avoir un montant positif`);
          return;
        }
        facturesTp.push({ numeroFacture: ligne.numeroFacture.trim(), montant });
      }
    }
    // Cartographie RD : nombre de pièces déclaré (entier ≥ 0 si renseigné).
    let nbPieces: number | undefined;
    if (nombrePiecesDeclare) {
      nbPieces = parseInt(nombrePiecesDeclare, 10);
      if (Number.isNaN(nbPieces) || nbPieces < 0) {
        toast.error('Le nombre de pièces doit être un entier supérieur ou égal à 0');
        return;
      }
    }
    setLoading(true);
    try {
      // FIX audit P2 : le numéro de dossier est généré CÔTÉ SERVEUR
      // (POST /api/dossiers — avant : total+1 calculé ici sur la liste,
      // source de doublons dès deux créations simultanées).
      const postData: Record<string, unknown> = {
        dateReception,
        societeId,
        beneficiaire,
        typeDossier,
        categorieDossier: categorieDossier || undefined,
        montantReclame: montantFinal,
        gestionnaireAccueilId: gestionnaires[0]?.id || null,
        assureId: assure || undefined,
        prestataireId: prestataire || undefined,
        // ─── Cartographie TP — factures individuelles regroupées ────────────
        numeroTP: numeroTP || undefined,
        factures: facturesTp.length > 0 ? facturesTp : undefined,
        // ─── Cartographie RD — pièces déclarées ─────────────────────────────
        nombrePiecesDeclare: nbPieces,
        // ─── Cartographie RD — référence principale de la demande ───────────
        numeroDemande: numeroDemande || undefined,
      };

      // Auto-fill ticket modérateur fields if calculation is available
      if (calculResult) {
        postData.montantValide = calculResult.calcul.montantRembourse;
        postData.ticketModerateur = calculResult.calcul.ticketModerateur;
      }

      const res = await fetch('/api/dossiers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(postData),
      });

      if (!res.ok) {
        const err = await res.json();
        // Afficher les erreurs de plafond de manière spécifique
        if (err.plafondAtteint) {
          throw new Error(err.error || 'Plafond de couverture atteint');
        }
        throw new Error(err.error || 'Erreur de création');
      }

      const dossier = await res.json();

      // Afficher les alertes de plafond dans un toast
      if (dossier.plafondCheck?.alertes?.length > 0) {
        for (const alerte of dossier.plafondCheck.alertes) {
          if (alerte.type === 'danger' || alerte.type === 'warning') {
            toast.warning(alerte.message);
          }
        }
      }

      // Mettre à jour les champs additionnels (ceux qui ne sont pas dans le POST)
      const updateData: Record<string, unknown> = {};
      if (nSS) updateData.nSS = nSS;
      if (prestataire) updateData.prestataireId = prestataire;
      if (dateSoins) updateData.dateSoins = new Date(dateSoins);
      if (moyenPaiement) updateData.moyenPaiement = moyenPaiement;
      if (observations) updateData.observations = observations;

      if (Object.keys(updateData).length > 0) {
        await fetch(`/api/dossiers/${dossier.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(updateData),
        });
      }

      // Uploader les justificatifs
      if (files.length > 0) {
        setUploadingFiles(files.map(f => f.id));
        for (const f of files) {
          try {
            const fd = new FormData();
            fd.append('file', f.file);
            fd.append('dossierId', dossier.id);
            fd.append('type', f.type);
            await fetch('/api/upload', { method: 'POST', body: fd });
          } catch { /* skip individual errors */ }
          setUploadingFiles(prev => prev.filter(x => x !== f.id));
        }
      }

      toast.success(`Dossier ${dossier.numeroDossier} créé avec succès`);
      // Reset
      setBeneficiaire(''); setAssure(''); setNSS(''); setSocieteId(''); setDateSoins('');
      setPrestataire(''); setTypeDossier(''); setCategorieDossier(''); setMontantReclame(''); setMoyenPaiement(''); setObservations('');
      setNumeroTP('');
      setFactures([{ numeroFacture: '', montant: '' }]);
      setNombrePiecesDeclare('');
      setNumeroDemande('');
      setDateReception(new Date().toISOString().split('T')[0]);
      setFiles([]);
      setCalculResult(null);
      onSuccess?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erreur lors de la création');
    } finally {
      setLoading(false);
    }
  }

  return {
    // référentiels
    societes, gestionnaires, assuresList, prestatairesList,
    // champs
    beneficiaire, setBeneficiaire,
    assure, choisirAssure,
    nSS, setNSS,
    societeId, setSocieteId,
    dateSoins, setDateSoins,
    prestataire, setPrestataire, choisirPrestataire,
    typeDossier, setTypeDossier,
    montantReclame, setMontantReclame,
    moyenPaiement, setMoyenPaiement,
    observations, setObservations,
    categorieDossier, setCategorieDossier,
    // cartographie TP — factures individuelles regroupées sous le numéro TP
    numeroTP, setNumeroTP,
    factures, ajouterFacture, supprimerFacture, majFacture, totalFactures,
    // cartographie RD — pièces justificatives déclarées sous le numéro de
    // demande (référence principale du flux)
    nombrePiecesDeclare, setNombrePiecesDeclare,
    numeroDemande, setNumeroDemande,
    dateReception, setDateReception,
    // calcul
    calculResult, calculLoading,
    // justificatifs
    files, uploadingFiles, fileRef, addFiles, removeFile, updateFileType,
    // soumission
    loading, handleSubmit,
  };
}
