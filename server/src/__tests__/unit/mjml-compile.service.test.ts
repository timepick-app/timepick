import { describe, it, expect, jest } from '@jest/globals'
import { substituteSubjectVariables, substituteVariables, type VariablesPayload } from '../../services/mjml-compile.service'

// Le vrai module tire un paquet ESM que Jest ne sait pas transformer.
jest.mock('isomorphic-dompurify')

describe('substituteVariables', () => {
  it('replaces all four legacy variables', () => {
    const out = substituteVariables(
      '<p>{{event_name}} / {{event_description}} / {{magic_link}} / {{expiration_date}}</p>',
      {
        event_name: 'Soirée',
        event_description: 'desc',
        magic_link: 'https://x',
        expiration_date: '31/12',
      }
    )
    expect(out).toBe('<p>Soirée / desc / https://x / 31/12</p>')
  })

  it('remplace les variables de réservation (slot_date, slot_time, calendar_url)', () => {
    const out = substituteVariables(
      '<p>{{slot_date}} à {{slot_time}} — <a href="{{calendar_url}}">Gérer</a></p>',
      {
        slot_date: '2026-06-01',
        slot_time: '14:30',
        calendar_url: 'https://example.test/events/abc',
      }
    )
    expect(out).toBe('<p>2026-06-01 à 14:30 — <a href="https://example.test/events/abc">Gérer</a></p>')
  })

  it('remplace user_first_name, user_last_name et user_full_name', () => {
    const out = substituteVariables(
      '<p>{{user_first_name}} {{user_last_name}} / {{user_full_name}}</p>',
      {
        user_first_name: 'Marie',
        user_last_name: 'Curie',
        user_full_name: 'Marie Curie',
      }
    )
    expect(out).toBe('<p>Marie Curie / Marie Curie</p>')
  })

  it('replaces missing variables with empty string', () => {
    const out = substituteVariables('<p>{{event_name}}!</p>', {})
    expect(out).toBe('<p>!</p>')
  })

  it('treats values containing $1/$& literally (regression on regex backrefs)', () => {
    const out = substituteVariables('<p>{{event_name}}</p>', {
      event_name: 'Pay $50 for $& and $1',
    })
    expect(out).toBe('<p>Pay $50 for $&amp; and $1</p>')
  })

  it('échappe les noms et le nom de l’événement dans le corps, pas dans l’objet', () => {
    const vars = {
      user_first_name: '<a href="https://x.test">Ici</a>',
      user_last_name: "O'Neil & fils",
      user_full_name: '<b>Ici</b>',
      event_name: 'Repas <18 ans> & "jeux"',
    }
    const source = '{{user_first_name}} {{user_last_name}} {{user_full_name}} {{event_name}}'
    expect(substituteVariables(source, vars)).toBe(
      '&lt;a href=&quot;https://x.test&quot;&gt;Ici&lt;/a&gt; O&#39;Neil &amp; fils &lt;b&gt;Ici&lt;/b&gt; Repas &lt;18 ans&gt; &amp; &quot;jeux&quot;',
    )
    expect(substituteSubjectVariables('{{event_name}}', vars)).toBe('Repas <18 ans> & "jeux"')
  })

  it('insère telles quelles les valeurs déjà en HTML et les URL', () => {
    const vars = {
      event_description: '<p>Venez <strong>nombreux</strong></p>',
      cancellation_reason: '<strong>Motif :</strong> Pluie &amp; vent',
      magic_link: 'https://x.test/?a=1&b=2',
    }
    expect(substituteVariables('{{event_description}}{{cancellation_reason}}{{magic_link}}', vars)).toBe(
      vars.event_description + vars.cancellation_reason + vars.magic_link,
    )
  })

  it('keeps regex-safety on the new variables (slot_time with $1)', () => {
    const out = substituteVariables('<p>{{slot_time}}</p>', {
      slot_time: '$1 / $& / $`',
    })
    expect(out).toBe('<p>$1 / $& / $`</p>')
  })

  it('ignores unknown {{...}} tokens', () => {
    const out = substituteVariables('<p>{{unknown}} {{event_name}}</p>', {
      event_name: 'X',
    })
    expect(out).toBe('<p>{{unknown}} X</p>')
  })

  it('laisse littérales les anciennes clés supprimées (user_name, cancel_link hors whitelist)', () => {
    // user_name et cancel_link ont été retirées de SUBSTITUTABLE_KEYS :
    // elles doivent rester littérales plutôt que d'être substituées par ''.
    const retired = { user_name: 'Alice', cancel_link: 'https://x/cancel' }
    const out = substituteVariables('<p>{{user_name}} <a href="{{cancel_link}}">Annuler</a></p>', retired as VariablesPayload)
    expect(out).toBe('<p>{{user_name}} <a href="{{cancel_link}}">Annuler</a></p>')
  })
})
