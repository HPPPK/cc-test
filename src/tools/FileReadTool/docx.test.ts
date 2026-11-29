import { afterEach, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { readDocx } from './docx.js'

const dirs: string[] = []
async function fixture(body: string, relationships = '', extras: Record<string, Uint8Array> = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'read-docx-'))
  dirs.push(dir)
  const file = join(dir, 'report.docx')
  await writeFile(file, zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${body}</w:body></w:document>`),
    'word/_rels/document.xml.rels': strToU8(`<Relationships>${relationships}</Relationships>`), ...extras,
  }))
  return file
}
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))) })

test('extracts headings, table rows and images in source order, with repeatable content cache', async () => {
  const file = await fixture('<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Title</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p><w:r><w:t>Before</w:t><a:blip r:embed="r1"/><w:t>After</w:t></w:r></w:p>', '<Relationship Id="r1" Target="media/image.png"/>', { 'word/media/image.png': new Uint8Array([137, 80, 78, 71]) })
  const result = await readDocx(file)
  expect(result.blocks.map(block => [block.kind, block.text])).toEqual([['heading', 'Title'], ['table', 'A\tB'], ['paragraph', 'Before'], ['image', '[Image r1]'], ['paragraph', 'After']])
  expect(result.blocks[3]?.imagePath).toBe((await readDocx(file)).blocks[3]?.imagePath)
  expect(result.blocks.map(block => block.position)).toEqual([1, 2, 3, 4, 5])
})

test('external images and unsupported objects remain explicitly unread', async () => {
  const file = await fixture('<w:p><a:blip r:link="external"/><w:object/></w:p>', '<Relationship Id="external" Target="https://example.com/image.png" TargetMode="External"/>')
  const result = await readDocx(file)
  expect(result.blocks[0]?.unreadReason).toContain('External')
  expect(result.warnings.join(' ')).toContain('Unsupported')
})

test('preserves paragraph boundaries inside a table cell', async () => {
  const file = await fixture('<w:tbl><w:tr><w:tc><w:p><w:r><w:t>First paragraph</w:t></w:r></w:p><w:p><w:r><w:t>Second paragraph</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Other cell</w:t></w:r></w:p></w:tc></w:tr></w:tbl>')
  expect((await readDocx(file)).blocks.map(block => block.text)).toEqual(['First paragraph\nSecond paragraph\tOther cell'])
})

test('reads nested table rows once in order and retains nested column boundaries', async () => {
  const file = await fixture('<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Before</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Nested A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Nested B</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>Nested C</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p><w:r><w:t>After</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Other cell</w:t></w:r></w:p></w:tc></w:tr></w:tbl>')
  expect((await readDocx(file)).blocks.map(block => block.text)).toEqual(['Before\n\tNested A\tNested B\n\tNested C\nAfter\tOther cell'])
})

test('retains nested table image anchors between their surrounding paragraphs', async () => {
  const file = await fixture('<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Outer</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Before image</w:t><a:blip r:embed="r1"/><w:t>After image</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p><w:r><w:t>End</w:t></w:r></w:p></w:tc></w:tr></w:tbl>', '<Relationship Id="r1" Target="media/image.png"/>', { 'word/media/image.png': new Uint8Array([137, 80, 78, 71]) })
  const result = await readDocx(file)
  expect(result.blocks.map(block => block.kind)).toEqual(['table', 'table', 'image', 'table', 'table'])
  expect(result.blocks.map(block => block.text.trim())).toEqual(['Outer', 'Before image', '[Image r1]', 'After image', 'End'])
  expect(result.blocks.map(block => block.position)).toEqual([1, 2, 3, 4, 5])
  expect(result.blocks[2]?.imagePath).toBeDefined()
})

test('retains tables and rows wrapped in Word content controls', async () => {
  const file = await fixture('<w:sdt><w:sdtContent><w:tbl><w:sdt><w:sdtContent><w:tr><w:tc><w:p><w:r><w:t>Wrapped row</w:t></w:r></w:p></w:tc></w:tr></w:sdtContent></w:sdt></w:tbl></w:sdtContent></w:sdt>')
  expect((await readDocx(file)).blocks.map(block => [block.kind, block.text])).toEqual([['table', 'Wrapped row']])
})

test('anchors unsupported charts, SmartArt and non-image drawings at their document positions', async () => {
  const file = await fixture('<w:p><w:r><w:t>Before chart</w:t></w:r><w:drawing><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"/></w:drawing><w:r><w:t>After chart</w:t></w:r></w:p><w:p><w:drawing><dgm:relIds xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram"/><a:t>Readable diagram caption</a:t></w:drawing></w:p><w:p><w:drawing><a:graphic/></w:drawing></w:p>')
  const result = await readDocx(file)
  expect(result.blocks.map(block => block.text)).toEqual(['Before chart', '[Unsupported Word chart]', 'After chart', '[Unsupported Word SmartArt]', 'Readable diagram caption', '[Unsupported Word drawing]'])
  expect(result.blocks.filter(block => block.unreadReason)).toHaveLength(3)
  expect(result.warnings).toHaveLength(3)
  expect(result.blocks.map(block => block.position)).toEqual([1, 2, 3, 4, 5, 6])
})

test('retains image previews of unsupported drawings and table-local unsupported anchors', async () => {
  const file = await fixture('<w:p><w:drawing><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"/><a:blip r:embed="r1"/></w:drawing></w:p><w:tbl><w:tr><w:tc><w:p><w:drawing><a:graphic/></w:drawing></w:p></w:tc></w:tr></w:tbl><w:p><w:drawing><a:blip r:embed="r1"/></w:drawing></w:p>', '<Relationship Id="r1" Target="media/image.png"/>', { 'word/media/image.png': new Uint8Array([137, 80, 78, 71]) })
  const result = await readDocx(file)
  expect(result.blocks.filter(block => block.kind === 'image')).toHaveLength(2)
  expect(result.blocks.filter(block => block.imagePath)).toHaveLength(2)
  expect(result.blocks.find(block => block.kind === 'table')?.unreadReason).toContain('drawing')
  expect(result.warnings).toHaveLength(2)
})

test('bounds repeated unsupported-object warnings while preserving every chart anchor for pagination', async () => {
  const chart = '<w:p><w:drawing><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"/></w:drawing></w:p>'
  const file = await fixture(chart.repeat(1000) + '<w:p><w:object/></w:p>'.repeat(1000))
  const result = await readDocx(file)
  expect(result.warnings).toHaveLength(2)
  expect(result.warnings.join('\n').length).toBeLessThan(300)
  expect(result.blocks).toHaveLength(1000)
  expect(result.blocks.every(block => block.text === '[Unsupported Word chart]' && block.unreadReason)).toBe(true)
  expect(result.blocks[0]?.position).toBe(1)
  expect(result.blocks[999]?.position).toBe(1000)
})

test('rejects malformed XML, entity declarations and encrypted/nonzip containers', async () => {
  const file = await fixture('<w:p>')
  await expect(readDocx(file)).rejects.toThrow('XML')
  const dir = dirs[0]!
  const encrypted = join(dir, 'encrypted.docx')
  await writeFile(encrypted, new Uint8Array([208, 207, 17, 224]))
  await expect(readDocx(encrypted)).rejects.toThrow('encrypted')
  const entity = await fixture('<!DOCTYPE x [<!ENTITY x "test">]><w:p/>')
  await expect(readDocx(entity)).rejects.toThrow('XML')
})

test('bounds ZIP entries and handles unsupported/missing image relationships explicitly', async () => {
  const bomb = await fixture('<w:p/>', '', { 'word/media/large.png': new Uint8Array(21 * 1024 * 1024) })
  await expect(readDocx(bomb)).rejects.toThrow('safety limits')
  const file = await fixture('<w:p><a:blip r:embed="missing"/><a:blip r:embed="outside"/><a:blip r:embed="format"/><a:blip r:embed="absent"/></w:p>', '<Relationship Id="outside" Target="../../other.png"/><Relationship Id="format" Target="media/vector.emf"/><Relationship Id="absent" Target="media/absent.png"/>')
  expect((await readDocx(file)).blocks.map(block => block.unreadReason)).toEqual(['Missing image relationship', 'Image target is outside embedded media', 'Unsupported embedded image format', 'Missing embedded image data'])
})

test('large paragraphs stay pageable and non-body document sections are reported', async () => {
  const file = await fixture(`<w:p><w:r><w:t>${'x'.repeat(9000)}</w:t><w:tab/><w:t>end</w:t><w:br/></w:r></w:p><w:sectPr><w:headerReference/></w:sectPr>`)
  const result = await readDocx(file)
  expect(result.blocks.map(block => block.text.length)).toEqual([4000, 4000, 1005])
  expect(result.warnings.join(' ')).toContain('Headers')
})

test('rejects corrupt, encrypted ZIPs and missing document parts with Word-specific errors', async () => {
  const file = await fixture('<w:p/>')
  const bytes = await readFile(file)
  bytes[6] = bytes[6]! | 1
  await writeFile(file, bytes)
  await expect(readDocx(file)).rejects.toThrow('Encrypted Word ZIP')
  await writeFile(file, new Uint8Array([80, 75, 0, 0, 0, 0, 0]))
  await expect(readDocx(file)).rejects.toThrow('Word ZIP')
  await writeFile(file, zipSync({ 'other.xml': strToU8('<other/>') }))
  await expect(readDocx(file)).rejects.toThrow('XML is missing')
})
