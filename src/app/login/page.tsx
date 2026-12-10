
'use client';

import { useState, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { signIn } from 'next-auth/react';

import {
  HeartPulse,
  Mail,
  Lock,
  Loader2,
  Eye,
  EyeOff,
  ShieldCheck,
  Activity,
  Stethoscope,
  ArrowUpRight,
  CheckCircle2,
  Sparkles,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader } from '@/components/ui/card';

import { LoginThemeToggle } from '@/components/login/theme-toggle';
import { ComptesDemo } from '@/components/login/comptes-demo';
import { loginContent } from '@/components/login/content';
import { ciblePostConnexion } from '@/lib/navigation';

/**
 * Comptes de démonstration :
 * Affichage uniquement si NEXT_PUBLIC_ENV_DEMO=OUI.
 * Aucun identifiant n'est exposé en production.
 */

/**
 * Formulaire de connexion.
 * La séparation permet de conserver Suspense pour useSearchParams.
 */
function FormulaireLogin() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [infoMotDePasse, setInfoMotDePasse] = useState('');
  const [loading, setLoading] = useState(false);

  const supportEmail = process.env.NEXT_PUBLIC_SUPPORT_EMAIL;

  const searchParams = useSearchParams();
  const callbackUrl = searchParams.get('callbackUrl');

  /**
   * Authentification et redirection.
   * Logique métier conservée.
   */
  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    setError('');
    setLoading(true);

    const result = await signIn('credentials', {
      email,
      password,
      redirect: false,
    });

    setLoading(false);

    if (result?.error) {
      const emailTrimmed = email.toLowerCase().trim();

      const response = await fetch('/api/session/lockout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: emailTrimmed }),
      });

      if (response.ok) {
        const lockData = await response.json();

        if (lockData.locked) {
          const mins = Math.ceil(lockData.remainingMs / 60000);

          setError(
            `Compte temporairement verrouillé. Réessayez dans ${mins} minute${mins > 1 ? 's' : ''}. Trop de tentatives échouées.`
          );
        } else {
          setError(
            'Identifiants incorrects. Veuillez vérifier votre e-mail et mot de passe.'
          );
        }
      } else {
        setError(
          'Identifiants incorrects. Veuillez vérifier votre e-mail et mot de passe.'
        );
      }
    } else if (result?.ok) {
      try {
        const sessionRes = await fetch('/api/auth/session');

        if (sessionRes.ok) {
          const sessionData = await sessionRes.json();
          const role = sessionData?.user?.role;

          if (
            role === 'PORTAIL_CLIENT' ||
            role === 'CONTACT_ENTREPRISE'
          ) {
            window.location.href = '/portail';
            return;
          }

          if (role === 'PRESTATAIRE') {
            window.location.href = '/portail-prestataire';
            return;
          }
        }
      } catch {
        // Redirection par défaut en cas d'erreur.
      }

      window.location.href = ciblePostConnexion(callbackUrl) ?? '/';
    }
  }

  /**
   * Réinitialisation du mot de passe.
   * Fonctionnalité conservée.
   */
  function gererMotDePasseOublie() {
    if (email.trim()) {
      fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim() }),
      })
        .then((r) => r.json())
        .then((data) =>
          setInfoMotDePasse(
            data.message ||
              'Si un compte existe, un lien de réinitialisation a été envoyé.'
          )
        )
        .catch(() =>
          setInfoMotDePasse('Erreur réseau. Veuillez réessayer.')
        );
    } else {
      window.location.href = '/reset-password';
    }
  }

  return (
    <div className="relative flex min-h-dvh bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-white">

      {/* Lien d'accessibilité */}
      <a
        href="#connexion-formulaire"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-blue-700 focus:px-5 focus:py-3 focus:text-white"
      >
        Aller au formulaire de connexion
      </a>

      <main className="flex min-h-dvh w-full flex-col lg:flex-row">

        {/* =========================================
            PARTIE GAUCHE : IDENTITÉ VISUELLE
        ========================================= */}

        <section className="relative flex flex-col overflow-hidden bg-gradient-to-br from-slate-950 via-blue-950 to-slate-900 px-6 py-7 text-white sm:px-10 lg:min-h-dvh lg:w-[55%] lg:px-14 lg:py-10 xl:px-20">

          {/* Décoration de fond */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-40 -top-40 h-[500px] w-[500px] rounded-full border border-white/10"
          />

          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-20 -top-20 h-[350px] w-[350px] rounded-full border border-white/10"
          />

          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-48 -left-40 h-[500px] w-[500px] rounded-full bg-blue-500/10 blur-3xl"
          />

          {/* En-tête */}
          <header className="relative z-10 flex items-center justify-between">

            <div className="flex items-center gap-3">

              <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/15 bg-white/10 shadow-lg backdrop-blur-sm">
                <HeartPulse
                  className="h-6 w-6 text-cyan-300"
                  aria-hidden="true"
                />
              </div>

              <div>
                <p className="text-xl font-bold tracking-tight">
                  Suivi Santé
                </p>
                <p className="text-[10px] font-medium uppercase tracking-[0.25em] text-blue-200/70">
                  MCI Care
                </p>
              </div>

            </div>

            <LoginThemeToggle />

          </header>

          {/* Contenu principal */}
          <div className="relative z-10 my-auto max-w-2xl py-12 lg:py-16">

            <div className="mb-8 inline-flex items-center gap-2 rounded-full border border-cyan-300/20 bg-cyan-300/10 px-4 py-2 text-xs font-medium tracking-wide text-cyan-200">
              <Sparkles className="h-4 w-4" />
              PLATEFORME DE GESTION DE SANTÉ
            </div>

            {loginContent.surtitre && (
              <p className="mb-4 text-lg font-semibold tracking-wide text-cyan-300 sm:text-xl">
                {loginContent.surtitre}
              </p>
            )}

            <h1 className="max-w-xl text-4xl font-bold leading-[1.15] tracking-tight sm:text-5xl xl:text-6xl">
              {loginContent.titre}
            </h1>

            {loginContent.phrase && (
              <p className="mt-6 max-w-lg text-base leading-8 text-blue-100/75 sm:text-lg">
                {loginContent.phrase}
              </p>
            )}

            {/* Illustration graphique */}
            <div className="relative mt-12 hidden max-w-lg sm:block">

              <div className="relative overflow-hidden rounded-3xl border border-white/10 bg-white/[0.06] p-6 shadow-2xl backdrop-blur-md">

                <div className="flex items-center justify-between">

                  <div>
                    <p className="text-xs font-medium uppercase tracking-widest text-blue-200/60">
                      Votre espace santé
                    </p>
                    <p className="mt-1 text-lg font-semibold text-white">
                      Un suivi centralisé
                    </p>
                  </div>

                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-cyan-400/15">
                    <Activity className="h-6 w-6 text-cyan-300" />
                  </div>

                </div>

                <div className="mt-7 grid grid-cols-3 gap-3">

                  <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                    <HeartPulse className="mb-3 h-6 w-6 text-cyan-300" />
                    <p className="text-xs font-medium text-white">
                      Santé
                    </p>
                    <p className="mt-1 text-[10px] text-blue-200/60">
                      Suivi des dossiers
                    </p>
                  </div>

                  <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                    <Stethoscope className="mb-3 h-6 w-6 text-cyan-300" />
                    <p className="text-xs font-medium text-white">
                      Prestataires
                    </p>
                    <p className="mt-1 text-[10px] text-blue-200/60">
                      Gestion des soins
                    </p>
                  </div>

                  <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                    <ShieldCheck className="mb-3 h-6 w-6 text-cyan-300" />
                    <p className="text-xs font-medium text-white">
                      Sécurité
                    </p>
                    <p className="mt-1 text-[10px] text-blue-200/60">
                      Accès sécurisé
                    </p>
                  </div>

                </div>

                <div className="mt-5 flex items-center gap-2 border-t border-white/10 pt-5 text-xs text-blue-100/70">
                  <CheckCircle2 className="h-4 w-4 text-cyan-300" />
                  Une plateforme centralisée pour faciliter le suivi santé.
                </div>

              </div>

            </div>

          </div>

          {/* Bas de page gauche */}
          <div className="relative z-10 flex items-center justify-between border-t border-white/10 pt-6">

            <p className="text-xs text-blue-100/50">
              MCI Care · Gestion et suivi santé
            </p>

            <div className="flex items-center gap-2 text-xs text-blue-100/50">
              <ShieldCheck className="h-4 w-4" />
              Environnement sécurisé
            </div>

          </div>

        </section>

        {/* =========================================
            PARTIE DROITE : FORMULAIRE DE CONNEXION
        ========================================= */}

        <section className="relative flex flex-1 flex-col items-center justify-center bg-slate-50 px-5 py-12 dark:bg-slate-950 sm:px-8 lg:min-h-dvh lg:w-[45%] lg:px-10 xl:px-16">

          <div className="w-full max-w-[440px] motion-safe:animate-in motion-safe:fade-in motion-safe:duration-700">

            {/* En-tête formulaire */}
            <div className="mb-8">

              <p className="mb-3 text-xs font-semibold uppercase tracking-[0.2em] text-blue-700 dark:text-cyan-400">
                ESPACE PERSONNEL
              </p>

              <h2 className="text-3xl font-bold tracking-tight text-slate-900 dark:text-white sm:text-4xl">
                Bienvenue !
              </h2>

              <p className="mt-3 text-sm leading-6 text-slate-500 dark:text-slate-400">
                Connectez-vous pour accéder à votre espace et gérer vos activités sur la plateforme Suivi Santé.
              </p>

            </div>

            {/* Carte de connexion */}
            <Card className="overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-xl shadow-slate-900/5 dark:border-slate-800 dark:bg-slate-900 dark:shadow-black/20">

              <CardHeader className="px-6 pb-3 pt-7 sm:px-8">

                <div className="flex items-center gap-3">

                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 dark:bg-blue-500/10">
                    <Lock className="h-5 w-5 text-blue-700 dark:text-cyan-400" />
                  </div>

                  <div>
                    <h3 className="text-lg font-semibold text-slate-900 dark:text-white">
                      Connexion
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      Accédez à votre compte sécurisé
                    </p>
                  </div>

                </div>

              </CardHeader>

              <CardContent className="px-6 pb-7 pt-4 sm:px-8">

                <form
                  id="connexion-formulaire"
                  onSubmit={handleSubmit}
                  className="space-y-5"
                  tabIndex={-1}
                >

                  {/* Erreur de connexion */}
                  {error && (
                    <div
                      id="erreur-connexion"
                      role="alert"
                      className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm leading-relaxed text-red-700 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300"
                    >
                      {error}
                    </div>
                  )}

                  {/* Information mot de passe */}
                  {infoMotDePasse && (
                    <div
                      id="info-mot-de-passe"
                      role="status"
                      className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm leading-relaxed text-blue-800 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-200"
                    >
                      {infoMotDePasse}
                    </div>
                  )}

                  {/* Adresse e-mail */}
                  <div className="space-y-2">

                    <Label
                      htmlFor="email"
                      className="text-sm font-semibold text-slate-700 dark:text-slate-200"
                    >
                      Adresse e-mail
                    </Label>

                    <div className="group relative">

                      <Mail
                        className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400 transition-colors group-focus-within:text-blue-600 dark:group-focus-within:text-cyan-400"
                        aria-hidden="true"
                      />

                      <Input
                        id="email"
                        type="email"
                        placeholder="nom@suivisante.mg"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className="h-13 rounded-xl border-slate-200 bg-slate-50 pl-12 text-sm transition-all placeholder:text-slate-400 focus-visible:border-blue-500 focus-visible:bg-white focus-visible:ring-2 focus-visible:ring-blue-500/10 dark:border-slate-700 dark:bg-slate-800 dark:focus-visible:bg-slate-800"
                        aria-describedby={error ? 'erreur-connexion' : undefined}
                        required
                        autoComplete="email"
                        disabled={loading}
                      />

                    </div>

                  </div>

                  {/* Mot de passe */}
                  <div className="space-y-2">

                    <Label
                      htmlFor="password"
                      className="text-sm font-semibold text-slate-700 dark:text-slate-200"
                    >
                      Mot de passe
                    </Label>

                    <div className="group relative">

                      <Lock
                        className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400 transition-colors group-focus-within:text-blue-600 dark:group-focus-within:text-cyan-400"
                        aria-hidden="true"
                      />

                      <Input
                        id="password"
                        type={showPassword ? 'text' : 'password'}
                        placeholder="••••••••"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="h-13 rounded-xl border-slate-200 bg-slate-50 pl-12 pr-12 text-sm transition-all placeholder:text-slate-400 focus-visible:border-blue-500 focus-visible:bg-white focus-visible:ring-2 focus-visible:ring-blue-500/10 dark:border-slate-700 dark:bg-slate-800 dark:focus-visible:bg-slate-800"
                        aria-describedby={error ? 'erreur-connexion' : undefined}
                        required
                        autoComplete="current-password"
                        disabled={loading}
                      />

                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600 dark:hover:bg-slate-700 dark:hover:text-white"
                        aria-label={
                          showPassword
                            ? 'Masquer le mot de passe'
                            : 'Afficher le mot de passe'
                        }
                        aria-pressed={showPassword}
                      >
                        {showPassword ? (
                          <EyeOff className="h-5 w-5" aria-hidden="true" />
                        ) : (
                          <Eye className="h-5 w-5" aria-hidden="true" />
                        )}
                      </button>

                    </div>

                  </div>

                  {/* Mot de passe oublié */}
                  <div className="flex justify-end">

                    <button
                      type="button"
                      onClick={gererMotDePasseOublie}
                      className="rounded-lg py-1 text-sm font-semibold text-blue-700 transition-colors hover:text-blue-900 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:text-cyan-400 dark:hover:text-cyan-300"
                    >
                      Mot de passe oublié ?
                    </button>

                  </div>

                  {/* Bouton connexion */}
                  <Button
                    type="submit"
                    className="h-13 w-full rounded-xl bg-gradient-to-r from-blue-700 to-blue-600 text-sm font-semibold text-white shadow-lg shadow-blue-700/20 transition-all hover:from-blue-800 hover:to-blue-700 hover:shadow-xl hover:shadow-blue-700/25 focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
                    disabled={loading}
                  >
                    {loading ? (
                      <>
                        <Loader2 className="mr-2 h-5 w-5 animate-spin" aria-hidden="true" />
                        Connexion en cours…
                      </>
                    ) : (
                      <>
                        Se connecter
                        <ArrowUpRight className="ml-2 h-4 w-4" aria-hidden="true" />
                      </>
                    )}
                  </Button>

                </form>

                {/* Sécurité */}
                <div className="mt-6 flex items-center justify-center gap-2 border-t border-slate-100 pt-5 text-xs text-slate-400 dark:border-slate-800 dark:text-slate-500">

                  <ShieldCheck className="h-4 w-4 text-emerald-500" />

                  Vos informations sont protégées.

                </div>

              </CardContent>

            </Card>

            {/* Comptes de démonstration */}
            <div className="mt-5">
              <ComptesDemo
                onPrefill={(courriel, motDePasse) => {
                  setEmail(courriel);
                  setPassword(motDePasse);
                  setError('');
                }}
              />
            </div>

            {/* Support */}
            {supportEmail && (
              <div className="mt-7 text-center">

                <p className="text-sm text-slate-500 dark:text-slate-400">
                  Besoin d'assistance ?
                </p>

                <a
                  href={`mailto:${supportEmail}`}
                  className="mt-1 inline-flex items-center gap-1 text-sm font-semibold text-blue-700 transition-colors hover:text-blue-900 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:text-cyan-400 dark:hover:text-cyan-300"
                >
                  Contacter le support
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </a>

              </div>
            )}

          </div>

          {/* Pied de page */}
          <footer className="mt-auto w-full pt-10 text-center">

            <p className="text-xs leading-relaxed text-slate-400 dark:text-slate-600">
              © {new Date().getFullYear()} Suivi Santé — Tous droits réservés
            </p>

            {loginContent.legal && (
              <p className="mt-1 text-xs text-slate-400 dark:text-slate-600">
                {loginContent.legal}
              </p>
            )}

          </footer>

        </section>

      </main>

    </div>
  );
}

/**
 * Page de connexion.
 * Suspense conservé pour useSearchParams.
 */
export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <FormulaireLogin />
    </Suspense>
  );
}
