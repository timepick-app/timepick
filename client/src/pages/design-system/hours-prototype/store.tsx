import {
  createContext,
  useCallback,
  useEffect,
  useContext,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { orgToday, type OrgDay } from '@/lib/orgTime'
import {
  ADMIN_NAME,
  durationMinutes,
  entriesForMember,
  eventName,
  findOverlap,
  fmtDay,
  type Declaration,
  type Editor,
  type ProtoState,
  type TypeColor,
} from './model'
import { createSeed } from './seed'

export interface DeclarationInput {
  memberId: string
  eventId: string | null
  typeId: string
  day: OrgDay
  start: string
  end: string
  comment: string
}

export interface TypeFields {
  name: string
  code: string
  color: TypeColor
}

export type SubmitResult =
  | { ok: true; minutes: number }
  | { ok: false; reason: 'conflict'; message: string }
  | { ok: false; reason: 'failure' }

type Action =
  | { type: 'load'; state: ProtoState }
  | { type: 'upsertDeclaration'; declaration: Declaration }
  | { type: 'deleteDeclaration'; id: string }
  | ({ type: 'createType'; id: string } & TypeFields)
  | ({ type: 'updateType'; id: string } & TypeFields)
  | { type: 'setDefaultType'; id: string }
  | { type: 'deleteType'; id: string; replacementId: string }
  | { type: 'setEventType'; eventId: string; typeId: string }
  | { type: 'setSlotType'; slotId: string; typeId: string | null }

function reducer(state: ProtoState, action: Action): ProtoState {
  switch (action.type) {
    case 'load':
      return action.state
    case 'upsertDeclaration': {
      const exists = state.declarations.some(
        (d) => d.id === action.declaration.id,
      )
      return {
        ...state,
        nextSeq: exists ? state.nextSeq : state.nextSeq + 1,
        declarations: exists
          ? state.declarations.map((d) =>
              d.id === action.declaration.id ? action.declaration : d,
            )
          : [...state.declarations, action.declaration],
      }
    }
    case 'deleteDeclaration':
      return {
        ...state,
        declarations: state.declarations.filter((d) => d.id !== action.id),
      }
    case 'createType':
      return {
        ...state,
        types: [
          ...state.types,
          {
            id: action.id,
            name: action.name,
            code: action.code,
            color: action.color,
            isDefault: false,
          },
        ],
      }
    case 'updateType':
      return {
        ...state,
        types: state.types.map((t) =>
          t.id === action.id
            ? { ...t, name: action.name, code: action.code, color: action.color }
            : t,
        ),
      }
    case 'setDefaultType':
      return {
        ...state,
        types: state.types.map((t) => ({
          ...t,
          isDefault: t.id === action.id,
        })),
      }
    case 'deleteType': {
      const wasDefault = state.types.find((t) => t.id === action.id)?.isDefault
      return {
        ...state,
        types: state.types
          .filter((t) => t.id !== action.id)
          .map((t) =>
            wasDefault && t.id === action.replacementId
              ? { ...t, isDefault: true }
              : t,
          ),
        events: state.events.map((e) =>
          e.typeId === action.id ? { ...e, typeId: action.replacementId } : e,
        ),
        slots: state.slots.map((s) =>
          s.typeId === action.id ? { ...s, typeId: action.replacementId } : s,
        ),
        declarations: state.declarations.map((d) =>
          d.typeId === action.id ? { ...d, typeId: action.replacementId } : d,
        ),
      }
    }
    case 'setEventType':
      return {
        ...state,
        events: state.events.map((e) =>
          e.id === action.eventId ? { ...e, typeId: action.typeId } : e,
        ),
      }
    case 'setSlotType':
      return {
        ...state,
        slots: state.slots.map((s) =>
          s.id === action.slotId ? { ...s, typeId: action.typeId } : s,
        ),
      }
  }
}

interface HoursStore {
  state: ProtoState
  /** Simule un échec serveur à l'enregistrement (toast d'échec). */
  serverFails: boolean
  setServerFails: (fails: boolean) => void
  /** Recharge le jeu fictif pour 1 ou 2 types. */
  load: (typeCount: 1 | 2) => void
  submitDeclaration: (
    input: DeclarationInput,
    actor: 'member' | 'admin',
    editingId: string | null,
  ) => Promise<SubmitResult>
  deleteDeclaration: (id: string) => void
  createType: (fields: TypeFields) => void
  updateType: (id: string, fields: TypeFields) => void
  setDefaultType: (id: string) => void
  deleteType: (id: string, replacementId: string) => void
  setEventType: (eventId: string, typeId: string) => void
  setSlotType: (slotId: string, typeId: string | null) => void
}

const HoursStoreContext = createContext<HoursStore | null>(null)

export function HoursStoreProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, undefined, () =>
    // `?types=1` ouvre la maquette directement avec un seul type.
    createSeed(
      new URLSearchParams(window.location.search).get('types') === '1' ? 1 : 2,
    ),
  )
  const [serverFails, setServerFails] = useState(false)
  const stateRef = useRef(state)
  const failsRef = useRef(serverFails)
  useEffect(() => {
    stateRef.current = state
    failsRef.current = serverFails
  }, [state, serverFails])
  const typeSeq = useRef(0)

  const submitDeclaration = useCallback(
    async (
      input: DeclarationInput,
      actor: 'member' | 'admin',
      editingId: string | null,
    ): Promise<SubmitResult> => {
      await new Promise((resolve) => setTimeout(resolve, 250))
      const current = stateRef.current
      if (failsRef.current) return { ok: false, reason: 'failure' }

      const overlap = findOverlap(
        entriesForMember(current, input.memberId),
        input.day,
        input.start,
        input.end,
        editingId,
      )
      if (overlap) {
        const title = eventName(current, overlap.eventId)
        const owner =
          actor === 'member' ? 'vos heures' : 'les heures de ce membre'
        return {
          ok: false,
          reason: 'conflict',
          message: `Ces horaires chevauchent ${owner} du ${fmtDay(overlap.day, 'd MMMM')}, ${overlap.start}–${overlap.end}${title ? ` (${title})` : ''}. Modifiez la date ou les horaires.`,
        }
      }

      const editor: Editor =
        actor === 'admin'
          ? { kind: 'admin', name: ADMIN_NAME }
          : { kind: 'member' }
      const today = orgToday()
      const existing = editingId
        ? current.declarations.find((d) => d.id === editingId)
        : undefined
      const declaration: Declaration = existing
        ? { ...existing, ...input, modifiedBy: editor, modifiedOn: today }
        : {
            ...input,
            id: `d${current.nextSeq}`,
            createdBy: editor,
            createdOn: today,
            modifiedBy: null,
            modifiedOn: null,
            seq: current.nextSeq,
          }
      dispatch({ type: 'upsertDeclaration', declaration })
      return { ok: true, minutes: durationMinutes(input.start, input.end) }
    },
    [],
  )

  const store = useMemo<HoursStore>(
    () => ({
      state,
      serverFails,
      setServerFails,
      load: (typeCount) =>
        dispatch({ type: 'load', state: createSeed(typeCount) }),
      submitDeclaration,
      deleteDeclaration: (id) => dispatch({ type: 'deleteDeclaration', id }),
      createType: (fields) =>
        dispatch({
          type: 'createType',
          id: `type-new-${++typeSeq.current}`,
          ...fields,
        }),
      updateType: (id, fields) =>
        dispatch({ type: 'updateType', id, ...fields }),
      setDefaultType: (id) => dispatch({ type: 'setDefaultType', id }),
      deleteType: (id, replacementId) =>
        dispatch({ type: 'deleteType', id, replacementId }),
      setEventType: (eventId, typeId) =>
        dispatch({ type: 'setEventType', eventId, typeId }),
      setSlotType: (slotId, typeId) =>
        dispatch({ type: 'setSlotType', slotId, typeId }),
    }),
    [state, serverFails, submitDeclaration],
  )

  return (
    <HoursStoreContext.Provider value={store}>
      {children}
    </HoursStoreContext.Provider>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export function useHoursStore(): HoursStore {
  const store = useContext(HoursStoreContext)
  if (!store) throw new Error('[HoursStore] fournisseur manquant')
  return store
}
