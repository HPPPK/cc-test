import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { quoteShellCommand } from './shellQuoting.js'

const bash = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : '/bin/bash'

describe('eval command preservation', () => {
  test.each([
    ["printf '%s' '1 != 2'", '1 != 2'],
    ["printf '%s' '!false'", '!false'],
    ["printf '%s' '中文目录/带 空格/报告.docx'", '中文目录/带 空格/报告.docx'],
    ["printf '%s' 'quoted \"text\" and $literal'", 'quoted "text" and $literal'],
    ["printf '%s' \"it's correct!\"", "it's correct!"],
    ["cat <<'EOF'\n!false != true\nEOF", '!false != true\n'],
    ["printf '%s' 'line one\nline two!'", 'line one\nline two!'],
    ["printf '%s' 'first' && printf '%s' 'second!'", 'firstsecond!'],
  ])('preserves the command body: %s', (command, expected) => {
    const result = spawnSync(bash, ['--noprofile', '--norc', '-c', `eval ${quoteShellCommand(command)}`], { encoding: 'utf8' })
    expect(result.error).toBeUndefined()
    expect(result.status).toBe(0)
    expect(result.stdout).toBe(expected)
  })

  test('preserves a caller supplied stdin when redirection is disabled', () => {
    const result = spawnSync(bash, ['--noprofile', '--norc', '-c', `eval ${quoteShellCommand('cat', false)}`], { input: 'input!', encoding: 'utf8' })
    expect(result.stdout).toBe('input!')
  })
})
