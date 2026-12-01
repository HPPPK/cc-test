import { expect, test } from 'bun:test'
import { resolveExpertManagedPlaywrightPresentation, shouldPreserveExpertHumanVerificationPage } from './PlaywrightTool.js'

test('workflow public browsing uses background presentation and same-page verification', () => {
  const env = { CC_JIANGXIA_PUBLIC_WEB_MANAGED_PRESENTATION: 'assistable_background', CC_JIANGXIA_PUBLIC_WEB_HUMAN_VERIFICATION_HANDOFF: '1' }
  expect(resolveExpertManagedPlaywrightPresentation(env)).toBe('assistable_background')
  expect(shouldPreserveExpertHumanVerificationPage(env)).toBe(true)
  expect(shouldPreserveExpertHumanVerificationPage({})).toBe(false)
})
