'use client';

import { useState, useEffect, Suspense } from 'react';
import { emailSchema } from '@/lib/validation';
import { useSearchParams, useRouter } from 'next/navigation';
import { Lock, Eye, EyeOff, Loader2, CheckCircle2, AlertCircle, KeyRound, Mail } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader } from '@/components/ui/card';

// ─── Composant principal (dans Suspense pour useSearchParams) ────────────────

function ResetPasswordContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const token = searchParams.get('token');

  if (token) {
    return <ResetForm token={token} router={router} />;
  }
  return <RequestForm router={router} />;
}

// ─── Étape 2 : Saisie du nouveau mot de passe (token fourni) ─────────────────

function ResetForm({ token, router }: { token: string; router: ReturnType<typeof useRouter> }) {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  const hasMinLength = newPassword.length >= 8;
  const hasLetter = /[a-zA-Z]/.test(newPassword);
  const hasNumber = /[0-9]/.test(newPassword);
  const hasSpecial = /[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(newPassword);
  const passwordsMatch = newPassword === confirmPassword && confirmPassword.length > 0;
  const isStrong = hasMinLength && hasLetter && hasNumber && passwordsMatch;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!isStrong) {
      setError('Veuillez respecter tous les critères de sécurité.');
      return;
    }
    setLoading(true);
    try {
      const response = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, newPassword }),
      });
      const data = await response.json();
      if (response.ok) {
        setSuccess(true);
      } else {
        setError(data.message || 'Une erreur est survenue.');
      }
    } catch {
      setError('Erreur de connexion au serveur. Veuillez réessayer.');
    } finally {
      setLoading(false);
    }
  }

  if (success) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-muted/30 px-4 py-12">
        <div className="w-full max-w-md text-center">
          <div className="flex flex-col items-center mb-8">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-white border shadow-sm mb-3">
              <img src="/icon-192.png" alt="Logo InnovA" width={30} height={30} />
            </div>
            <h1 className="text-2xl font-bold tracking-tight">InnovA</h1>
          </div>
          <Card className="rounded-xl border shadow-sm">
            <CardContent className="p-8">
              <CheckCircle2 className="h-12 w-12 text-brand-600 mx-auto mb-4" />
              <h2 className="text-lg font-semibold mb-2">Mot de passe modifié</h2>
              <p className="text-sm text-muted-foreground mb-6">
                Votre mot de passe a été mis à jour avec succès. Vous pouvez maintenant vous connecter avec votre nouveau mot de passe.
              </p>
              <Button onClick={() => router.push('/login')} className="w-full bg-brand-600 hover:bg-brand-700 text-white" size="lg">
                Aller à la page de connexion
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-muted/30 px-4 py-12">
      <div className="w-full max-w-md">
        <div className="flex flex-col items-center mb-8">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-white border shadow-sm mb-3">
            <img src="/icon-192.png" alt="Logo InnovA" width={30} height={30} />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">InnovA</h1>
          <p className="text-sm text-muted-foreground mt-1">Réinitialisation du mot de passe</p>
        </div>

        <Card className="rounded-xl border shadow-sm">
          <CardHeader className="pb-4 pt-6 px-6">
            <h2 className="text-lg font-semibold text-center">Nouveau mot de passe</h2>
            <p className="text-sm text-muted-foreground text-center">Choisissez un mot de passe fort et sécurisé</p>
          </CardHeader>
          <CardContent className="px-6 pb-6">
            <form onSubmit={handleSubmit} className="space-y-4">
              {error && (
                <div className="rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300 flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div className="space-y-2">
                <Label htmlFor="new-password">Nouveau mot de passe</Label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input id="new-password" type={showPassword ? 'text' : 'password'} placeholder="Minimum 8 caractères" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="pl-10 pr-10" required disabled={loading} />
                  <button type="button" onClick={() => setShowPassword(!showPassword)} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors" tabIndex={-1}>
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5 text-xs">
                <p className="font-medium text-muted-foreground mb-2">Critères de sécurité :</p>
                <div className={`flex items-center gap-2 ${hasMinLength ? 'text-brand-600' : 'text-muted-foreground'}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${hasMinLength ? 'bg-brand-600' : 'bg-muted-foreground/30'}`} />
                  Au moins 8 caractères
                </div>
                <div className={`flex items-center gap-2 ${hasLetter ? 'text-brand-600' : 'text-muted-foreground'}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${hasLetter ? 'bg-brand-600' : 'bg-muted-foreground/30'}`} />
                  Au moins une lettre
                </div>
                <div className={`flex items-center gap-2 ${hasNumber ? 'text-brand-600' : 'text-muted-foreground'}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${hasNumber ? 'bg-brand-600' : 'bg-muted-foreground/30'}`} />
                  Au moins un chiffre
                </div>
                <div className={`flex items-center gap-2 ${hasSpecial ? 'text-brand-600' : 'text-muted-foreground'}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${hasSpecial ? 'bg-brand-600' : 'bg-muted-foreground/30'}`} />
                  Un caractère spécial (recommandé)
                </div>
                <div className={`flex items-center gap-2 ${passwordsMatch ? 'text-brand-600' : 'text-muted-foreground'}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${passwordsMatch ? 'bg-brand-600' : 'bg-muted-foreground/30'}`} />
                  Les mots de passe correspondent
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="confirm-password">Confirmer le mot de passe</Label>
                <div className="relative">
                  <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input id="confirm-password" type={showPassword ? 'text' : 'password'} placeholder="Retapez le mot de passe" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} className="pl-10" required disabled={loading} />
                </div>
              </div>

              <Button type="submit" className="w-full bg-brand-600 hover:bg-brand-700 text-white" size="lg" disabled={loading || !isStrong}>
                {loading ? (<><Loader2 className="h-4 w-4 mr-2 animate-spin" />Mise à jour en cours…</>) : 'Réinitialiser le mot de passe'}
              </Button>
            </form>
          </CardContent>
        </Card>

        <div className="text-center mt-4">
          <button onClick={() => router.push('/login')} className="text-sm text-brand-600 dark:text-brand-400 hover:text-brand-700 dark:hover:text-brand-300 hover:underline">
            Retour à la page de connexion
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Étape 1 : Demande d'envoi d'un lien (aucun token) ───────────────────────

function RequestForm({ router }: { router: ReturnType<typeof useRouter> }) {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const emailTrimmed = email.trim();
    if (!emailTrimmed || !emailSchema.safeParse(emailTrimmed).success) {
      setError('Veuillez saisir une adresse e-mail valide.');
      return;
    }
    setLoading(true);
    try {
      const response = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: emailTrimmed }),
      });
      const data = await response.json();
      if (response.ok || response.status === 200) {
        setSent(true);
      } else {
        setError(data.message || 'Une erreur est survenue. Veuillez réessayer.');
      }
    } catch {
      setError('Erreur de connexion au serveur. Veuillez réessayer.');
    } finally {
      setLoading(false);
    }
  }

  if (sent) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-muted/30 px-4 py-12">
        <div className="w-full max-w-md text-center">
          <div className="flex flex-col items-center mb-8">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-white border shadow-sm mb-3">
              <img src="/icon-192.png" alt="Logo InnovA" width={30} height={30} />
            </div>
            <h1 className="text-2xl font-bold tracking-tight">InnovA</h1>
          </div>
          <Card className="rounded-xl border shadow-sm">
            <CardContent className="p-8">
              <CheckCircle2 className="h-12 w-12 text-brand-600 mx-auto mb-4" />
              <h2 className="text-lg font-semibold mb-2">Lien envoyé</h2>
              <p className="text-sm text-muted-foreground mb-1">
                Si un compte existe avec <strong>{email}</strong>, un lien de réinitialisation a été envoyé par e-mail.
              </p>
              <p className="text-xs text-muted-foreground mt-3">
                Le lien est valable 30 minutes. Vérifiez aussi vos courriers indésirables.
              </p>
              <Button onClick={() => router.push('/login')} className="w-full bg-brand-600 hover:bg-brand-700 text-white mt-6" size="lg">
                Retour à la page de connexion
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-muted/30 px-4 py-12">
      <div className="w-full max-w-md">
        <div className="flex flex-col items-center mb-8">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-white border shadow-sm mb-3">
            <img src="/icon-192.png" alt="Logo InnovA" width={30} height={30} />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">InnovA</h1>
          <p className="text-sm text-muted-foreground mt-1">Mot de passe oublié</p>
        </div>

        <Card className="rounded-xl border shadow-sm">
          <CardHeader className="pb-4 pt-6 px-6">
            <h2 className="text-lg font-semibold text-center">Recevoir un lien de réinitialisation</h2>
            <p className="text-sm text-muted-foreground text-center">
              Saisissez l'adresse e-mail associée à votre compte. Un lien vous sera envoyé si le compte existe.
            </p>
          </CardHeader>
          <CardContent className="px-6 pb-6">
            <form onSubmit={handleSubmit} className="space-y-4">
              {error && (
                <div className="rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300 flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div className="space-y-2">
                <Label htmlFor="reset-email">Adresse e-mail</Label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    id="reset-email"
                    type="email"
                    placeholder="nom@innova.mg"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="pl-10"
                    required
                    autoComplete="email"
                    disabled={loading}
                  />
                </div>
              </div>

              <Button type="submit" className="w-full bg-brand-600 hover:bg-brand-700 text-white" size="lg" disabled={loading}>
                {loading ? (<><Loader2 className="h-4 w-4 mr-2 animate-spin" />Envoi en cours…</>) : 'Envoyer le lien'}
              </Button>
            </form>
          </CardContent>
        </Card>

        <div className="text-center mt-4">
          <button onClick={() => router.push('/login')} className="text-sm text-brand-600 dark:text-brand-400 hover:text-brand-700 dark:hover:text-brand-300 hover:underline">
            Retour à la page de connexion
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Page export (Suspense boundary pour useSearchParams) ────────────────────

export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-muted/30">
          <Loader2 className="h-8 w-8 animate-spin text-brand-600" />
        </div>
      }
    >
      <ResetPasswordContent />
    </Suspense>
  );
}