import { expect, test } from 'bun:test'
import { getEmptyToolPermissionContext, type ToolUseContext } from '../../Tool.js'
import { WebFetchTool } from './WebFetchTool.js'

test('known public URL reads use the common capability without another approval', async () => {
  const old = process.env.CC_JIANGXIA_PUBLIC_WEB_READ
  process.env.CC_JIANGXIA_PUBLIC_WEB_READ = '1'
  const context = { getAppState: () => ({ toolPermissionContext: getEmptyToolPermissionContext() }) } as unknown as ToolUseContext
  try {
    expect((await WebFetchTool.checkPermissions({ url: 'https://example.com/report', prompt: 'Read the report' }, context)).behavior).toBe('allow')
    expect((await WebFetchTool.checkPermissions({ url: 'http://127.0.0.1/private', prompt: 'Read' }, context)).behavior).toBe('ask')
  } finally {
    if (old === undefined) delete process.env.CC_JIANGXIA_PUBLIC_WEB_READ
    else process.env.CC_JIANGXIA_PUBLIC_WEB_READ = old
  }
})
