import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import * as childProcess from 'node:child_process'
import { PassThrough } from 'node:stream'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { WorkflowPreviewService } from './workflowPreviewService.js'
import type { WorkflowSessionState } from './workflowTypes.js'

let tmpDir = ''
let previousConfigDir: string | undefined

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-jiangxia-workflow-preview-'))
  previousConfigDir = process.env.CLAUDE_CONFIG_DIR
  process.env.CLAUDE_CONFIG_DIR = tmpDir
})

afterEach(async () => {
  await new WorkflowPreviewService().stopPreview(baseWorkflowState(tmpDir))
  if (previousConfigDir === undefined) {
    delete process.env.CLAUDE_CONFIG_DIR
  } else {
    process.env.CLAUDE_CONFIG_DIR = previousConfigDir
  }
  await fs.rm(tmpDir, { recursive: true, force: true })
})

function baseWorkflowState(workspaceRoot: string): WorkflowSessionState {
  return {
    schemaVersion: 1,
    sessionId: 'preview-session',
    mode: 'workflow',
    template: {
      id: 'adaptive-development-subagents-v7',
      version: '7.0.0',
      source: 'user',
      snapshotId: 'snapshot',
      sourceState: 'current',
    },
    templateSnapshot: {
      schemaVersion: 1,
      id: 'adaptive-development-subagents-v7',
      source: 'user',
      version: '7.0.0',
      displayName: 'Adaptive Development v7',
      description: 'Preview test template',
      phases: [],
    },
    templateIdentity: {
      id: 'adaptive-development-subagents-v7',
      source: 'user',
      version: '7.0.0',
    },
    sourceTemplateStatus: 'current',
    status: 'running',
    workflowStatus: 'running',
    runStatus: 'active',
    activePhaseId: 'run-preview',
    workspaceRoot,
    activeWorkflowRunId: 'run-1',
    phases: [],
    phaseRuns: [],
    transitionHistory: [],
    artifactIndex: [],
    finalReportRef: null,
    stateVersion: 1,
    revision: 1,
    createdAt: '2026-07-02T00:00:00.000Z',
    updatedAt: '2026-07-02T00:00:00.000Z',
    workflowRuns: [{
      id: 'run-1',
      templateId: 'adaptive-development-subagents-v7',
      status: 'active',
      workspaceRoot,
      currentPhaseId: 'run-preview',
      artifacts: [],
      history: [],
      createdAt: '2026-07-02T00:00:00.000Z',
      updatedAt: '2026-07-02T00:00:00.000Z',
    }],
  } as WorkflowSessionState
}

