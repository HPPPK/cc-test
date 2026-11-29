import type { Output } from '../../tools/FileReadTool/FileReadTool.js'
import { formatFileSize } from '../../utils/format.js'

export function attachmentReadSummary(content: Output, truncated = false): string {
  switch (content.type) {
    case 'document':
      return `${content.file.blocks.length} Word blocks, ${content.file.remainingBlocks} remaining, ${content.file.unreadImages} unread images`
    case 'notebook': return `${content.file.cells.length} cells`
    case 'file_unchanged': return 'unchanged'
    case 'text': return `${content.file.numLines}${truncated ? '+' : ''} lines`
    default: return formatFileSize(content.file.originalSize)
  }
}
