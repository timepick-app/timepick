import { useState, useCallback } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Banner, BannerDescription } from '@/components/ui/banner'
import {
  useMagicLinkConfig,
} from '@/hooks/useMagicLinkConfig'
import {
  useUpdateMagicLinkConfig,
  MAX_SESSION_TTL,
  MIN_MEMBER_SESSION_TTL,
  MAX_MEMBER_SESSION_TTL,
} from '@/hooks/useUpdateMagicLinkConfig'
import { type DurationConfig, secondsToDisplay, convertToSeconds, type TimeUnit } from '@/lib/duration-utils'
import { DurationField } from './DurationField'

interface SessionTTLCardProps {
  className?: string
}

const ADMIN_SESSION_CONFIG: DurationConfig = {
  defaultValue: 2,
  defaultUnit: 'hours',
  minSeconds: 300,
  maxSeconds: MAX_SESSION_TTL,
}

const MEMBER_SESSION_CONFIG: DurationConfig = {
  defaultValue: 30,
  defaultUnit: 'days',
  minSeconds: MIN_MEMBER_SESSION_TTL,
  maxSeconds: MAX_MEMBER_SESSION_TTL,
}

const ADMIN_SESSION_UNITS: TimeUnit[] = ['minutes', 'hours']
const MEMBER_SESSION_UNITS: TimeUnit[] = ['hours', 'days']

/** Message E1 d'une durée (sous son champ), ou chaîne vide si elle est valide. */
function durationError(value: string, unit: TimeUnit, config: DurationConfig, range: string): string {
  const parsed = parseInt(value, 10)
  if (value === '' || isNaN(parsed)) return 'Saisissez un nombre entier.'
  const seconds = convertToSeconds(parsed, unit)
  return seconds < config.minSeconds || seconds > config.maxSeconds ? range : ''
}

const ADMIN_RANGE_ERROR = 'La durée doit être comprise entre 5 minutes et 24 heures.'
const MEMBER_RANGE_ERROR = 'La durée doit être comprise entre 1 et 90 jours.'

/** Motif R11 de la première durée invalide, ou chaîne vide. */
function sessionReason(
  adminVal: string,
  adminUnit: TimeUnit,
  memberVal: string,
  memberUnit: TimeUnit,
): string {
  const admin = parseInt(adminVal, 10)
  if (adminVal === '' || isNaN(admin)) {
    return 'Saisissez un nombre entier pour la session administrateur.'
  }
  const adminSeconds = convertToSeconds(admin, adminUnit)
  if (adminSeconds < ADMIN_SESSION_CONFIG.minSeconds || adminSeconds > ADMIN_SESSION_CONFIG.maxSeconds) {
    return 'La session administrateur doit durer entre 5 minutes et 24 heures pour enregistrer.'
  }
  const member = parseInt(memberVal, 10)
  if (memberVal === '' || isNaN(member)) {
    return 'Saisissez un nombre entier pour la session membre.'
  }
  const memberSeconds = convertToSeconds(member, memberUnit)
  if (memberSeconds < MEMBER_SESSION_CONFIG.minSeconds || memberSeconds > MEMBER_SESSION_CONFIG.maxSeconds) {
    return 'La session membre doit durer entre 1 et 90 jours pour enregistrer.'
  }
  return ''
}

/**
 * Paramètres → Authentification, carte « Sessions » (AD-9) : durée de la session
 * administrateur (`session_ttl`) et de la session membre (`member_session_ttl`),
 * cette dernière prolongée à chaque visite dans la limite de 90 jours.
 */
