import { setImmediate as nextTurn } from 'timers/promises'

/**
 * Attend qu'un espion ait reçu `count` appels : les e-mails partent en tâche de
 * fond, après la réponse HTTP et une lecture en base dont la durée dépend de la
 * charge de la machine. Au bout de 5 s, rend la main : l'assertion qui suit
 * échoue alors avec son propre message.
 */
export async function waitForCalls(spy: { mock: { calls: unknown[] } }, count = 1): Promise<void> {
  const deadline = performance.now() + 5000
  while (spy.mock.calls.length < count && performance.now() < deadline) await nextTurn()
}
