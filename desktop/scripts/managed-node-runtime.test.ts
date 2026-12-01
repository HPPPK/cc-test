import { describe, expect, it } from 'vitest'
import { getManagedNodeRuntime, managedNodeExtractionCommand } from './managed-node-runtime'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { zipSync, strToU8 } from 'fflate'

describe('portable Node runtime targets', () => {
  it('extracts into an empty cache even when the Windows Archive module is incompatible', () => {
    const root = mkdtempSync(path.join(tmpdir(), "node-runtime's 测试-"))
    try {
      const destination = path.join(root, 'empty cache')
      mkdirSync(destination)
      const windows = process.platform === 'win32'
      const archive = path.join(root, windows ? 'node.zip' : 'node.tar.gz')
      const env = { ...process.env }
      if (windows) {
        writeFileSync(archive, zipSync({ 'node-fixture/node.exe': strToU8('cold cache runtime') }))
        const modules = path.join(root, 'modules')
        const moduleDir = path.join(modules, 'Microsoft.PowerShell.Archive')
        mkdirSync(moduleDir, { recursive: true })
        writeFileSync(path.join(moduleDir, 'Microsoft.PowerShell.Archive.psd1'), "@{RootModule='Microsoft.PowerShell.Archive.psm1';ModuleVersion='99.0.0';FunctionsToExport=@('Expand-Archive')}")
        writeFileSync(path.join(moduleDir, 'Microsoft.PowerShell.Archive.psm1'), "function Expand-Archive { throw 'incompatible host Archive module was loaded' }; Export-ModuleMember -Function Expand-Archive")
        env.PSModulePath = modules + path.delimiter + (env.PSModulePath ?? '')
        const poisonedModule = path.join(moduleDir, 'Microsoft.PowerShell.Archive.psd1').replaceAll("'", "''")
        const legacy = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Import-Module '${poisonedModule}'; Expand-Archive`], { env, encoding: 'utf8' })
        expect(legacy.status).not.toBe(0)
        expect(legacy.stderr).toContain('incompatible host Archive module was loaded')
      } else {
        const source = path.join(root, 'source')
        mkdirSync(path.join(source, 'node-fixture'), { recursive: true })
        writeFileSync(path.join(source, 'node-fixture/node.exe'), 'cold cache runtime')
        expect(spawnSync('tar', ['-czf', archive, '-C', source, 'node-fixture']).status).toBe(0)
      }
      const command = managedNodeExtractionCommand(windows, archive, destination)
      const result = spawnSync(command[0]!, command.slice(1), { env, encoding: 'utf8' })
      expect(result.stderr).toBe('')
      expect(result.status).toBe(0)
      expect(readFileSync(path.join(destination, 'node-fixture/node.exe'), 'utf8')).toBe('cold cache runtime')
    } finally {
      if (path.dirname(path.resolve(root)) !== path.resolve(tmpdir())) throw new Error('Unsafe test cleanup path')
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('returns a failed extraction exit code for a corrupt archive instead of proceeding with a missing runtime', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'node-runtime-corrupt-'))
    try {
      const destination = path.join(root, 'cache')
      mkdirSync(destination)
      const archive = path.join(root, process.platform === 'win32' ? 'node.zip' : 'node.tar.gz')
      writeFileSync(archive, 'corrupt archive')
      const command = managedNodeExtractionCommand(process.platform === 'win32', archive, destination)
      const result = spawnSync(command[0]!, command.slice(1), { encoding: 'utf8' })
      expect(result.status).not.toBe(0)
      expect(existsSync(path.join(destination, 'node-fixture'))).toBe(false)
    } finally {
      if (path.dirname(path.resolve(root)) !== path.resolve(tmpdir())) throw new Error('Unsafe test cleanup path')
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('extracts Windows ZIPs without loading the host Archive module and stops on errors', () => {
    const command = managedNodeExtractionCommand(true, "C:/cache/owner's node.zip", "C:/cache/owner's runtime")
    expect(command.slice(0, 4)).toEqual(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command'])
    expect(command[4]).toContain("$ErrorActionPreference = 'Stop'")
    expect(command[4]).toContain('Add-Type -AssemblyName System.IO.Compression.FileSystem')
    expect(command[4]).toContain("[System.IO.Compression.ZipFile]::ExtractToDirectory('C:/cache/owner''s node.zip', 'C:/cache/owner''s runtime')")
    expect(command.join(' ')).not.toContain('Expand-Archive')
  })

  it('retains tar.gz extraction for non-Windows runtimes without shell interpolation', () => {
    expect(managedNodeExtractionCommand(false, '/cache/node archive.tar.gz', '/cache/runtime dir'))
      .toEqual(['tar', '-xzf', '/cache/node archive.tar.gz', '-C', '/cache/runtime dir'])
  })

  for (const [triple, platform, executable] of [
    ['aarch64-apple-darwin', 'darwin-arm64', 'bin/node'],
    ['x86_64-apple-darwin', 'darwin-x64', 'bin/node'],
    ['x86_64-pc-windows-msvc', 'win-x64', 'node.exe'],
  ]) {
    it(`pins a verified runtime for ${triple}`, () => {
      const runtime = getManagedNodeRuntime(triple!)!
      expect(runtime.platform).toBe(platform)
      expect(runtime.executable).toBe(executable)
      expect(runtime.sha256).toMatch(/^[a-f0-9]{64}$/)
      expect(runtime.url).toBe(`https://nodejs.org/dist/v22.23.1/${runtime.archive}`)
      expect(runtime.archive.endsWith(runtime.windows ? '.zip' : '.tar.gz')).toBe(true)
    })
  }
  it('does not silently select a runtime for an unsupported target', () => {
    expect(getManagedNodeRuntime('unknown')).toBeNull()
  })
})
