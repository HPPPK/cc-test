export type ChangeScope = 'local' | 'branch'
export type ChangeSelection = {
  files: string[]
  untrackedFiles: string[]
  scope: ChangeScope
  source: 'explicit-files' | 'working-tree' | 'tracking-branch' | 'base-ref'
  baseRef?: string
}

async function output(args: string[], cwd = process.cwd()) {
  const proc = Bun.spawn(['git', '-c', 'core.quotepath=false', ...args], { cwd, stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited,
  ])
  if (code !== 0) throw new Error(stderr.trim() || `git ${args.join(' ')} failed`)
  return stdout
}

async function outputOrEmpty(args: string[], cwd: string) {
  try { return await output(args, cwd) } catch { return '' }
}

const splitFiles = (value: string) => value.split('\0').filter(Boolean)
const unique = (files: string[]) => [...new Set(files.filter(Boolean))]

async function worktreeChanges(cwd: string) {
  const [staged, unstaged, untracked] = await Promise.all([
    output(['diff', '--name-only', '-z', '--cached', '--'], cwd),
    output(['diff', '--name-only', '-z', '--'], cwd),
    output(['ls-files', '--others', '--exclude-standard', '-z'], cwd),
  ])
  return { files: unique([...splitFiles(staged), ...splitFiles(unstaged), ...splitFiles(untracked)]), untrackedFiles: splitFiles(untracked) }
}

export async function localChangedFiles(rootDir = process.cwd()) {
  return (await worktreeChanges(rootDir)).files
}

/** Local edits and a full PR range are intentionally different scopes. */
export async function resolveChangedFiles(
  explicitFiles: string[] = [],
  options: { scope?: ChangeScope; baseRef?: string; rootDir?: string } = {},
): Promise<ChangeSelection> {
  const scope = options.scope ?? 'local'
  if (explicitFiles.length) return { files: unique(explicitFiles), untrackedFiles: [], scope, source: 'explicit-files' }
  const cwd = options.rootDir ?? process.cwd()
  await output(['rev-parse', '--show-toplevel'], cwd)
  const local = await worktreeChanges(cwd)
  const explicitBase = options.baseRef?.trim() || process.env.PR_BASE_REF?.trim()
  if (!explicitBase && scope === 'local' && local.files.length) {
    return { ...local, scope, source: 'working-tree', baseRef: 'HEAD' }
  }

  let baseRef = explicitBase
  let source: ChangeSelection['source'] = 'base-ref'
  if (!baseRef && scope === 'local') {
    const branch = (await output(['branch', '--show-current'], cwd)).trim()
    if (!branch) throw new Error('Clean detached HEAD requires an explicit PR_BASE_REF for local verification.')
    // Unlike rev-parse @{upstream}, for-each-ref preserves configured upstream
    // identity when its ref is missing. Validation below must then fail.
    baseRef = (await output(['for-each-ref', '--format=%(upstream)', `refs/heads/${branch}`], cwd)).trim() || undefined
    if (baseRef) source = 'tracking-branch'
    else {
      const remote = `refs/remotes/origin/${branch}`
      if ((await outputOrEmpty(['rev-parse', '--verify', remote], cwd)).trim()) {
        baseRef = remote
        source = 'tracking-branch'
      }
    }
  }
  if (!baseRef) {
    baseRef = (await outputOrEmpty(['rev-parse', '--verify', 'refs/remotes/origin/main'], cwd)).trim() ? 'refs/remotes/origin/main' : 'refs/heads/main'
  }
  if (baseRef.startsWith('-')) throw new Error(`Invalid comparison base: ${baseRef}`)
  try {
    await output(['rev-parse', '--verify', `${baseRef}^{commit}`], cwd)
    const committed = await output(['diff', '--name-only', '-z', `${baseRef}...HEAD`, '--'], cwd)
    return { files: unique([...splitFiles(committed), ...local.files]), untrackedFiles: local.untrackedFiles, scope, source, baseRef }
  } catch (error) {
    throw new Error(`Cannot compare against ${baseRef}. Verify the ref and fetch its history; no fallback was applied. ${error instanceof Error ? error.message : error}`)
  }
}

export async function changedFilesForLocalPrCheck(explicitFiles: string[] = [], options: { scope?: ChangeScope; baseRef?: string; rootDir?: string } = {}) {
  return (await resolveChangedFiles(explicitFiles, options)).files
}
