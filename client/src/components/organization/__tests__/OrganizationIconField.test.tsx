import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { OrganizationIconField } from '../OrganizationIconField'
import { OrganizationHead } from '@/components/OrganizationHead'
import { PUBLIC_ORGANIZATION_QUERY_KEY } from '@/hooks/usePublicOrganization'

const { post, del, get, readImageFile, toastSuccess, toastError } = vi.hoisted(() => ({
  post: vi.fn(),
  del: vi.fn(),
  get: vi.fn(),
  readImageFile: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}))
vi.mock('@/services/api', () => ({ default: { post, delete: del, get } }))
vi.mock('sonner', () => ({ toast: { success: toastSuccess, error: toastError } }))
// jsdom ne décode aucune image.
vi.mock('@/lib/readImageFile', () => ({ readImageFile }))
// jsdom ne mesure rien : le recadreur est réduit à un bouton qui annonce une zone.
const area = { x: 10.4, y: 0, width: 200.3, height: 200.3 }
vi.mock('react-easy-crop', () => ({
  default: ({
    onCropAreaChange,
    initialCroppedAreaPixels,
  }: {
    onCropAreaChange: (p: unknown, a: typeof area) => void
    initialCroppedAreaPixels?: typeof area
  }) => (
    <button
      type="button"
      data-initial={initialCroppedAreaPixels && JSON.stringify(initialCroppedAreaPixels)}
      onClick={() => onCropAreaChange(null, area)}
    >
      déplacer
    </button>
  ),
}))

const file = new File(['image'], 'icone.png', { type: 'image/png' })

const renderField = (iconVersion = '', variant: 'admin' | 'setup' = 'admin') => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  queryClient.setQueryData(PUBLIC_ORGANIZATION_QUERY_KEY, {
    name: 'Chorale du Marais',
    logo: '',
    description: '',
    homepageFacade: true,
    timezone: 'Europe/Paris',
    iconVersion,
  })
  render(
    <QueryClientProvider client={queryClient}>
      <OrganizationHead />
      <OrganizationIconField name="Chorale du Marais" variant={variant} />
    </QueryClientProvider>,
  )
}

const drop = async (width: number, height: number) => {
  readImageFile.mockResolvedValue({ file, src: 'data:image/png;base64,AA==', width, height })
  await userEvent.upload(screen.getByTestId('organization-icon-input'), file)
}
const sentForm = () => Object.fromEntries((post.mock.calls[0][1] as FormData).entries())
const iconHref = () => document.head.querySelector('link[rel="icon"]')!.getAttribute('href')

