'use client';

/**
 * NotificationsCloche — système de notifications in-app du workflow REÇU
 * ────────────────────────────────────────────────────────────────────────────
 * Cloche du bandeau supérieur : COMPTE DE NON LUES (badge), liste des
 * notifications reçues, marquage individuel ou global « comme lue », et
 * ACTUALISATION SANS RECONNEXION (polling 30 s + rafraîchissement au retour
 * sur l'onglet). Chaque notification porte le numéro du dossier, le type
 * d'action, l'auteur (nom + rôle), la date/heure, le commentaire éventuel et
 * un LIEN direct vers le dossier. Seules les notifications du compte connecté
 * sont jamais chargées (filtre serveur sur le JWT).
 */

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Bell, CheckCheck, FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface NotificationItem {
  id: string;
  type: string;
  titre: string;
  message: string;
  dossierId: string | null;
  numeroDossier: string | null;
  commentaire: string | null;
  lien: string | null;
  expediteurNom: string | null;
  expediteurRole: string | null;
  lue: boolean;
  createdAt: string;
}

export function NotificationsCloche() {
  const [ouvert, setOuvert] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [nonLues, setNonLues] = useState(0);
  const router = useRouter();

  const charger = useCallback(async () => {
    try {
      const r = await fetch('/api/notifications?limit=30', { cache: 'no-store' });
      if (!r.ok) return;
      const d = await r.json();
      setNotifications(Array.isArray(d.notifications) ? d.notifications : []);
      setNonLues(typeof d.nonLues === 'number' ? d.nonLues : 0);
    } catch {
      // Réseau indisponible : la cloche reste silencieuse, sans erreur visible.
    }
  }, []);

  // Actualisation sans reconnexion : chargement initial (via minuteur — les
  // règles React déconseillent un setState synchrone dans l'effet), polling
  // régulier et rafraîchissement au retour sur l'onglet.
  useEffect(() => {
    const premier = setTimeout(charger, 0);
    const interval = setInterval(charger, 30000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') charger();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(premier);
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [charger]);

  const marquerLue = useCallback(async (id: string) => {
    try {
      await fetch(`/api/notifications/${id}/lire`, { method: 'POST' });
      charger();
    } catch { /* best-effort */ }
  }, [charger]);

  const marquerToutLues = useCallback(async () => {
    try {
      await fetch('/api/notifications/lire-tout', { method: 'POST' });
      charger();
    } catch { /* best-effort */ }
  }, [charger]);

  const ouvrir = useCallback(async (n: NotificationItem) => {
    if (!n.lue) await marquerLue(n.id);
    setOuvert(false);
    if (n.lien) router.push(n.lien);
  }, [marquerLue, router]);

  return (
    <div className="relative">
      <Button
        variant="ghost"
        size="icon"
        className="h-8 w-8 relative"
        aria-label={nonLues > 0 ? `Notifications — ${nonLues} non lues` : 'Notifications'}
        onClick={() => {
          const prochain = !ouvert;
          setOuvert(prochain);
          if (prochain) charger();
        }}
      >
        <Bell className="h-5 w-5" />
        {nonLues > 0 && (
          <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
            {nonLues > 99 ? '99+' : nonLues}
          </span>
        )}
      </Button>

      {ouvert && (
        <>
          {/* Fermeture au clic extérieur */}
          <div className="fixed inset-0 z-40" onClick={() => setOuvert(false)} aria-hidden />
          <div className="absolute right-0 top-9 z-50 w-[min(430px,calc(100vw-2rem))] rounded-md border border-border bg-popover text-popover-foreground shadow-lg overflow-hidden">
            <div className="flex items-center justify-between px-3 py-2 border-b bg-muted/40">
              <div className="flex items-center gap-2">
                <Bell className="h-4 w-4 text-brand-600 dark:text-brand-400" />
                <span className="text-sm font-semibold">Notifications</span>
                {nonLues > 0 && (
                  <span className="rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] font-bold text-white">{nonLues}</span>
                )}
              </div>
              <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={marquerToutLues} disabled={nonLues === 0}>
                <CheckCheck className="h-3.5 w-3.5 mr-1" />
                Tout marquer comme lues
              </Button>
            </div>

            <div className="max-h-[420px] overflow-y-auto">
              {notifications.length === 0 ? (
                <div className="px-4 py-8 text-center text-sm text-muted-foreground">
                  Aucune notification — les actions du circuit vous concernant apparaîtront ici.
                </div>
              ) : (
                notifications.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => ouvrir(n)}
                    className={`w-full text-left px-3 py-2.5 border-b last:border-b-0 hover:bg-muted/50 transition-colors ${n.lue ? 'opacity-70' : ''}`}
                  >
                    <div className="flex items-start gap-2">
                      <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.lue ? 'bg-muted-foreground/30' : 'bg-brand-500'}`} aria-hidden />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <FileText className="h-3 w-3 text-muted-foreground shrink-0" />
                          {n.numeroDossier && (
                            <span className="font-mono text-xs font-semibold text-brand-700 dark:text-brand-300">{n.numeroDossier}</span>
                          )}
                          <span className="text-xs text-muted-foreground">· {n.type}</span>
                          {!n.lue && (
                            <span className="ml-auto text-[10px] font-bold uppercase text-brand-600 dark:text-brand-400">Nouveau</span>
                          )}
                        </div>
                        <p className="text-sm font-medium mt-0.5">{n.titre}</p>
                        <p className="text-xs text-muted-foreground mt-0.5">{n.message}</p>
                        {n.commentaire && (
                          <p className="text-xs italic text-muted-foreground/80 mt-1 border-l-2 border-muted-foreground/30 pl-2">{n.commentaire}</p>
                        )}
                        <p className="text-[11px] text-muted-foreground/70 mt-1">
                          {n.expediteurNom || n.expediteurRole || 'Système'}
                          {n.expediteurNom && n.expediteurRole ? ` (${n.expediteurRole})` : ''}
                          {' — '}
                          {new Date(n.createdAt).toLocaleString('fr-FR')}
                        </p>
                      </div>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
