/**
 * Fragments SQL partagés autour des créneaux (`slots`).
 *
 * Centralise les bouts de requête réutilisés par plusieurs surfaces afin
 * d'éviter la divergence silencieuse (ex. correction côté public oubliée côté
 * admin).
 */

/**
 * Sous-requête corrélée agrégeant les réservants d'un créneau en `json_agg`.
 *
 * **Pré-requis** : la requête englobante DOIT exposer la table `slots` sous
 * l'alias `s` (le fragment référence `s.id`).
 *
 * Le nom est composé côté SQL via `CONCAT(first_name, last_name)` trimé ;
 * `NULLIF(…, '')` renvoie `null` si les deux champs sont vides (cas théorique :
 * `first_name` est requis côté Zod). `json_agg` renvoie `NULL` (et non `[]`)
 * lorsqu'aucune réservation n'existe — le client traite `null`/`[]`/absent de
 * façon identique (aucune section de noms).
 *
 * Clés `id`/`name` déjà camelCase → traversent `snakeToCamelMiddleware` sans
 * transformation.
 */
export const VOLUNTEERS_AGG_FRAGMENT = `(
    SELECT json_agg(json_build_object(
      'id', u.id,
      'name', NULLIF(TRIM(CONCAT(u.first_name, ' ', u.last_name)), '')
    ))
    FROM bookings b
    JOIN users u ON b.user_id = u.id
    WHERE b.slot_id = s.id
  ) AS volunteers`

/**
 * Sous-requête corrélée agrégeant les inscrits d'un créneau AVEC leur présence,
 * pour la liste admin des créneaux d'un événement (`slot.service.getSlotsByEvent`)
 * et elle seule : `VOLUNTEERS_AGG_FRAGMENT`, partagé avec les surfaces membre et
 * publique, n'expose jamais la présence ni son auteur.
 *
 * **Pré-requis** : la requête englobante expose `slots` sous l'alias `s`.
 *
 * `isAccountable` se lit dans la vue `accountable_bookings`, seule définition
 * d'une réservation comptable : le client n'en recompose pas les filtres pour
 * décider d'afficher les actions de présence.
 *
 * `attendanceChangedBy` vaut `null` tant que personne n'a touché à la présence,
 * et aussi quand le compte de l'auteur a été supprimé (`ON DELETE SET NULL`) :
 * `attendanceChangedAt` départage les deux cas. Clés déjà camelCase, comme
 * `VOLUNTEERS_AGG_FRAGMENT`. Même départage pour `adminBookedAt` / `adminBookedBy`.
 */
export const ADMIN_ROSTER_AGG_FRAGMENT = `(
    SELECT json_agg(json_build_object(
      'bookingId', b.id,
      'userId', u.id,
      'name', NULLIF(TRIM(CONCAT(u.first_name, ' ', u.last_name)), ''),
      'isAbsent', b.is_absent,
      'isAccountable', EXISTS (SELECT 1 FROM accountable_bookings ab WHERE ab.booking_id = b.id),
      'attendanceChangedAt', b.attendance_changed_at,
      'attendanceChangedBy', CASE WHEN author.id IS NULL THEN NULL ELSE json_build_object(
        'id', author.id,
        'name', TRIM(CONCAT(author.first_name, ' ', author.last_name))
      ) END,
      'adminBookedAt', b.admin_booked_at,
      'adminBookedBy', CASE WHEN booker.id IS NULL THEN NULL ELSE json_build_object(
        'id', booker.id,
        'name', TRIM(CONCAT(booker.first_name, ' ', booker.last_name))
      ) END
    ) ORDER BY b.created_at, b.id)
    FROM bookings b
    JOIN users u ON b.user_id = u.id
    LEFT JOIN users author ON author.id = b.attendance_changed_by
    LEFT JOIN users booker ON booker.id = b.admin_booked_by
    WHERE b.slot_id = s.id
  ) AS roster`