describe('OrganizationIconField', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    document.head.innerHTML = `
      <link rel="icon" href="/favicon-96x96.png" />
      <link rel="shortcut icon" href="/favicon.ico" />
      <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
      <meta name="apple-mobile-web-app-title" content="TimePick" />`
    post.mockResolvedValue({ data: { data: { iconVersion: 'v2' } } })
    del.mockResolvedValue({})
  })

  it('sans personnalisation : état par défaut, rien à rétablir, onglet inchangé, raccourci iPhone au nom de l’organisation', () => {
    renderField()
    expect(screen.getByTestId('organization-icon-state')).toHaveTextContent('Icône TimePick par défaut')
    expect(screen.getByText('Glissez un fichier ici ou cliquez pour parcourir')).toBeInTheDocument()
    expect(screen.queryByTestId('organization-icon-reset-button')).not.toBeInTheDocument()
    expect(iconHref()).toBe('/favicon-96x96.png')
    expect(document.head.querySelector('meta')).toHaveAttribute('content', 'Chorale du Marais')
  })

  it('image 3:1 : recadre, envoie un cadre entier et met à jour l’onglet ouvert', async () => {
    renderField()
    await drop(900, 300)
    const dialog = await screen.findByRole('dialog', { name: "Cadrer l'icône" })
    expect(post).not.toHaveBeenCalled()

    await userEvent.click(within(dialog).getByText('déplacer'))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Utiliser ce cadrage' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(post.mock.calls[0][0]).toBe('/admin/settings/organization/icon')
    expect(JSON.parse(sentForm().crop as string)).toEqual({ x: 10, y: 0, size: 200 })
    expect(screen.getByTestId('organization-icon-state')).toHaveTextContent('Icône de votre organisation')
    expect(screen.getByText('Glissez un nouveau fichier ou cliquez pour le remplacer')).toBeInTheDocument()
    expect(iconHref()).toContain('/favicon-96x96.png?v=v2')
    expect(document.head.querySelector('link[rel="apple-touch-icon"]')!.getAttribute('href')).toContain('?v=v2')
    expect(get).not.toHaveBeenCalled()
  })

  it('« Modifier le cadrage » rouvre la même image au cadrage enregistré, jusqu’au retour à TimePick', async () => {
    renderField('v1')
    expect(screen.queryByTestId('organization-icon-recrop-button')).not.toBeInTheDocument()
    await drop(900, 300)
    await userEvent.click(await screen.findByText('déplacer'))
    await userEvent.click(screen.getByRole('button', { name: 'Utiliser ce cadrage' }))

    await userEvent.click(await screen.findByRole('button', { name: 'Modifier le cadrage' }))
    expect(JSON.parse((await screen.findByText('déplacer')).dataset.initial!)).toEqual({ x: 10, y: 0, width: 200, height: 200 })
    await userEvent.click(screen.getByRole('button', { name: 'Annuler' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Modifier le cadrage' })).toHaveFocus())
    expect(post).toHaveBeenCalledTimes(1)

    post.mockResolvedValue({ data: { data: { iconVersion: 'v3' } } })
    await userEvent.click(screen.getByRole('button', { name: 'Modifier le cadrage' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Utiliser ce cadrage' }))
    await waitFor(() => expect(iconHref()).toContain('?v=v3'))
    const second = Object.fromEntries((post.mock.calls[1][1] as FormData).entries())
    expect(second.icon).toBeInstanceOf(File)
    expect(JSON.parse(second.crop as string)).toEqual({ x: 10, y: 0, size: 200 })
    expect(screen.getByRole('button', { name: 'Modifier le cadrage' })).toBeInTheDocument()

    await userEvent.click(screen.getByTestId('organization-icon-reset-button'))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Modifier le cadrage' })).not.toBeInTheDocument())
  })

  it('« Garder l’image entière » envoie l’image sans cadre', async () => {
    renderField('', 'setup')
    await drop(900, 300)
    await userEvent.click(await screen.findByRole('button', { name: "Garder l'image entière" }))
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    expect(post.mock.calls[0][0]).toBe('/setup/organization/icon')
    expect(sentForm()).not.toHaveProperty('crop')
  })

  it('image carrée : la fenêtre s’ouvre aussi, cadre entier par défaut, sans choix redondant', async () => {
    renderField()
    await drop(400, 400)
    const confirm = await screen.findByRole('button', { name: 'Utiliser ce cadrage' })
    expect(screen.queryByRole('button', { name: "Garder l'image entière" })).not.toBeInTheDocument()
    await userEvent.click(confirm)
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    expect(JSON.parse(sentForm().crop as string)).toEqual({ x: 0, y: 0, size: 400 })
  })

  it('« Annuler » n’enregistre rien', async () => {
    renderField('v1')
    await drop(900, 300)
    await userEvent.click(await screen.findByRole('button', { name: 'Annuler' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(post).not.toHaveBeenCalled()
    expect(iconHref()).toContain('?v=v1')
    await waitFor(() => expect(screen.getByTestId('organization-icon-input')).toHaveFocus())
  })

  it('échec de l’envoi : la fenêtre reste ouverte, avec le motif, et l’envoi peut être rejoué', async () => {
    post.mockRejectedValueOnce(Object.assign(new Error('500'), { response: { status: 500, data: {} } }))
    renderField('v1')
    await drop(900, 300)
    const confirm = await screen.findByRole('button', { name: 'Utiliser ce cadrage' })
    await userEvent.click(confirm)

    expect(await screen.findByRole('alert')).toHaveTextContent('Votre cadrage est toujours à l\'écran')
    expect(iconHref()).toContain('?v=v1')
    expect(toastError).not.toHaveBeenCalled()

    await userEvent.click(confirm)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(iconHref()).toContain('?v=v2')
  })

  it('image trop petite ou illisible : motif affiché, fenêtre fermée', async () => {
    renderField()
    await drop(600, 40)
    expect(await screen.findByRole('alert')).toHaveTextContent('Image trop petite (600 × 40 px)')
    const input = screen.getByTestId('organization-icon-input')
    expect(input).toHaveAccessibleDescription(/Image trop petite/)
    await waitFor(() => expect(input).toHaveFocus())

    // Un refus plus récent (format) remplace le précédent au lieu de s'y ajouter.
    fireEvent.drop(screen.getByTestId('organization-icon-dropzone'), {
      dataTransfer: { files: [new File(['x'], 'doc.pdf', { type: 'application/pdf' })] },
    })
    expect(screen.getByRole('alert')).toHaveTextContent('Format de fichier non supporté')

    readImageFile.mockRejectedValue(new Error('decode'))
    await userEvent.upload(screen.getByTestId('organization-icon-input'), file)
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('illisible ou endommagée'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it.each([
    [179, 'floue sur téléphone', true],
    [180, 'trop petite pour zoomer', true],
    [181, '', false],
  ])('image de %i px de côté : zoom et avertissement', async (side, text, disabled) => {
    renderField()
    await drop(side, side)
    const zoom = await screen.findByRole('slider', { name: 'Zoom' })
    if (disabled) {
      expect(zoom).toBeDisabled()
      expect(screen.getByText(new RegExp(text))).toBeInTheDocument()
    } else {
      expect(zoom).toBeEnabled()
      expect(zoom).not.toHaveAttribute('aria-describedby')
    }
  })

  it('« Rétablir l’icône TimePick » remet l’icône d’origine dans l’onglet, sans passer par le cache', async () => {
    renderField('v1')
    await userEvent.click(screen.getByTestId('organization-icon-reset-button'))
    await waitFor(() => expect(iconHref()).toBe('/favicon-96x96.png?v=timepick'))
    expect(del).toHaveBeenCalledWith('/admin/settings/organization/icon')
    expect(screen.getByTestId('organization-icon-state')).toHaveTextContent('Icône TimePick par défaut')
    await waitFor(() => expect(screen.getByTestId('organization-icon-input')).toHaveFocus())
  })

  it('échec du rétablissement : l’icône personnalisée reste affichée', async () => {
    del.mockRejectedValue(new Error('réseau'))
    renderField('v1')
    await userEvent.click(screen.getByTestId('organization-icon-reset-button'))
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1))
    expect(iconHref()).toContain('?v=v1')
    expect(screen.getByTestId('organization-icon-reset-button')).toBeEnabled()
    expect(screen.getByTestId('organization-icon-input')).toHaveFocus()
  })
})
