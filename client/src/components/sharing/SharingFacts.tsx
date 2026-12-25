import type { SharingPurpose } from '@timepick/shared'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion'
import { Button } from '@/components/ui/button'
import { Typography } from '@/components/ui/typography'
import { SHARING_CHOICES, SHARING_PRIVACY_URL } from './sharingTexts'

/** L'essentiel de l'accord, en trois lignes : même rendu sur l'écran et dans les Paramètres. */
export function SharingFacts({ purpose }: { purpose: SharingPurpose }) {
  return (
    <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]">
      {SHARING_CHOICES[purpose].facts.map(({ term, detail }) => (
        <div key={term} className="sm:contents">
          <Typography as="dt" variant="body-sm" color="muted">{term}</Typography>
          <Typography as="dd" variant="body-sm">{detail}</Typography>
        </div>
      ))}
    </dl>
  )
}

/** Texte complet de l'accord, replié. */
export function SharingDetails({ purpose }: { purpose: SharingPurpose }) {
  const { title, paragraphs, members } = SHARING_CHOICES[purpose].details
  return (
    <Accordion type="single" collapsible>
      <AccordionItem value="details" className="border-y">
        <AccordionTrigger className="py-3">{title}</AccordionTrigger>
        <AccordionContent className="space-y-4">
          {paragraphs.map((paragraph) => (
            <Typography key={paragraph} variant="body-sm">{paragraph}</Typography>
          ))}
          <Typography variant="body-sm">
            {members}{' '}
            {/* Nouvel onglet : le choix en cours reste à l'écran. */}
            <Button asChild variant="link" className="h-auto p-0">
              <a href="/confidentialite" target="_blank" rel="noopener noreferrer">
                page Confidentialité
              </a>
            </Button>
            . Aucun e-mail ne leur est envoyé.
          </Typography>
          <Typography variant="body-sm">
            Base légale et droits des personnes :{' '}
            <Button asChild variant="link" className="h-auto p-0">
              <a href={SHARING_PRIVACY_URL} target="_blank" rel="noopener noreferrer">
                information de l&apos;équipe TimePick
              </a>
            </Button>
            .
          </Typography>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  )
}