describe('WorkflowPreviewService', () => {
  test.each(['stdout', 'stderr'] as const)('only probes URLs emitted on %s, not URLs embedded in the startup command', async (stream) => {
    const child = new childProcess.ChildProcess()
    Object.defineProperties(child, {
      stdin: { value: new PassThrough() }, stdout: { value: new PassThrough() }, stderr: { value: new PassThrough() },
    })
    const spawn = spyOn(childProcess, 'spawn').mockReturnValue(child)
    const fetchPage = spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('ready'))
    const emittedUrl = 'http://127.0.0.1:54322/'
    const timer = setTimeout(() => child[stream].emit('data', `${emittedUrl}\n`), 20)
    try {
      const started = await new WorkflowPreviewService({ readinessTimeoutMs: 1000 }).startPreview(baseWorkflowState(tmpDir), {
        command: 'fixture-preview --source http://127.0.0.1:54321/',
      })
      expect(started.preview).toMatchObject({ status: 'running', detectedUrl: emittedUrl, detectedPort: 54322 })
      expect(fetchPage.mock.calls.map(([url]) => url)).toEqual([emittedUrl])
    } finally {
      clearTimeout(timer)
      child.emit('exit', 0, null)
      spawn.mockRestore()
      fetchPage.mockRestore()
    }
  })

  test('keeps a command-only URL unverified even if another local server would answer it', async () => {
    const child = new childProcess.ChildProcess()
    Object.defineProperties(child, {
      stdin: { value: new PassThrough() }, stdout: { value: new PassThrough() }, stderr: { value: new PassThrough() },
    })
    const spawn = spyOn(childProcess, 'spawn').mockReturnValue(child)
    const fetchPage = spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('unrelated local page'))
    try {
      const started = await new WorkflowPreviewService({ readinessTimeoutMs: 0 }).startPreview(baseWorkflowState(tmpDir), {
        command: 'fixture-preview --source http://127.0.0.1/',
      })
      expect(started.preview.status).toBe('starting')
      expect(started.preview.detectedUrl).toBeUndefined()
      expect(fetchPage).not.toHaveBeenCalled()
    } finally {
      child.emit('exit', 0, null)
      spawn.mockRestore()
      fetchPage.mockRestore()
    }
  })

  test('starts a zero-dependency HTML project through the same managed preview controls', async () => {
    await fs.writeFile(path.join(tmpDir, 'index.html'), '<h1>Native managed preview</h1>')
    const service = new WorkflowPreviewService()
    const started = await service.startPreview(baseWorkflowState(tmpDir))
    try {
      expect(started.preview).toMatchObject({ status: 'running', processOwner: 'workflow', dbStatus: 'not-required' })
      expect(started.preview.pid).toBeUndefined()
      expect(await (await fetch(started.preview.detectedUrl!)).text()).toContain('Native managed preview')
    } finally { await service.stopPreview(started.state) }
    await expect(fetch(started.preview.detectedUrl!)).rejects.toThrow()
  })
  test('starts the preview with a hidden console while retaining its scoped process configuration', async () => {
    const workspaceRoot = await fs.mkdtemp(path.join(tmpDir, 'hidden-preview-'))
    const child = new childProcess.ChildProcess()
    Object.defineProperties(child, {
      stdin: { value: new PassThrough() }, stdout: { value: new PassThrough() }, stderr: { value: new PassThrough() },
    })
    const spawn = spyOn(childProcess, 'spawn').mockReturnValue(child)
    try {
      const service = new WorkflowPreviewService({ readinessTimeoutMs: 0 })
      const started = await service.startPreview(baseWorkflowState(workspaceRoot), { command: 'fixture-preview' })
      const options = spawn.mock.calls[0]?.[1] as childProcess.SpawnOptions
      expect({ command: spawn.mock.calls[0]?.[0], cwd: options?.cwd, shell: options?.shell,
        detached: options?.detached, windowsHide: options?.windowsHide, forceColor: options?.env?.FORCE_COLOR }).toEqual({
        command: 'fixture-preview', cwd: workspaceRoot, shell: true, detached: process.platform !== 'win32', windowsHide: true, forceColor: '0',
      })
      expect(started.preview).toMatchObject({ status: 'starting', command: 'fixture-preview', processOwner: 'workflow' })
    } finally {
      child.emit('exit', 0, null)
      spawn.mockRestore()
    }
  })

  test('starts and stops a workflow-owned local preview while preserving a run-preview artifact', async () => {
    const workspaceRoot = await fs.mkdtemp(path.join(tmpDir, 'workspace-'))
    const service = new WorkflowPreviewService()
    const command = `${process.execPath} -e "require('http').createServer((q,r)=>r.end('preview-ready')).listen(0,'127.0.0.1',function(){console.log('http://127.0.0.1:'+this.address().port+'/')})"`

    const started = await service.startPreview(baseWorkflowState(workspaceRoot), {
      command,
    })

    expect(started.preview.status).toBe('running')
    expect(started.preview.processOwner).toBe('workflow')
    expect(started.preview.pid).toBeGreaterThan(0)
    expect(started.preview.logPath).toContain(path.join(workspaceRoot, '.workflow', 'logs'))
    expect(started.state.preview).toMatchObject({
      status: 'running',
      command,
    })
    expect(started.preview.detectedUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/)
    expect(await (await fetch(started.preview.detectedUrl!)).text()).toBe('preview-ready')
    expect(started.state.workflowRuns?.[0]?.artifacts).toContainEqual(
      expect.objectContaining({
        id: 'run-preview',
        filename: 'run-preview.md',
      }),
    )
    await expect(fs.readFile(started.preview.logPath!, 'utf-8'))
      .resolves.toContain('Workflow preview started')

    const stopped = await service.stopPreview(started.state, { reason: 'test cleanup' })

    expect(stopped.preview.status).toBe('stopped')
    expect(stopped.state.preview?.status).toBe('stopped')
    expect(stopped.state.workflowRuns?.[0]?.artifacts.at(-1)).toMatchObject({
      id: 'run-preview',
      filename: 'run-preview.md',
    })
  })

  test('never reports an exited startup command or a non-local URL as a ready page', async () => {
    const service = new WorkflowPreviewService({ readinessTimeoutMs: 1000 })
    const stopped = await service.startPreview(baseWorkflowState(tmpDir), { command: `${process.execPath} -e "process.exit(3)"` })
    expect(stopped.preview.status).toBe('failed')
    expect(stopped.preview.error).toContain('exited')
    await expect(service.startPreview(baseWorkflowState(tmpDir), { command: 'unused', detectedUrl: 'https://example.com/' })).rejects.toThrow('loopback')
  })

  test('does not kill untracked external PIDs from persisted preview state', async () => {
    const workspaceRoot = await fs.mkdtemp(path.join(tmpDir, 'workspace-'))
    const service = new WorkflowPreviewService()
    const state = {
      ...baseWorkflowState(workspaceRoot),
      preview: {
        status: 'running',
        pid: 1,
        processOwner: 'workflow',
        updatedAt: '2026-07-02T00:00:00.000Z',
      },
    } as WorkflowSessionState

    const stopped = await service.stopPreview(state)

    expect(stopped.preview.status).toBe('failed')
    expect(stopped.preview.error).toContain('not tracked')
  })
})