export const SessionTTLCard = ({ className = '' }: SessionTTLCardProps) => {
  const { data: magicLinkConfig, isLoading, error } = useMagicLinkConfig()
  const { mutate: updateConfig, isPending } = useUpdateMagicLinkConfig()

  const [adminValue, setAdminValue] = useState<string>(ADMIN_SESSION_CONFIG.defaultValue.toString())
  const [adminUnit, setAdminUnit] = useState<TimeUnit>(ADMIN_SESSION_CONFIG.defaultUnit)
  const [memberValue, setMemberValue] = useState<string>(MEMBER_SESSION_CONFIG.defaultValue.toString())
  const [memberUnit, setMemberUnit] = useState<TimeUnit>(MEMBER_SESSION_CONFIG.defaultUnit)
  // R12a : l'erreur d'un champ n'apparaît qu'une fois ce champ modifié.
  const [adminTouched, setAdminTouched] = useState(false)
  const [memberTouched, setMemberTouched] = useState(false)
  const [syncedConfig, setSyncedConfig] = useState<typeof magicLinkConfig>(undefined)

  const syncFrom = useCallback((config: NonNullable<typeof magicLinkConfig>) => {
    const admin = secondsToDisplay(config.sessionTTL, ADMIN_SESSION_CONFIG, ADMIN_SESSION_UNITS)
    setAdminValue(admin.value.toString())
    setAdminUnit(admin.unit)
    const member = secondsToDisplay(config.memberSessionTTL, MEMBER_SESSION_CONFIG, MEMBER_SESSION_UNITS)
    setMemberValue(member.value.toString())
    setMemberUnit(member.unit)
    setAdminTouched(false)
    setMemberTouched(false)
  }, [])

  // Resync hors-effet : on aligne le formulaire sur la config fetchée dès que
  // sa référence change (montage + après mutation), sans re-rendu en cascade.
  if (magicLinkConfig && magicLinkConfig !== syncedConfig) {
    setSyncedConfig(magicLinkConfig)
    syncFrom(magicLinkConfig)
  }

  // Motif calculé au rendu (R10–R12b) : affiché dès qu'il existe.
  const reason = sessionReason(adminValue, adminUnit, memberValue, memberUnit)

  const adminError = adminTouched
    ? durationError(adminValue, adminUnit, ADMIN_SESSION_CONFIG, ADMIN_RANGE_ERROR)
    : ''
  const memberError = memberTouched
    ? durationError(memberValue, memberUnit, MEMBER_SESSION_CONFIG, MEMBER_RANGE_ERROR)
    : ''

  const handleSave = () => {
    if (reason || !magicLinkConfig) return
    updateConfig({
      adminTTL: magicLinkConfig.adminTTL,
      userTTL: magicLinkConfig.userTTL,
      sessionTTL: convertToSeconds(parseInt(adminValue, 10), adminUnit),
      memberSessionTTL: convertToSeconds(parseInt(memberValue, 10), memberUnit),
    })
  }

  // Un champ vidé compte comme une modification : « Réinitialiser » reste disponible.
  const parsedAdmin = parseInt(adminValue, 10)
  const parsedMember = parseInt(memberValue, 10)
  const isDirty = magicLinkConfig != null
    && (isNaN(parsedAdmin)
      || isNaN(parsedMember)
      || convertToSeconds(parsedAdmin, adminUnit) !== magicLinkConfig.sessionTTL
      || convertToSeconds(parsedMember, memberUnit) !== magicLinkConfig.memberSessionTTL)

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle as="h2" className="flex items-center justify-between">
          <span>Sessions</span>
          {isLoading && (
            <span className="text-sm font-normal text-muted-foreground">
              Chargement...
            </span>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        {error && (
          <Banner variant="destructive">
            <BannerDescription>
              Erreur de chargement de la configuration. Veuillez réessayer.
            </BannerDescription>
          </Banner>
        )}

        <p className="text-sm text-muted-foreground">
          Durée de connexion après le clic sur le lien. La session d'un membre se prolonge à chaque visite, sans dépasser 90 jours après la connexion par lien.
        </p>

        <div className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="session-ttl">Session Administrateur</Label>

            <DurationField
              id="session-ttl"
              value={adminValue}
              unit={adminUnit}
              units={ADMIN_SESSION_UNITS}
              onChange={(value, unit) => { setAdminValue(value); setAdminUnit(unit); setAdminTouched(true) }}
              disabled={isLoading || isPending}
              invalid={!!adminError}
              describedBy={adminError ? 'session-ttl-error' : undefined}
            />

            {adminError && (
              <p id="session-ttl-error" role="alert" className="text-xs text-destructive">
                {adminError}
              </p>
            )}

            <p className="text-xs text-muted-foreground">
              5min — 24h
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="member-session-ttl">Session Membre</Label>

            <DurationField
              id="member-session-ttl"
              value={memberValue}
              unit={memberUnit}
              units={MEMBER_SESSION_UNITS}
              onChange={(value, unit) => { setMemberValue(value); setMemberUnit(unit); setMemberTouched(true) }}
              disabled={isLoading || isPending}
              invalid={!!memberError}
              describedBy={memberError ? 'member-session-ttl-error' : undefined}
            />

            {memberError && (
              <p id="member-session-ttl-error" role="alert" className="text-xs text-destructive">
                {memberError}
              </p>
            )}

            <p className="text-xs text-muted-foreground">
              1 — 90 jours · prolongée à chaque visite
            </p>
          </div>

          {reason && (
            <p
              id="session-ttl-reason"
              className="text-xs text-muted-foreground text-right"
            >
              {reason}
            </p>
          )}

          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => magicLinkConfig && syncFrom(magicLinkConfig)}
              disabled={isLoading || isPending || !isDirty}
              type="button"
            >
              Réinitialiser
            </Button>

            <Button
              onClick={handleSave}
              disabled={!!reason || isLoading || isPending || !isDirty}
              aria-describedby={reason ? 'session-ttl-reason' : undefined}
              className="min-w-[120px]"
              data-testid="save-session-ttl-button"
            >
              {isPending ? 'Sauvegarde...' : 'Sauvegarder'}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
