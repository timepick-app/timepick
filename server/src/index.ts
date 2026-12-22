import './bootstrap-env';
import './instrument';
import app from './app';
import { runRenderEmailHealthcheck, TEMPLATE_KEYS } from './services/render-email.service';
import { loadOrganizationTimezone } from './services/timezone-settings.service';
import { getOrgTimezone } from './utils/orgTimezone';
import { getFeedbackForwarding, startFeedbackForwardSweep } from './services/feedback-forward.service';

const PORT = process.env.PORT || 3000;

// D-ext7 fail-fast: refuse to bind a port if any transactional email
// template would fail at runtime. The healthcheck runs migration-006 seeds +
// shell template against `compileMjml` and surfaces every failure in one
// structured error. Devs must run `npm --workspace server run migrate` (or
// equivalent) before starting the server, otherwise the brand singleton row
// will be missing and bootServer will exit with code 1.
async function bootServer(): Promise<void> {
  await runRenderEmailHealthcheck();
  console.log(`[renderEmail] healthcheck ok (${TEMPLATE_KEYS.size}/${TEMPLATE_KEYS.size} templates)`);
  // Fuseau de l'organisation en mémoire avant la première requête : aucun
  // helper de date ne répond avec le défaut sur une instance réglée.
  await loadOrganizationTimezone();
  console.log(`[orgTimezone] ${getOrgTimezone()}`);
  // Configuration partielle du transfert des retours : refus de démarrer.
  const forwarding = getFeedbackForwarding();
  console.log(`[feedbackForwarding] ${forwarding ? `${forwarding.config.owner}/${forwarding.config.repo}` : 'désactivé'}`);
  app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
    startFeedbackForwardSweep();
  });
}

bootServer().catch((err) => {
  console.error('[boot] fatal — server will not start', err);
  process.exit(1);
});
