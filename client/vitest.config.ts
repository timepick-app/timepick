import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import path from 'path'

// Fuseau du process de test, imposé dans ce fichier (pas dans un setupFiles,
// évalué dans chaque worker après le démarrage) : America/New_York diffère de
// l'organisation par défaut (Europe/Paris) de 6 h. Tout code client qui formate
// ou rattache à un jour dans le fuseau du navigateur au lieu de celui de
// l'organisation échoue alors, quel que soit le fuseau du poste ou de la CI
// (cette affectation écrase toute variable TZ reçue). Node relit
// `process.env.TZ` à chaque affectation ; les workers, lancés ensuite, en
// héritent. Garde : src/__tests__/process-timezone.test.ts.
process.env.TZ = 'America/New_York'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    // Plafonne le pool (défaut = nb de CPU, soit ~10 ici) : limite la RAM et
    // le nombre de forks par instance vitest. Cf. scripts/run-vitest-single.js.
    maxWorkers: 4
  }
})

