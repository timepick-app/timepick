import { useRef, useState } from 'react';
import { FeedbackDialog, type FeedbackDraft } from '@/components/feedback/FeedbackDialog';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardFooter, CardHeader } from '@/components/ui/card';
import { Typography } from '@/components/ui/typography';
import { useMediaQuery } from '@/hooks/useMediaQuery';

/**
 * Carte d'`ErrorBoundary`. Le signalement y est autonome : la carte remplace
 * tout l'arbre sous la limite, `AuthProvider` et `FeedbackHost` compris ; le
 * jeton est lu par l'intercepteur d'`api`. Sans session, pas de bouton :
 * l'envoi serait refusé.
 */
export function ErrorFallback() {
  const isMobile = useMediaQuery('(max-width: 767.98px)');
  const [open, setOpen] = useState(false);
  const [sheet, setSheet] = useState(isMobile);
  const [draft, setDraft] = useState<FeedbackDraft>({ type: 'bug', message: '' });
  const reportRef = useRef<HTMLButtonElement>(null);
  const canReport = localStorage.getItem('auth_token') !== null;

  return (
    <div className="min-h-screen flex items-center justify-center bg-muted/40 p-4">
      <Card>
        <CardHeader>
          <Typography variant="h3" as="h2" className="tracking-tight">
            Une erreur est survenue
          </Typography>
          <CardDescription>
            L&apos;application a rencontré un problème inattendu. Rechargez la page pour continuer.
          </CardDescription>
        </CardHeader>
        <CardFooter className="flex-col gap-2">
          {canReport && (
            <Button
              ref={reportRef}
              variant="outline"
              className="w-full"
              onClick={() => {
                setSheet(isMobile);
                setOpen(true);
              }}
            >
              Signaler ce problème
            </Button>
          )}
          <Button className="w-full" onClick={() => window.location.assign('/')}>
            Recharger la page
          </Button>
        </CardFooter>
      </Card>
      {canReport && (
        <FeedbackDialog
          open={open}
          sheet={sheet}
          draft={draft}
          onDraftChange={setDraft}
          onClose={() => setOpen(false)}
          onSent={() => {
            setDraft({ type: 'bug', message: '' });
            setOpen(false);
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            reportRef.current?.focus();
          }}
        />
      )}
    </div>
  );
}
