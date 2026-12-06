import path from 'node:path'

/** Normal app/release builds keep their existing layout; checks stage resources. */
export function resolveSidecarResourceRoot(desktopRoot: string, override?: string): string {
  return override?.trim()
    ? path.resolve(desktopRoot, override)
    : path.join(desktopRoot, 'src-tauri')
}
