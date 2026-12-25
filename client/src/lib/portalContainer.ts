/**
 * Conteneur unique des surfaces flottantes (fenêtres, menus, infobulles).
 *
 * Voile et fenêtre partagent le même étage : leur ordre dans le DOM arbitre. Or
 * certaines extensions réordonnent les enfants directs de `<body>` (Bitwarden
 * garde son menu en dernier en déplaçant le dernier élément avant lui), ce qui
 * plaçait la fenêtre sous son voile et la rendait incliquable.
 *
 * `undefined` hors de l'application (tests) : Radix se rabat sur `<body>`.
 */
export function portalContainer(): HTMLElement | undefined {
  return document.getElementById('portals') ?? undefined
}
