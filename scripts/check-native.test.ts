import { describe, expect, it, spyOn } from 'bun:test'
import path from 'node:path'
import { existsSync } from 'node:fs'
import * as fsPromises from 'node:fs/promises'
import { needsWindowsAsciiBunProxy, resolveAsciiBunTempDir, runNativeCheck } from './check-native.ts'

describe('native check Bun launcher', () => {
  it('uses an ASCII-path Bun proxy only for Windows Bun executables under non-ASCII paths', () => {
    expect(needsWindowsAsciiBunProxy('win32', 'C:\\Users\\潘婧瑜\\.bun\\bin\\bun.exe')).toBe(true)
    expect(needsWindowsAsciiBunProxy('win32', 'C:\\tools\\bun\\bun.exe')).toBe(false)
    expect(needsWindowsAsciiBunProxy('linux', '/home/潘婧瑜/.bun/bin/bun')).toBe(false)
  })

  it('places the temporary Windows Bun proxy in a stable ASCII public path', () => {
    expect(resolveAsciiBunTempDir('C:\\Users\\Public', 123, 456)).toBe(
      'C:\\Users\\Public\\cc-jiangxia-bun\\123-456',
    )
  })
})

describe('native check build isolation', () => {
  async function commandEnvironments(platform: NodeJS.Platform, env: NodeJS.ProcessEnv) {
    const spawn = spyOn(Bun, 'spawn').mockReturnValue({ exited: Promise.resolve(0) } as ReturnType<typeof Bun.spawn>)
    try {
      expect(await runNativeCheck({ platform, bunExecutable: 'C:\\tools\\bun.exe', env })).toBe(0)
      return spawn.mock.calls.map(call => (call[1] as { env: NodeJS.ProcessEnv }).env)
    } finally { spawn.mockRestore() }
  }

  it('keeps Windows checks separate from executables held by a running desktop app', async () => {
    const env = { PATH: 'fixture-path' }
    const environments = await commandEnvironments('win32', env)
    expect(environments).toHaveLength(2)
    for (const actual of environments) {
      expect(actual.CARGO_TARGET_DIR).toBe(path.resolve(import.meta.dir, '../artifacts/native-checks/target'))
      expect(actual.CARGO_TARGET_DIR).not.toBe(path.resolve(import.meta.dir, '../desktop/src-tauri/target'))
    }
    expect(env).toEqual({ PATH: 'fixture-path' })
  })

  it('builds browser, image and sidecar resources outside the live desktop binaries directory', async () => {
    const liveNativeRoot = path.resolve(import.meta.dir, '../desktop/src-tauri')
    const env = { CC_JIANGXIA_SIDECAR_RESOURCE_ROOT: liveNativeRoot }
    const environments = await commandEnvironments('win32', env)
    for (const actual of environments) {
      expect(actual.CC_JIANGXIA_SIDECAR_RESOURCE_ROOT).toBeDefined()
      expect(actual.CC_JIANGXIA_SIDECAR_RESOURCE_ROOT).not.toBe(liveNativeRoot)
      expect(actual.CC_JIANGXIA_SIDECAR_RESOURCE_ROOT).toStartWith(path.resolve(import.meta.dir, '../artifacts/native-checks/resources') + path.sep)
    }
    expect(env.CC_JIANGXIA_SIDECAR_RESOURCE_ROOT).toBe(liveNativeRoot)
  })

  it('preserves explicitly configured Cargo targets', async () => {
    for (const actual of await commandEnvironments('win32', { CARGO_TARGET_DIR: 'custom-target' })) {
      expect(actual.CARGO_TARGET_DIR).toBe('custom-target')
    }
  })

  it('cleans isolated resources and stops before Cargo when sidecar compilation fails', async () => {
    let resourceRoot = ''
    const spawn = spyOn(Bun, 'spawn').mockImplementation((_command, options) => {
      resourceRoot = (options as { env: NodeJS.ProcessEnv }).env.CC_JIANGXIA_SIDECAR_RESOURCE_ROOT!
      expect(existsSync(resourceRoot)).toBe(true)
      return { exited: Promise.resolve(18) } as ReturnType<typeof Bun.spawn>
    })
    try {
      expect(await runNativeCheck({ platform: 'win32', bunExecutable: 'C:\\tools\\bun.exe', env: {} })).toBe(18)
      expect(spawn).toHaveBeenCalledTimes(1)
      expect(existsSync(resourceRoot)).toBe(false)
    } finally { spawn.mockRestore() }
  })

  it('keeps the normal Cargo default on other platforms', async () => {
    for (const actual of await commandEnvironments('linux', {})) expect(actual).not.toHaveProperty('CARGO_TARGET_DIR')
  })

  it('points Cargo at the same isolated resources on every supported host', async () => {
    for (const platform of ['win32', 'linux', 'darwin'] as const) {
      const environments = await commandEnvironments(platform, { TAURI_CONFIG: JSON.stringify({ app: { withGlobalTauri: true }, bundle: { active: true } }) })
      const actual = environments[1]
      const root = actual.CC_JIANGXIA_SIDECAR_RESOURCE_ROOT!
      const config = JSON.parse(actual.TAURI_CONFIG!)
      expect(config.app).toEqual({ withGlobalTauri: true })
      expect(config.bundle.active).toBe(true)
      expect(config.bundle.externalBin).toEqual([path.join(root, 'binaries/claude-sidecar')])
      expect(config.bundle.resources).toContain('../dist')
      for (const name of ['packs', 'browser-runtime', 'git-runtime', 'node-runtime', 'image-runtime', 'skills']) {
        expect(config.bundle.resources).toContain(path.join(root, 'binaries', name))
      }
    }
  })

  it('keeps staged resources until Cargo has actually exited', async () => {
    let finishCargo!: (value: number) => void
    let startedCargo!: () => void
    const started = new Promise<void>(resolve => { startedCargo = resolve })
    const exited = new Promise<number>(resolve => { finishCargo = resolve })
    let root = ''
    const remove = spyOn(fsPromises, 'rm')
    const spawn = spyOn(Bun, 'spawn').mockImplementation((command, options) => {
      root = (options as { env: NodeJS.ProcessEnv }).env.CC_JIANGXIA_SIDECAR_RESOURCE_ROOT!
      if ((command as string[])[0] === 'cargo') {
        startedCargo()
        return { exited } as ReturnType<typeof Bun.spawn>
      }
      return { exited: Promise.resolve(0) } as ReturnType<typeof Bun.spawn>
    })
    let result: Promise<number> | undefined
    try {
      result = runNativeCheck({ platform: 'linux', bunExecutable: 'bun', env: {} })
      await started
      expect(remove).not.toHaveBeenCalled()
      expect(existsSync(root)).toBe(true)
      finishCargo(0)
      expect(await result).toBe(0)
      expect(existsSync(root)).toBe(false)
    } finally {
      finishCargo(0)
      await result
      spawn.mockRestore()
      remove.mockRestore()
    }
  })

  it('preserves inherited configuration and resource destination mappings', async () => {
    const overrides = { productName: 'Fixture', bundle: {
      externalBin: ['binaries/claude-sidecar', 'custom/tool'],
      resources: { 'binaries/packs': 'runtime/packs', '../dist': 'web' },
      createUpdaterArtifacts: true,
    } }
    const env = { TAURI_CONFIG: JSON.stringify(overrides) }
    const [sidecar, cargo] = await commandEnvironments('linux', env)
    const root = cargo.CC_JIANGXIA_SIDECAR_RESOURCE_ROOT!
    const config = JSON.parse(cargo.TAURI_CONFIG!)
    expect(sidecar.TAURI_CONFIG).toBe(env.TAURI_CONFIG)
    expect(config.productName).toBe('Fixture')
    expect(config.bundle.externalBin).toEqual([path.join(root, 'binaries/claude-sidecar'), 'custom/tool'])
    expect(config.bundle.resources).toEqual({ [path.join(root, 'binaries/packs')]: 'runtime/packs', '../dist': 'web' })
    expect(config.bundle.createUpdaterArtifacts).toBe(true)
    expect(JSON.parse(env.TAURI_CONFIG)).toEqual(overrides)
  })
})
