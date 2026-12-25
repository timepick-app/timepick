import { test, expect } from '@playwright/test'
import { loginAsAdmin } from './helpers/auth'

const API = 'http://localhost:3000/api/test'

/**
 * Écran d'accord « Aider à améliorer TimePick » : remplace la page demandée
 * tant que personne n'a répondu. La préparation des autres parcours enregistre
 * un refus d'office (`POST /api/test/users`) ; ici, la réponse est effacée.
 */
test('écran d’accord : bloque l’administration jusqu’à la réponse, puis ouvre la page demandée', async ({ page }) => {
  expect(await loginAsAdmin(page)).toBe(true)
  expect((await page.request.delete(`${API}/sharing`)).ok()).toBe(true)

  await page.goto('/admin/users')
  await expect(page.getByRole('heading', { level: 1, name: 'Aider à améliorer TimePick' })).toBeFocused()
  await expect(page.getByRole('navigation')).toHaveCount(0)
  const save = page.getByRole('button', { name: 'Enregistrer mes choix' })
  await expect(page.getByRole('radio', { checked: true })).toHaveCount(0)
  await expect(save).toBeDisabled()

  const refusals = page.getByText('Non, ne pas les transmettre')
  await refusals.first().click()
  await expect(save).toBeDisabled()
  await refusals.last().click()
  await save.click()
  await expect(page.getByRole('heading', { level: 1, name: 'Membres' })).toBeVisible()
  await expect(page).toHaveURL(/\/admin\/users$/)
  await expect(page.getByText('Choix enregistrés.')).toBeVisible()

  // Réponse gardée : l'écran ne revient pas.
  await page.goto('/admin/settings?tab=organization')
  await expect(page.getByText('Transmission désactivée', { exact: true })).toHaveCount(2)
})
