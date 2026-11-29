import { DOMParser, type Node, type Element } from '@xmldom/xmldom'
import { unzipSync } from 'fflate'
import { createHash } from 'node:crypto'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const MAX_ARCHIVE = 50 * 1024 * 1024
const MAX_EXPANDED = 100 * 1024 * 1024
const MAX_XML = 8 * 1024 * 1024
const MAX_MEDIA = 20 * 1024 * 1024
export type DocumentBlock = { position: number; kind: 'paragraph' | 'heading' | 'table' | 'image'; text: string; imagePath?: string; unreadReason?: string }
export type ParsedDocx = { blocks: DocumentBlock[]; warnings: string[]; contentHash: string }

function xml(bytes: Uint8Array | undefined, required = false) {
  if (!bytes) { if (required) throw new Error('Word document XML is missing'); return null }
  if (bytes.length > MAX_XML) throw new Error('Word XML exceeds the 8 MB safety limit')
  const source = new TextDecoder().decode(bytes)
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw new Error('Word XML entity declarations are unsupported')
  try {
    return new DOMParser({ onError: (level, message) => { if (level !== 'warning') throw new Error(message) } }).parseFromString(source, 'application/xml')
  } catch (error) { throw new Error(`Malformed Word XML: ${String(error)}`) }
}

