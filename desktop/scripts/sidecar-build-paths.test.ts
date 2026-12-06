import { describe, expect, it } from 'vitest'
import path from 'node:path'
import { resolveSidecarResourceRoot } from './sidecar-build-paths'

describe('sidecar build resource paths', () => {
  const desktop = path.resolve('/fixture/desktop')

  it('preserves app and release resource locations when no staging root is provided', () => {
    for (const override of [undefined, '', '  ']) {
      expect(resolveSidecarResourceRoot(desktop, override)).toBe(path.join(desktop, 'src-tauri'))
    }
  })

  it('places every runtime under the explicit check staging root', () => {
    const staging = path.resolve('/fixture/artifacts/native-checks/resources/one-run')
    const root = resolveSidecarResourceRoot(desktop, staging)
    expect(root).toBe(staging)
    for (const runtime of ['browser-runtime', 'image-runtime', 'node-runtime', 'git-runtime', 'packs']) {
      expect(path.join(root, 'binaries', runtime).startsWith(staging + path.sep)).toBe(true)
    }
    expect(resolveSidecarResourceRoot(desktop, '../staged')).toBe(path.resolve(desktop, '../staged'))
  })
})
