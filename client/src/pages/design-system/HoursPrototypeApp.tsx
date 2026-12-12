import { Navigate, Route, Routes } from 'react-router-dom'
import { AdminEventScreen } from './hours-prototype/AdminEventScreen'
import { AdminHoursScreen } from './hours-prototype/AdminHoursScreen'
import { AdminSettingsScreen } from './hours-prototype/AdminSettingsScreen'
import { MemberAgendaScreen } from './hours-prototype/MemberAgendaScreen'
import { MemberEventScreen } from './hours-prototype/MemberEventScreen'
import { MyHoursScreen } from './hours-prototype/MyHoursScreen'
import { PrototypeLayout } from './hours-prototype/PrototypeLayout'
import { HoursStoreProvider } from './hours-prototype/store'

/**
 * Maquette cliquable « Types d'heures et heures déclarées » : données
 * fictives en mémoire, aucun appel serveur. Montée hors de la mise en page du
 * Design System pour disposer de toute la fenêtre et des vrais paliers responsives.
 */
export function HoursPrototypeApp() {
  return (
    <HoursStoreProvider>
      <Routes>
        <Route element={<PrototypeLayout />}>
          <Route index element={<Navigate to="me" replace />} />
          <Route path="me" element={<MemberAgendaScreen />} />
          <Route path="me/heures" element={<MyHoursScreen />} />
          <Route path="me/events/:id" element={<MemberEventScreen />} />
          <Route path="admin/heures" element={<AdminHoursScreen />} />
          <Route path="admin/settings" element={<AdminSettingsScreen />} />
          <Route path="admin/events" element={<Navigate to="e1" replace />} />
          <Route path="admin/events/:id" element={<AdminEventScreen />} />
        </Route>
      </Routes>
    </HoursStoreProvider>
  )
}
