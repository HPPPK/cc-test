import { readDocx, type DocumentBlock } from './docx.js'

export type DocumentImage = { base64: string; type: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'; originalSize: number }
export type DocumentRead = { type: 'document'; file: { filePath: string; contentHash: string; blocks: (DocumentBlock & { image?: DocumentImage })[]; totalBlocks: number; startBlock: number; nextOffset: number | null; remainingBlocks: number; unreadImages: number; warnings: string[] } }

export async function readWordDocument(filePath: string, options: {
  offset: number; limit: number; maxTokens: number; maxSizeBytes: number; imageInput: boolean; capabilityKnown: boolean
  readImage: (file: string, tokens: number) => Promise<{ file: DocumentImage }>
}): Promise<DocumentRead> {
  const parsed = await readDocx(filePath)
  const offset = Math.max(1, options.offset)
  const blocks: DocumentRead['file']['blocks'] = []
  const warnings = [...parsed.warnings]
  let tokens = options.maxTokens - 250
  let bytes = 0
  let unreadImages = 0
  const submitImages = options.imageInput || !options.capabilityKnown
  const candidates = parsed.blocks.slice(offset - 1, offset - 1 + options.limit)
  for (const block of candidates) {
    const cost = block.text.length + 40
    if (cost > tokens || bytes + Buffer.byteLength(block.text) > options.maxSizeBytes) {
      if (!blocks.length) throw new Error(`Word block ${block.position} exceeds this Read budget; increase the file reading token/byte budget`)
      break
    }
    tokens -= cost; bytes += Buffer.byteLength(block.text)
    const result: DocumentRead['file']['blocks'][number] = { ...block }
    if (block.kind === 'image') {
      if (block.imagePath && submitImages && tokens >= 512) {
        const budget = Math.min(2000, tokens)
        try { result.image = (await options.readImage(block.imagePath, budget)).file; tokens -= budget }
        catch (error) { result.unreadReason = `Image decoding failed: ${String(error)}` }
      } else if (block.imagePath) result.unreadReason = !submitImages
        ? 'Current model does not support image input; image contents were not read'
        : 'Image exceeds remaining vision budget; read this block again with its offset'
      if (!result.image) unreadImages++
    }
    blocks.push(result)
  }
  const next = Math.min(parsed.blocks.length, offset - 1 + blocks.length)
  const remainingBlocks = Math.max(0, parsed.blocks.length - next)
  unreadImages += parsed.blocks.slice(next).filter(block => block.kind === 'image').length
  if (!options.capabilityKnown && blocks.some(block => block.image)) warnings.push('Image input capability is unconfirmed. Image content blocks were submitted through the existing Read image transport; submission does not establish that the model understood the images.')
  if (!parsed.blocks.length) warnings.push('Document body is empty')
  return { type: 'document', file: { filePath, contentHash: parsed.contentHash, blocks, totalBlocks: parsed.blocks.length, startBlock: offset, nextOffset: remainingBlocks ? next + 1 : null, remainingBlocks, unreadImages, warnings } }
}

/** Ordered image blocks are the same transport used by standalone Read images. */
export function documentResultContent(data: DocumentRead) {
  const content: ({ type: 'text'; text: string } | { type: 'image'; source: { type: 'base64'; data: string; media_type: DocumentImage['type'] } })[] = []
  content.push({ type: 'text', text: `Word document: ${data.file.filePath}\nBlocks ${data.file.startBlock}-${data.file.startBlock + data.file.blocks.length - 1} of ${data.file.totalBlocks}. Remaining blocks: ${data.file.remainingBlocks}. Next offset: ${data.file.nextOffset ?? 'none'}. Unread images: ${data.file.unreadImages}.\n${data.file.warnings.join('\n')}` })
  for (const block of data.file.blocks) {
    content.push({ type: 'text', text: `[${block.position}: ${block.kind}] ${block.text}${block.imagePath ? `\nCached image: ${block.imagePath}` : ''}${block.unreadReason ? `\nNOT READ: ${block.unreadReason}` : ''}` })
    if (block.image) content.push({ type: 'image', source: { type: 'base64', data: block.image.base64, media_type: block.image.type } })
  }
  return content
}
