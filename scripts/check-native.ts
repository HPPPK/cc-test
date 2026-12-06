import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import path from 'node:path'

export function needsWindowsAsciiBunProxy(platform: NodeJS.Platform, bunExecutable: string): boolean {
  return platform === 'win32' && /[^\x00-\x7f]/.test(bunExecutable)
}

export function resolveAsciiBunTempDir(publicRoot: string, pid: number, timestamp: number): string {
  return path.join(publicRoot, 'cc-jiangxia-bun', `${pid}-${timestamp}`)
}

async function runCommand(command: string[], cwd: string, env: Record<string, string | undefined>): Promise<number> {
  const process = Bun.spawn(command, {
    cwd,
    env,
    stdout: 'inherit',
    stderr: 'inherit',
  })
  return process.exited
}

export async function runNativeCheck({
  platform = process.platform,
  bunExecutable = process.execPath,
  env = process.env,
  now = Date.now,
}: {
  platform?: NodeJS.Platform
  bunExecutable?: string
  env?: NodeJS.ProcessEnv
  now?: () => number
} = {}): Promise<number> {
  const desktopRoot = path.resolve(import.meta.dir, '..', 'desktop')
  const nativeRoot = path.join(desktopRoot, 'src-tauri')
  const inheritedPath = env.PATH ?? env.Path ?? ''
  let temporaryBunDir: string | null = null
  const resourceParent = path.resolve(desktopRoot, '../artifacts/native-checks/resources')
  await mkdir(resourceParent, { recursive: true })
  const resourceRoot = await mkdtemp(path.join(resourceParent, `${process.pid}-`))
  let launcher = bunExecutable

  try {
    if (needsWindowsAsciiBunProxy(platform, bunExecutable)) {
      const publicRoot = env.PUBLIC ?? 'C:\Users\Public'
      temporaryBunDir = resolveAsciiBunTempDir(publicRoot, process.pid, now())
      launcher = path.join(temporaryBunDir, 'bun.exe')
      await mkdir(temporaryBunDir, { recursive: true })
      await copyFile(bunExecutable, launcher)
    }

    const commandEnv: Record<string, string | undefined> = {
      ...env,
      PATH: `${path.dirname(launcher)}${path.delimiter}${inheritedPath}`,
      // Cargo isolation alone does not protect browser/image/Git resources.
      // Verification must never rebuild the directory used by a live app.
      CC_JIANGXIA_SIDECAR_RESOURCE_ROOT: resourceRoot,
      // A running Windows app locks its sidecar in src-tauri/target. Keep
      // verification output separate so checks never replace that executable.
      ...(platform === 'win32' && !env.CARGO_TARGET_DIR
        ? { CARGO_TARGET_DIR: path.resolve(desktopRoot, '../artifacts/native-checks/target') }
        : {}),
    }
    const sidecarExit = await runCommand([launcher, 'run', 'build:sidecars'], desktopRoot, commandEnv)
    if (sidecarExit !== 0) return sidecarExit
    const config = JSON.parse(await readFile(path.join(nativeRoot, 'tauri.conf.json'), 'utf8'))
    const overrides = env.TAURI_CONFIG ? JSON.parse(env.TAURI_CONFIG) : {}
    const bundle = { ...config.bundle, ...overrides.bundle }
    const relocate = (file: string) => /^(?:\.[\\/])?binaries(?:[\\/]|$)/.test(file)
      ? path.join(resourceRoot, ...file.replace(/^\.[\\/]/, '').split(/[\\/]/))
      : file
    // Tauri must validate what this check just built, including on a clean host.
    // Preserve other inherited settings and resource destination mappings.
    const resources = Array.isArray(bundle.resources)
      ? bundle.resources.map(relocate)
      : bundle.resources == null ? bundle.resources
        : Object.fromEntries(Object.entries(bundle.resources).map(([source, destination]) => [relocate(source), destination]))
    const cargoEnv = {
      ...commandEnv,
      TAURI_CONFIG: JSON.stringify({
        ...overrides,
        bundle: { ...overrides.bundle, externalBin: bundle.externalBin?.map(relocate), resources },
      }),
    }
    // Await inside try so finally cannot delete resources while Cargo reads them.
    return await runCommand(['cargo', 'check'], nativeRoot, cargoEnv)
  } finally {
    if (path.dirname(path.resolve(resourceRoot)) !== resourceParent) throw new Error('Invalid native check resource cleanup path')
    await rm(resourceRoot, { recursive: true, force: true })
    if (temporaryBunDir) await rm(temporaryBunDir, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  const exitCode = await runNativeCheck()
  if (exitCode !== 0) process.exit(exitCode)
}
