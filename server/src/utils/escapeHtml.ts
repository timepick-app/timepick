/** Texte saisi par un utilisateur, échappé pour le corps HTML d'un e-mail ; sauts de ligne en `<br>`. */
export function escapeUserText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/\r?\n/g, '<br>')
}