/** Read only the original container. Extracted media is regenerable and content addressed. */
export async function readDocx(filePath: string): Promise<ParsedDocx> {
  if ((await stat(filePath)).size > MAX_ARCHIVE) throw new Error('Word document exceeds the 50 MB archive safety limit')
  const original = await readFile(filePath)
  if (original[0] !== 0x50 || original[1] !== 0x4b) throw new Error('Unsupported or encrypted Word document; expected an unencrypted .docx ZIP container')
  if (original[6]! & 1) throw new Error('Encrypted Word ZIP documents are unsupported')
  const contentHash = createHash('sha256').update(original).digest('hex')
  let expanded = 0
  let entries = 0
  let files: Record<string, Uint8Array>
  try { files = unzipSync(original, { filter(entry) {
    entries++
    expanded += entry.originalSize
    if (entries > 10000 || expanded > MAX_EXPANDED || entry.originalSize > MAX_MEDIA) throw new Error('Word ZIP exceeds extraction safety limits')
    return entry.name === 'word/document.xml' || entry.name === 'word/_rels/document.xml.rels' || entry.name.startsWith('word/media/')
  } }) } catch (error) { throw new Error(`Invalid or unsupported Word ZIP: ${String(error)}`) }
  const document = xml(files['word/document.xml'], true)!
  const relationships = xml(files['word/_rels/document.xml.rels'])
  const rels = new Map<string, { target: string; external: boolean }>()
  for (const rel of Array.from(relationships?.getElementsByTagName('Relationship') ?? [])) rels.set(rel.getAttribute('Id') ?? '', { target: rel.getAttribute('Target') ?? '', external: rel.getAttribute('TargetMode') === 'External' })
  const blocks: DocumentBlock[] = []
  const warnings: string[] = []
  const add = (kind: DocumentBlock['kind'], text: string, extra: Partial<DocumentBlock> = {}) => {
    // A single enormous paragraph must remain pageable through the unchanged offset input.
    const chunks = kind === 'image' ? [text] : text.match(/[\s\S]{1,4000}/g) ?? ['']
    for (const chunk of chunks) blocks.push({ position: blocks.length + 1, kind, text: chunk, ...extra })
  }
  const cache = path.join(tmpdir(), 'cc-jiangxia-docx', contentHash)
  const body = document.getElementsByTagNameNS('*', 'body')[0]
  if (!body) throw new Error('Word document XML has no body')
  async function walk(node: Node, kind: DocumentBlock['kind'] = 'paragraph', tableDepth = 0) {
    let text = ''
    const flush = () => { if (text.trim()) add(kind, text); text = '' }
    async function visit(current: Node) {
      const element = current as Element
      const local = element.localName
      if (local === 'p') {
        flush()
        for (const child of Array.from(current.childNodes)) await visit(child)
        flush()
        return
      }
      if (local === 'tbl') {
        flush()
        await readTable(current, kind === 'table' ? tableDepth + 1 : 0)
        return
      }
      if (local === 'drawing' || local === 'pict') {
        const hasImage = element.getElementsByTagNameNS('*', 'blip').length > 0
          || element.getElementsByTagNameNS('*', 'imagedata').length > 0
        const unsupported = element.getElementsByTagNameNS('*', 'chart').length > 0 ? 'chart'
          : element.getElementsByTagNameNS('*', 'relIds').length > 0 ? 'SmartArt'
          : !hasImage ? 'drawing' : null
        if (unsupported) {
          flush()
          const unreadReason = `Embedded Word ${unsupported} contents were not read; any inline text or image preview is reported separately`
          warnings.push(unreadReason)
          add(kind, `[Unsupported Word ${unsupported}]`, { unreadReason })
        }
        // A chart/diagram may still contain a readable image preview or shape
        // caption. Keep visiting those parts after recording its limitations.
      }
      if (local === 't') { text += current.textContent ?? ''; return }
      if (local === 'tab') { text += '\t'; return }
      if (local === 'br' || local === 'cr') { text += '\n'; return }
      if (local === 'object' || local === 'altChunk') { warnings.push('Unsupported embedded Word object was not read'); return }
      if (local === 'blip' || local === 'imagedata') {
        flush()
        const id = element.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed') || element.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'link') || element.getAttribute('r:id') || ''
        const rel = rels.get(id)
        const target = rel ? path.posix.normalize(rel.target.startsWith('/') ? rel.target.slice(1) : path.posix.join('word', rel.target.replace(/\\/g, '/'))) : ''
        let unreadReason = !rel ? 'Missing image relationship' : rel.external ? 'External linked image was not fetched' : !target.startsWith('word/media/') ? 'Image target is outside embedded media' : !/\.(png|jpe?g|gif|webp)$/i.test(target) ? 'Unsupported embedded image format' : !files[target] ? 'Missing embedded image data' : undefined
        let imagePath: string | undefined
        if (!unreadReason) {
          const bytes = files[target]!
          const name = createHash('sha256').update(bytes).digest('hex') + path.extname(target).toLowerCase()
          await mkdir(cache, { recursive: true })
          imagePath = path.join(cache, name)
          await writeFile(imagePath, bytes)
        }
        add('image', `[Image ${id}]`, { imagePath, unreadReason }); return
      }
      for (const child of Array.from(current.childNodes)) await visit(child)
    }
    await visit(node); flush()
  }
  async function readTable(table: Node, depth: number) {
    // Content controls may wrap rows/cells. Traverse those wrappers, but stop
    // at table boundaries: nested tables are read at their own cell anchor.
    function ownedChildren(parent: Node, name: 'tr' | 'tc'): Node[] {
      return Array.from(parent.childNodes).flatMap(child => {
        const local = (child as Element).localName
        if (local === name) return [child]
        if (local === 'tbl' || local === 'tr' || local === 'tc') return []
        return ownedChildren(child, name)
      })
    }
    for (const row of ownedChildren(table, 'tr')) {
      const cells = ownedChildren(row, 'tc')
      // Preserve cell boundaries and paragraph breaks around nested/image anchors.
      const start = blocks.length
      for (const cell of cells) {
        const cellStart = blocks.length
        await walk(cell, 'table', depth)
        for (let index = cellStart; index < blocks.length - 1; index++) blocks[index]!.text += '\n'
        if (blocks.length > cellStart) blocks[blocks.length - 1]!.text += '\t'
        else add('table', '\t')
      }
      const rowBlocks = blocks.splice(start)
      if (rowBlocks.every(block => block.kind === 'table' && !block.unreadReason)) {
        add('table', '\t'.repeat(depth) + rowBlocks.map(block => block.text).join('').replace(/\t$/, ''))
      } else {
        for (const [index, block] of rowBlocks.entries()) blocks.push({
          ...block,
          text: index === 0 && block.kind === 'table' ? '\t'.repeat(depth) + block.text : block.text,
          position: blocks.length + 1,
        })
      }
    }
  }
  for (const node of Array.from(body.childNodes)) {
    const element = node as Element
    if (element.localName === 'tbl') {
      await readTable(node, 0)
    } else {
      const heading = element.getElementsByTagNameNS?.('*', 'pStyle')[0]?.getAttribute('w:val')
      await walk(node, /^heading[1-9]$/i.test(heading ?? '') ? 'heading' : 'paragraph')
    }
  }
  if (files['word/document.xml'] && /<(?:\w+:)?(?:headerReference|footerReference|footnoteReference|endnoteReference)\b/.test(new TextDecoder().decode(files['word/document.xml']))) warnings.push('Headers, footers, footnotes and endnotes are not included in this read')
  return { blocks, warnings: [...new Set(warnings)], contentHash }
}
