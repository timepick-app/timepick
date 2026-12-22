import { EMAIL_BRAND_FACTORY_DEFAULTS } from '../emailBrandDefaults'

describe('emailBrandDefaults', () => {
  it('exports the 5 factory values (4 from migration 006 + buttonTextColor from migration 016; background_color dropped in migration 022)', () => {
    expect(EMAIL_BRAND_FACTORY_DEFAULTS).toEqual({
      logoUrl: null,
      primaryColor: '#18181b',
      buttonTextColor: '#ffffff',
      fontFamily: 'Inter, Arial, sans-serif',
      buttonBorderRadius: 4,
    })
  })
})
