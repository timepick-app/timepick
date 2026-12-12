import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { formatMinutes } from '@/lib/formatMinutes'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { orgToday } from '@/lib/orgTime'
import { DeclarationForm, type FormPrefill } from './DeclarationForm'
import {
  CURRENT_MEMBER_ID,
  durationMinutes,
  fmtDay,
  typeName,
  type Declaration,
} from './model'
import { useHoursStore } from './store'

type FormRequest =
  | { mode: 'create'; prefill?: FormPrefill }
  | { mode: 'edit'; declaration: Declaration }

interface DeclarationFormApi {
  openCreate: (prefill?: FormPrefill) => void
  openEdit: (declaration: Declaration) => void
  /** Duplication : formulaire de création prérempli, date = aujourd'hui. */
  openDuplicate: (declaration: Declaration) => void
  requestDelete: (declaration: Declaration) => void
}

const DeclarationFormContext = createContext<DeclarationFormApi | null>(null)

/**
 * Formulaire du membre connecté : Dialog au-dessus de `md`, Sheet bas en dessous.
 * La confirmation de suppression s'ouvre après la fermeture du formulaire,
 * jamais par-dessus.
 */
export function DeclarationFormProvider({ children }: { children: ReactNode }) {
  const { state, deleteDeclaration } = useHoursStore()
  const isMobile = useMediaQuery('(max-width: 767.98px)')
  const [request, setRequestState] = useState<FormRequest | null>(null)
  const [formKey, setFormKey] = useState(0)
  const setRequest = useCallback((next: FormRequest | null) => {
    setFormKey((k) => k + 1)
    setRequestState(next)
  }, [])
  const [deleting, setDeleting] = useState<Declaration | null>(null)

  const close = useCallback(() => setRequest(null), [setRequest])

  const api = useMemo<DeclarationFormApi>(
    () => ({
      openCreate: (prefill) => setRequest({ mode: 'create', prefill }),
      openEdit: (declaration) => setRequest({ mode: 'edit', declaration }),
      openDuplicate: (declaration) =>
        setRequest({
          mode: 'create',
          prefill: {
            typeId: declaration.typeId,
            start: declaration.start,
            end: declaration.end,
            eventId: declaration.eventId,
            comment: declaration.comment,
            day: orgToday(),
          },
        }),
      requestDelete: (declaration) => {
        setRequest(null)
        setDeleting(declaration)
      },
    }),
    [setRequest],
  )

  const editing = request?.mode === 'edit' ? request.declaration : null
  const title = editing ? 'Modifier la déclaration' : 'Déclarer des heures'
  const description = 'Ces heures comptent dès leur enregistrement.'
  const form = request && (
    <DeclarationForm
      key={formKey}
      container={isMobile ? 'sheet' : 'dialog'}
      idPrefix="decl"
      actor="member"
      memberId={CURRENT_MEMBER_ID}
      editing={editing}
      prefill={request.mode === 'create' ? request.prefill : undefined}
      onDone={close}
      onCancel={close}
      onDelete={api.requestDelete}
      onDuplicate={api.openDuplicate}
    />
  )

  const confirmDelete = () => {
    if (!deleting) return
    deleteDeclaration(deleting.id)
    setDeleting(null)
    toast.success('Déclaration supprimée.')
  }

  return (
    <DeclarationFormContext.Provider value={api}>
      {children}
      {isMobile ? (
        <Sheet
          open={request !== null}
          onOpenChange={(open) => !open && close()}
        >
          <SheetContent
            side="bottom"
            className="flex max-h-[92dvh] flex-col gap-6 overflow-y-auto rounded-t-lg"
          >
            <SheetHeader>
              <SheetTitle>{title}</SheetTitle>
              <SheetDescription>{description}</SheetDescription>
            </SheetHeader>
            {form}
          </SheetContent>
        </Sheet>
      ) : (
        <Dialog
          open={request !== null}
          onOpenChange={(open) => !open && close()}
        >
          <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
              <DialogDescription>{description}</DialogDescription>
            </DialogHeader>
            {form}
          </DialogContent>
        </Dialog>
      )}

      <Dialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Supprimer cette déclaration ?</DialogTitle>
            <DialogDescription>
              {deleting &&
                `${formatMinutes(durationMinutes(deleting.start, deleting.end))}${
                  state.types.length >= 2
                    ? ` de ${typeName(state, deleting.typeId)}`
                    : ''
                } du ${fmtDay(deleting.day, 'd MMMM')} seront retirées de vos heures.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="max-sm:[&>button]:flex-1">
            <Button variant="outline" onClick={() => setDeleting(null)}>
              Annuler
            </Button>
            <Button variant="outline-destructive" onClick={confirmDelete}>
              Supprimer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DeclarationFormContext.Provider>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export function useDeclarationForm(): DeclarationFormApi {
  const api = useContext(DeclarationFormContext)
  if (!api) throw new Error('[DeclarationFormHost] fournisseur manquant')
  return api
}
