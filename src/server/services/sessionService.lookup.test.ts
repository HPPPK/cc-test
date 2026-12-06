import { expect, spyOn, test } from 'bun:test'
import * as fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { SessionService } from './sessionService.js'

test('looks up session candidates with bounded parallel I/O and retains newest duplicate selection', async () => {
  const previous = process.env.CLAUDE_CONFIG_DIR
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'session-lookup-'))
  process.env.CLAUDE_CONFIG_DIR = root
  const projects = path.join(root, 'projects')
  const service = new SessionService()
  let active = 0; let peak = 0
  const realLstat = fs.lstat
  try {
    for (let i = 0; i < 20; i++) await fs.mkdir(path.join(projects, 'project-' + i), { recursive: true })
    for (const [dir, time] of [['project-2', 1000], ['project-17', 2000]] as const) {
      const file = path.join(projects, dir, 'session-1.jsonl')
      await fs.writeFile(file, '{}\n'); await fs.utimes(file, time, time)
    }
    const probe = spyOn(fs, 'lstat').mockImplementation((async (...args: any[]) => {
      active++; peak = Math.max(peak, active)
      try { await Bun.sleep(1); return await Reflect.apply(realLstat, fs, args) }
      finally { active-- }
    }) as typeof fs.lstat)
    try {
      const match = await service.findSessionFile('session-1')
      expect(match?.projectDir).toBe('project-17')
      expect(peak).toBeGreaterThan(1)
      expect(peak).toBeLessThanOrEqual(8)
      expect(await service.findSessionFile('../session-1')).toBeNull()
    } finally { probe.mockRestore() }
  } finally {
    if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = previous
    await fs.rm(root, { recursive: true, force: true })
  }
})
