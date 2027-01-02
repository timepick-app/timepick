import { useState, useEffect, type FormEvent } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Banner, BannerDescription } from '@/components/ui/banner'
import { SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { formatFullName } from '@/lib/formatFullName'
import { noPasswordManager } from '@/lib/passwordManagers'
import { SheetPanel } from './SheetShell'
import { SelfDemotionConfirmDialog } from './SelfDemotionConfirmDialog'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'
import { useEmailValidation } from '../hooks/useEmailValidation'
import { useMemberGroups } from '../hooks/useMemberGroups'
import { fetchUser } from '../hooks/useUsers'
import type { User, ApiCreateUserInput, ApiUpdateUserInput, UserRole } from '../types/user'
import type { AuthUser } from '../hooks/useAuth'

export interface UserFormStatus {
  /** Des modifications ne sont pas enregistrées. */
  dirty: boolean
  /** Enregistrement ou confirmation en cours : le panneau ne doit pas se fermer. */
  busy: boolean
}

interface UserFormProps {
  /** Membre à modifier ; absent : création. */
  user?: User
  currentUser: AuthUser | null  // Required for self-demotion detection
  onSave: (data: ApiCreateUserInput | ApiUpdateUserInput) => Promise<void>
  /** Enregistrement réussi ; en modification, le membre tel qu'enregistré. */
  onSaved: (saved?: User) => void
  /** Bouton « Fermer » (création), « Annuler » ou « Retour à la fiche » (modification). */
  onLeave: () => void
  onStatusChange: (status: UserFormStatus) => void
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PHONE_REGEX = /^\+?[0-9\s-]{10,20}$/

/** Formulaire d'un membre, dans le panneau `UserModal` : création ou modification. */
export function UserForm({ user, currentUser, onSave, onSaved, onLeave, onStatusChange }: UserFormProps) {
  const mode = user ? 'edit' : 'create'
  const [email, setEmail] = useState(user?.email ?? '')
  const [firstName, setFirstName] = useState(user?.firstName ?? '')
  const [lastName, setLastName] = useState(user?.lastName ?? '')
  const [phone, setPhone] = useState(user?.phone ?? '')
  const [profession, setProfession] = useState(user?.profession ?? '')
  const [informations, setInformations] = useState(user?.informations ?? '')
  const [detailsOpen, setDetailsOpen] = useState(Boolean(user?.phone || user?.profession || user?.informations))
  const [role, setRole] = useState<UserRole>(user?.role ?? 'user')
  const [initialGroupIds] = useState<string[]>(() => user?.groups?.map((group) => group.id) ?? [])
  const [groupIds, setGroupIds] = useState(initialGroupIds)
  const { data: groupsData, isLoadingError: groupsUnavailable } = useMemberGroups()
  const groups = groupsData?.groups ?? []
  const [sendInvitation, setSendInvitation] = useState(true)
  const [sendRoleNotification, setSendRoleNotification] = useState(true)
  const [loading, setLoading] = useState(false)
  const [errors, setErrors] = useState<{ firstName?: string; email?: string; phone?: string; general?: string }>({})
  const [showSelfDemotionDialog, setShowSelfDemotionDialog] = useState(false)
  const [pendingRoleChange, setPendingRoleChange] = useState<UserRole | null>(null)
  const isCreateMode = mode === 'create'
  const emailValidation = useEmailValidation(isCreateMode)

  const snapshot = JSON.stringify([
    ...[email, firstName, lastName, phone, profession, informations].map((value) => value.trim()),
    role,
    [...groupIds].sort(),
  ])
  const [initialSnapshot] = useState(snapshot)
  const dirty = snapshot !== initialSnapshot
  const busy = loading || showSelfDemotionDialog
  useEffect(() => {
    onStatusChange({ dirty, busy })
    return () => onStatusChange({ dirty: false, busy: false })
  }, [dirty, busy, onStatusChange])

  const validateEmail = (value: string): string | undefined => {
    if (!value.trim()) return 'L\'e-mail est requis'
    if (!EMAIL_REGEX.test(value)) return 'Format d\'e-mail invalide'
    return undefined
  }

  const validatePhone = (value: string): string | undefined => {
    if (value.trim() && !PHONE_REGEX.test(value)) {
      return 'Format de téléphone invalide (ex: +33 6 12 34 56 78)'
    }
    return undefined
  }

  const validateName = (value: string): string | undefined => {
    if (!value.trim()) return 'Le prénom est requis'
    return undefined
  }

  const handleEmailChange = (value: string) => {
    setEmail(value)
    emailValidation.reset()
    if (errors.email) {
      setErrors(prev => ({ ...prev, email: validateEmail(value) }))
    }
  }

  const handlePhoneChange = (value: string) => {
    setPhone(value)
    if (errors.phone) {
      setErrors(prev => ({ ...prev, phone: validatePhone(value) }))
    }
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setErrors({})

    // Validate email only for create mode
    if (mode === 'create') {
      const emailError = validateEmail(email)
      if (emailError) {
        setErrors({ email: emailError })
        return
      }
    }

    // Prénom requis (décision verrouillée 1) — validation JS car le bouton de
    // soumission est hors du <form>, l'attribut HTML `required` ne se déclenche
    // jamais. S'applique aux deux modes (jamais effaçable).
    const nameError = validateName(firstName)
    if (nameError) {
      setErrors({ firstName: nameError })
      return
    }

    // Validate phone if provided
    const phoneError = validatePhone(phone)
    if (phoneError) {
      setErrors({ phone: phoneError })
      return
    }

    // Detect self-demotion: admin changing their own role to user
    const isSelfDemotion = mode === 'edit' &&
                         user &&
                         currentUser &&
                         user.id === currentUser.id &&
                         user.role === 'admin' &&
                         role === 'user'

    if (isSelfDemotion) {
      // Show confirmation dialog instead of submitting directly
      setPendingRoleChange(role)
      setShowSelfDemotionDialog(true)
      return
    }

    // Proceed with normal submission
    await performSubmission()
  }

  /**
   * Groupes à enregistrer ; `undefined` : ne pas y toucher. L'API remplace toute la liste :
   * en modification, seules les cases changées ici sont appliquées, sur les groupes actuels
   * du membre, pour ne pas défaire un classement fait ailleurs depuis l'ouverture.
   */
  const resolveGroupIds = async (): Promise<string[] | undefined> => {
    if (!groupsData) return undefined
    // Un groupe supprimé entre-temps n'est plus proposé : il ne bloque pas l'enregistrement.
    const isKnown = (id: string) => groups.some((group) => group.id === id)
    if (!user) return groupIds.filter(isKnown)
    const added = groupIds.filter((id) => !initialGroupIds.includes(id) && isKnown(id))
    const removed = initialGroupIds.filter((id) => !groupIds.includes(id))
    if (added.length === 0 && removed.length === 0) return undefined
    const current = (await fetchUser(user.id)).groups?.map((group) => group.id) ?? []
    return [...new Set([...current.filter((id) => !removed.includes(id)), ...added])]
  }

  const performSubmission = async () => {
    setLoading(true)
    try {
      const savedGroupIds = await resolveGroupIds()
      if (mode === 'create') {
        const data: ApiCreateUserInput = {
          email: email.trim(),
          first_name: firstName.trim(),
          last_name: lastName.trim() || null,
          phone: phone.trim() || undefined,
          profession: profession.trim() || undefined,
          informations: informations.trim() || undefined,
          role,
          sendInvitation,
          group_ids: savedGroupIds
        }
        await onSave(data)
      } else {
        const data: ApiUpdateUserInput = {
          first_name: firstName.trim() || undefined,
          last_name: lastName.trim() || null,
          phone: phone.trim() || null,
          profession: profession.trim() || null,
          informations: informations.trim() || null,
          role: pendingRoleChange ?? role,
          sendRoleNotification,
          group_ids: savedGroupIds,
        }
        await onSave(data)
      }
      onSaved(
        user && {
          ...user,
          firstName: firstName.trim(),
          lastName: lastName.trim() || null,
          phone: phone.trim() || null,
          profession: profession.trim() || null,
          informations: informations.trim() || null,
          role: pendingRoleChange ?? role,
          groups: savedGroupIds ? groups.filter((group) => savedGroupIds.includes(group.id)) : user.groups,
        },
      )
    } catch (err) {
      // Trace de diagnostic : sans ce log, une erreur de programmation (non-axios)
      // serait indiscernable d'une validation serveur dans le bandeau utilisateur.
      console.error('[UserForm] échec sauvegarde membre:', err)
      setErrors({
        general: userFacingErrorMessage(
          err,
          "L'enregistrement a échoué. Vos modifications sont toujours à l'écran, réessayez."
        ),
      })
      // La sauvegarde a échoué : la base n'a pas changé. On rétablit le radio
      // sur le rôle réellement persisté pour éviter d'afficher un état non enregistré
      // (ex. rejet 409 « dernier administrateur »).
      if (mode === 'edit' && user) {
        setRole(user.role)
      }
    } finally {
      setLoading(false)
      setPendingRoleChange(null)
    }
  }

  const handleConfirmSelfDemotion = async () => {
    setShowSelfDemotionDialog(false)
    await performSubmission()
  }

  const handleCancelSelfDemotion = () => {
    setShowSelfDemotionDialog(false)
    setPendingRoleChange(null)
  }

  return (
    <>
      <SheetPanel
        header={
          <SheetHeader className="shrink-0 px-6 py-4 pr-12 text-left">
            {user && (
              <Button type="button" variant="ghost" size="sm" className="-ml-3 w-fit" onClick={onLeave} disabled={loading}>
                <ArrowLeft aria-hidden="true" />
                Retour à la fiche
              </Button>
            )}
            <SheetTitle className="[overflow-wrap:anywhere]">
              {user ? `Modifier ${formatFullName(user.firstName, user.lastName) || user.email}` : 'Nouveau membre'}
            </SheetTitle>
          </SheetHeader>
        }
        footer={
          <>
            <Button type="button" variant="outline" onClick={onLeave} disabled={loading}>
              {user ? 'Annuler' : 'Fermer'}
            </Button>
            <Button type="button" onClick={handleSubmit} disabled={loading}>
              {loading ? 'Enregistrement...' : mode === 'create' ? 'Créer' : 'Enregistrer'}
            </Button>
          </>
        }
      >
        {/* Form — submit button lives in the footer prop (outside <form>) so JS validation fires via handleSubmit */}
        <form onSubmit={handleSubmit} className="space-y-4">
          {errors.general && (
            <Banner variant="destructive">
              <BannerDescription>{errors.general}</BannerDescription>
            </Banner>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="user-email">E-mail</Label>
            <Input
              id="user-email"
              {...noPasswordManager}
              type="email"
              value={email}
              onChange={e => handleEmailChange(e.target.value)}
              onBlur={() => {
                if (!isCreateMode) return
                setErrors(prev => ({ ...prev, email: validateEmail(email) }))
                emailValidation.validate(email)
              }}
              disabled={mode === 'edit'}
              placeholder="membre@example.com"
              required={mode === 'create'}
              aria-invalid={!!errors.email}
              aria-describedby={errors.email ? 'user-email-error' : undefined}
            />
            {errors.email && <p id="user-email-error" className="mt-1 text-xs text-destructive" role="alert">{errors.email}</p>}
            {/* R5 — avertissement non bloquant : ton neutre, pas de role="alert". */}
            {isCreateMode &&
              !errors.email &&
              emailValidation.status === 'warning' &&
              emailValidation.warningCode === 'NO_MX_RECORD' && (
                <p className="mt-1 text-xs text-muted-foreground">
                  Ce domaine ne semble pas accepter les e-mails. Vérifiez la saisie.
                </p>
              )}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="firstName">Prénom</Label>
              <Input
                id="firstName"
                {...noPasswordManager}
                type="text"
                value={firstName}
                onChange={e => {
                  setFirstName(e.target.value)
                  if (errors.firstName) setErrors(prev => ({ ...prev, firstName: validateName(e.target.value) }))
                }}
                onBlur={() => setErrors(prev => ({ ...prev, firstName: validateName(firstName) }))}
                placeholder="Jean"
                maxLength={100}
                required
                aria-invalid={!!errors.firstName}
                aria-describedby={errors.firstName ? 'firstName-error' : undefined}
              />
              {errors.firstName && <p id="firstName-error" className="mt-1 text-xs text-destructive" role="alert">{errors.firstName}</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="lastName">Nom</Label>
              <Input
                id="lastName"
                {...noPasswordManager}
                type="text"
                value={lastName}
                onChange={e => setLastName(e.target.value)}
                placeholder="Dupont"
                maxLength={100}
              />
            </div>
          </div>

          <details
            open={detailsOpen}
            onToggle={e => setDetailsOpen(e.currentTarget.open)}
            className="rounded-md border border-gray-200"
          >
            <summary className="cursor-pointer select-none px-3 py-2 text-sm font-medium text-gray-700">
              Informations complémentaires
            </summary>
            <div className="space-y-4 px-3 pb-3">
              <div className="space-y-1.5">
                <Label htmlFor="user-phone">Téléphone</Label>
                <Input
                  id="user-phone"
                  {...noPasswordManager}
                  type="tel"
                  value={phone}
                  onChange={e => handlePhoneChange(e.target.value)}
                  onBlur={() => phone && setErrors(prev => ({ ...prev, phone: validatePhone(phone) }))}
                  placeholder="+33 6 12 34 56 78"
                  aria-invalid={!!errors.phone}
                  aria-describedby={errors.phone ? 'user-phone-error' : undefined}
                />
                {errors.phone && <p id="user-phone-error" className="mt-1 text-xs text-destructive" role="alert">{errors.phone}</p>}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="user-profession">Profession</Label>
                <Input
                  id="user-profession"
                  {...noPasswordManager}
                  type="text"
                  value={profession}
                  onChange={e => setProfession(e.target.value)}
                  placeholder="Enseignant"
                  maxLength={150}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="user-informations">Informations</Label>
                <Textarea
                  id="user-informations"
                  maxLength={5000}
                  value={informations}
                  onChange={e => setInformations(e.target.value)}
                  placeholder="Notes libres (disponibilités, compétences…)"
                  rows={3}
                  className="resize-y"
                />
              </div>
            </div>
          </details>

          <fieldset className="min-w-0 space-y-1.5">
            <legend className="text-sm font-medium">Groupes</legend>
            {groupsUnavailable ? (
              <Banner variant="warning">
                <BannerDescription>
                  {isCreateMode
                    ? "Les groupes n'ont pas pu être chargés. Vous pourrez classer ce membre après l'avoir créé."
                    : "Les groupes n'ont pas pu être chargés. Enregistrer la fiche ne les modifiera pas."}
                </BannerDescription>
              </Banner>
            ) : groups.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {groupsData
                  ? 'Aucun groupe pour le moment. Créez-en avec le bouton « Groupes » de la page Membres.'
                  : 'Chargement…'}
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
                {groups.map((group) => (
                  <label
                    key={group.id}
                    htmlFor={`user-group-${group.id}`}
                    className="flex min-h-8 cursor-pointer items-center gap-2 text-sm"
                  >
                    <Checkbox
                      id={`user-group-${group.id}`}
                      checked={groupIds.includes(group.id)}
                      onCheckedChange={(checked) =>
                        setGroupIds((ids) =>
                          checked === true ? [...ids, group.id] : ids.filter((id) => id !== group.id),
                        )
                      }
                    />
                    <span className="min-w-0 [overflow-wrap:anywhere]">{group.name}</span>
                  </label>
                ))}
              </div>
            )}
          </fieldset>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">Rôle</label>
            <RadioGroup
              value={role}
              onValueChange={(v) => setRole(v as 'user' | 'admin')}
              className="flex gap-4"
            >
              <label htmlFor="role-user" className="flex items-center gap-2 cursor-pointer">
                <RadioGroupItem value="user" id="role-user" />
                <span className="text-sm text-gray-700">Membre</span>
              </label>
              <label htmlFor="role-admin" className="flex items-center gap-2 cursor-pointer">
                <RadioGroupItem value="admin" id="role-admin" />
                <span className="text-sm text-gray-700">Administrateur</span>
              </label>
            </RadioGroup>
          </div>

          {mode === 'edit' && role !== user?.role && (
            <div className="pt-2">
              <label htmlFor="send-role-notification" className="flex items-center gap-2 cursor-pointer">
                <Checkbox
                  id="send-role-notification"
                  checked={sendRoleNotification}
                  onCheckedChange={(v) => setSendRoleNotification(v === true)}
                />
                <span className="text-sm text-gray-700">Notifier le membre du changement de rôle par e-mail</span>
              </label>
              <p className="text-xs text-gray-500 mt-1 ml-6">
                Le membre recevra un e-mail l'informant de son nouveau rôle
              </p>
            </div>
          )}

          {mode === 'create' && (
            <div className="pt-2">
              <label htmlFor="send-invitation" className="flex items-center gap-2 cursor-pointer">
                <Checkbox
                  id="send-invitation"
                  checked={sendInvitation}
                  onCheckedChange={(v) => setSendInvitation(v === true)}
                />
                <span className="text-sm text-gray-700">Envoyer un e-mail d'invitation</span>
              </label>
              <p className="text-xs text-gray-500 mt-1 ml-6">
                Le membre recevra un e-mail de bienvenue avec un lien vers la page de connexion
              </p>
            </div>
          )}
        </form>
      </SheetPanel>

      {/* Self-demotion confirmation dialog — rendered as a Fragment sibling to avoid nested Radix portals */}
      {showSelfDemotionDialog && (
        <SelfDemotionConfirmDialog
          open={showSelfDemotionDialog}
          onConfirm={handleConfirmSelfDemotion}
          onCancel={handleCancelSelfDemotion}
        />
      )}
    </>
  )
}
