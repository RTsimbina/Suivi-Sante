-- ─── Circuit cible : DIC, exclusion partielle/totale, priorité, rapprochement ─
-- Migration STRICTEMENT ADDITIVE (aucune colonne supprimée, aucune donnée
-- touchée, réversible par DROP des objets créés). Compatible avec les données
-- existantes : tous les nouveaux champs de Dossier sont NULLables ou défauts.

-- ─── Dossier : priorité (URGENT ≠ type de dossier) ───────────────────────────
ALTER TABLE "Dossier" ADD COLUMN IF NOT EXISTS "priorite"         TEXT    NOT NULL DEFAULT 'NORMALE';
ALTER TABLE "Dossier" ADD COLUMN IF NOT EXISTS "motifPriorite"    TEXT;
ALTER TABLE "Dossier" ADD COLUMN IF NOT EXISTS "prioriteParId"    TEXT;
ALTER TABLE "Dossier" ADD COLUMN IF NOT EXISTS "prioriteLe"       TIMESTAMP(3);

-- ─── Dossier : exclusion médicale partielle / totale ─────────────────────────
ALTER TABLE "Dossier" ADD COLUMN IF NOT EXISTS "montantExclu"     DECIMAL(18,2);
ALTER TABLE "Dossier" ADD COLUMN IF NOT EXISTS "montantEligible"  DECIMAL(18,2);
ALTER TABLE "Dossier" ADD COLUMN IF NOT EXISTS "typeExclusion"    TEXT;
ALTER TABLE "Dossier" ADD COLUMN IF NOT EXISTS "motifExclusion"   TEXT;
ALTER TABLE "Dossier" ADD COLUMN IF NOT EXISTS "excluParId"       TEXT;
ALTER TABLE "Dossier" ADD COLUMN IF NOT EXISTS "excluLe"          TIMESTAMP(3);

-- ─── Dossier : données et résultat du rapprochement ISA × Comptabilité ───────
ALTER TABLE "Dossier" ADD COLUMN IF NOT EXISTS "montantISA"         DECIMAL(18,2);
ALTER TABLE "Dossier" ADD COLUMN IF NOT EXISTS "referenceISA"       TEXT;
ALTER TABLE "Dossier" ADD COLUMN IF NOT EXISTS "montantCompta"      DECIMAL(18,2);
ALTER TABLE "Dossier" ADD COLUMN IF NOT EXISTS "referenceCompta"    TEXT;
ALTER TABLE "Dossier" ADD COLUMN IF NOT EXISTS "dateRapprochement"  TIMESTAMP(3);
ALTER TABLE "Dossier" ADD COLUMN IF NOT EXISTS "rapprochementPar"   TEXT;
ALTER TABLE "Dossier" ADD COLUMN IF NOT EXISTS "ecartRapprochement" DECIMAL(18,2);

-- Filtre « urgents uniquement » des files de travail et tableaux de bord.
CREATE INDEX IF NOT EXISTS "Dossier_priorite_idx" ON "Dossier"("priorite");

-- ─── DIC — Demandes d'informations complémentaires ───────────────────────────
CREATE TABLE IF NOT EXISTS "DicDemande" (
    "id"                    TEXT    NOT NULL,
    "dossierId"             TEXT    NOT NULL,
    "numero"                INTEGER NOT NULL,
    "destinataireService"   TEXT    NOT NULL,
    "destinataireUserId"    TEXT,
    "motif"                 TEXT    NOT NULL,
    "informationsAttendues" TEXT    NOT NULL,
    "piecesDemandees"       TEXT,
    "statut"                TEXT    NOT NULL DEFAULT 'EN_ATTENTE',
    "creeeParId"            TEXT    NOT NULL,
    "creeeLe"               TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reponduParId"          TEXT,
    "reponduLe"             TIMESTAMP(3),

    CONSTRAINT "DicDemande_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "DicDemande_dossierId_numero_key" ON "DicDemande"("dossierId", "numero");
CREATE INDEX IF NOT EXISTS "DicDemande_dossierId_statut_idx"     ON "DicDemande"("dossierId", "statut");
CREATE INDEX IF NOT EXISTS "DicDemande_destinataireUserId_idx"   ON "DicDemande"("destinataireUserId");
ALTER TABLE "DicDemande" ADD CONSTRAINT "DicDemande_dossierId_fkey"
  FOREIGN KEY ("dossierId") REFERENCES "Dossier"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ─── DIC — Échanges (append-only : aucun échange n'écrase un précédent) ──────
CREATE TABLE IF NOT EXISTS "DicEchange" (
    "id"          TEXT    NOT NULL,
    "dicId"       TEXT    NOT NULL,
    "type"        TEXT    NOT NULL,
    "auteurId"    TEXT,
    "auteurNom"   TEXT,
    "contenu"     TEXT    NOT NULL,
    "observation" TEXT,
    "documentUrl" TEXT,
    "date"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DicEchange_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "DicEchange_dicId_idx" ON "DicEchange"("dicId");
ALTER TABLE "DicEchange" ADD CONSTRAINT "DicEchange_dicId_fkey"
  FOREIGN KEY ("dicId") REFERENCES "DicDemande"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ─── Rapprochement ISA × Comptabilité (liste de contrôle historisée) ─────────
CREATE TABLE IF NOT EXISTS "RapprochementLigne" (
    "id"                        TEXT    NOT NULL,
    "dossierId"                 TEXT    NOT NULL,
    "correspondance"            TEXT    NOT NULL,
    "criteres"                  TEXT    NOT NULL DEFAULT '{}',
    "montantISA"                DECIMAL(18,2),
    "montantCompta"             DECIMAL(18,2),
    "ecart"                     DECIMAL(18,2),
    "referenceISA"              TEXT,
    "referenceCompta"           TEXT,
    "anomalies"                 TEXT    NOT NULL DEFAULT '[]',
    "statutRapprochement"       TEXT    NOT NULL DEFAULT 'PROPOSE',
    "determinePar"              TEXT    NOT NULL,
    "confirmationParId"         TEXT,
    "confirmationLe"            TIMESTAMP(3),
    "justificationConfirmation" TEXT,
    "statutDossierApres"        TEXT,
    "importIsaId"               TEXT,
    "importComptaId"            TEXT,
    "date"                      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RapprochementLigne_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "RapprochementLigne_dossierId_idx" ON "RapprochementLigne"("dossierId");
CREATE INDEX IF NOT EXISTS "RapprochementLigne_statutRapprochement_correspondance_idx"
  ON "RapprochementLigne"("statutRapprochement", "correspondance");
ALTER TABLE "RapprochementLigne" ADD CONSTRAINT "RapprochementLigne_dossierId_fkey"
  FOREIGN KEY ("dossierId") REFERENCES "Dossier"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Relations DIC → Utilisateur (auteur de la demande, destinataire nommé)
ALTER TABLE "DicDemande" ADD CONSTRAINT "DicDemande_creeeParId_fkey"
  FOREIGN KEY ("creeeParId") REFERENCES "Utilisateur"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DicDemande" ADD CONSTRAINT "DicDemande_destinataireUserId_fkey"
  FOREIGN KEY ("destinataireUserId") REFERENCES "Utilisateur"("id") ON DELETE SET NULL ON UPDATE CASCADE;
