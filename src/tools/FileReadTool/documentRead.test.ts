import { afterEach, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { strToU8, zipSync } from 'fflate'
import { documentResultContent, readWordDocument } from './documentRead.js'

let dir: string
afterEach(async () => { if (dir) await rm(dir, { recursive: true, force: true }) })
async function report(imageCount = 5) {
  dir = await mkdtemp(join(tmpdir(), 'word-read-'))
  const file = join(dir, 'report.docx')
  await writeFile(file, zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="w" xmlns:a="a" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body><w:p><w:r><w:t>Screenshot report</w:t></w:r></w:p>${'<w:p><a:blip r:embed="r1"/></w:p>'.repeat(imageCount)}</w:body></w:document>`),
    'word/_rels/document.xml.rels': strToU8('<Relationships><Relationship Id="r1" Target="media/1.png"/></Relationships>'),
    'word/media/1.png': Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aPioAAAAASUVORK5CYII=', 'base64'),
  }))
  return file
}
const options = { offset: 1, limit: 2000, maxTokens: 25000, maxSizeBytes: 256000, imageInput: true, capabilityKnown: true, readImage: async (path: string) => ({ file: { base64: (await readFile(path)).toString('base64'), type: 'image/png' as const, originalSize: 68 } }) }

test('screenshot-heavy Word reports send actual ordered image blocks and preserve the original', async () => {
  const file = await report()
  const before = await readFile(file)
  const result = await readWordDocument(file, options)
  const blocks = documentResultContent(result)
  expect(blocks.filter(block => block.type === 'image')).toHaveLength(5)
  expect(result.file.unreadImages).toBe(0)
  expect(result.file.nextOffset).toBeNull()
  expect((await readFile(file)).equals(before)).toBe(true)
  expect(blocks[0]).toMatchObject({ type: 'text' })
})

test('known nonvisual model retains text and explicitly marks images unread', async () => {
  const result = await readWordDocument(await report(), { ...options, imageInput: false, capabilityKnown: true, readImage: async () => { throw new Error('Must not decode') } })
  expect(result.file.blocks[0]?.text).toBe('Screenshot report')
  expect(result.file.unreadImages).toBe(5)
  expect(result.file.blocks[1]?.unreadReason).toContain('does not support')
  expect(documentResultContent(result).filter(block => block.type === 'image')).toHaveLength(0)
})

test('unknown model submits image content through existing Read transport with an explicit uncertainty warning', async () => {
  const result = await readWordDocument(await report(), { ...options, imageInput: false, capabilityKnown: false })
  expect(result.file.blocks[0]?.text).toBe('Screenshot report')
  expect(documentResultContent(result).filter(block => block.type === 'image')).toHaveLength(5)
  expect(result.file.unreadImages).toBe(0)
  expect(result.file.warnings.join(' ')).toContain('Image input capability is unconfirmed')
  expect(result.file.warnings.join(' ')).toContain('does not establish that the model understood')
})

test('pagination reports remaining content and images and allows the next read', async () => {
  const file = await report()
  const first = await readWordDocument(file, { ...options, limit: 2 })
  expect(first.file.remainingBlocks).toBe(4)
  expect(first.file.unreadImages).toBe(4)
  expect(first.file.nextOffset).toBe(3)
  const rest = await readWordDocument(file, { ...options, offset: 3 })
  expect(rest.file.blocks).toHaveLength(4)
  expect(rest.file.remainingBlocks).toBe(0)
})

test('offset zero aliases the first block with identical pagination and image accounting', async () => {
  const file = await report()
  for (const limit of [2, 2000]) {
    const first = await readWordDocument(file, { ...options, offset: 1, limit })
    const zero = await readWordDocument(file, { ...options, offset: 0, limit })
    expect(zero).toEqual(first)
    expect(zero.file.startBlock).toBe(1)
  }
})

test('image decoder failure and exhausted image budget cannot claim visual understanding', async () => {
  const file = await report(1)
  const failure = await readWordDocument(file, { ...options, readImage: async () => { throw new Error('bad PNG') } })
  expect(failure.file.blocks[1]?.unreadReason).toContain('bad PNG')
  expect(failure.file.unreadImages).toBe(1)
  const budget = await readWordDocument(file, { ...options, maxTokens: 800 })
  expect(budget.file.blocks[1]?.unreadReason).toContain('budget')
  expect(budget.file.unreadImages).toBe(1)
})

test('content hash and cache change when the source changes, and cached media is regenerable', async () => {
  const file = await report(1)
  const first = await readWordDocument(file, options)
  const media = first.file.blocks[1]!.imagePath!
  await rm(media)
  expect((await readWordDocument(file, options)).file.blocks[1]?.image).toBeDefined()
  const bytes = await readFile(file)
  await writeFile(file, Buffer.concat([bytes, Buffer.from('source changed')]))
  const next = await readWordDocument(file, options)
  expect(next.file.contentHash).not.toBe(first.file.contentHash)
  expect(next.file.blocks[1]?.imagePath).not.toBe(media)
})

test('text and byte budgets stop before a whole block and make small-budget failures recoverable', async () => {
  const file = await report(1)
  const result = await readWordDocument(file, { ...options, maxTokens: 350 })
  expect(result.file.blocks).toHaveLength(1)
  expect(result.file.nextOffset).toBe(2)
  await expect(readWordDocument(file, { ...options, maxSizeBytes: 1 })).rejects.toThrow('increase')
  const outside = await readWordDocument(file, { ...options, offset: 100 })
  expect(outside.file.blocks).toHaveLength(0)
  expect(outside.file.nextOffset).toBeNull()
})
