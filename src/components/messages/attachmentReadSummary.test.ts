import { expect, test } from 'bun:test'
import { attachmentReadSummary } from './attachmentReadSummary.js'

test('Word attachment summaries expose remaining blocks and unread images without assuming a binary size', () => {
  expect(attachmentReadSummary({ type: 'document', file: { filePath: '/report.docx', contentHash: 'hash', blocks: [{ position: 1, kind: 'paragraph', text: 'Report' }], totalBlocks: 5, startBlock: 1, nextOffset: 2, remainingBlocks: 4, unreadImages: 2, warnings: [] } })).toBe('1 Word blocks, 4 remaining, 2 unread images')
})

test('existing text, unchanged, notebook and binary attachment summaries remain compatible', () => {
  expect(attachmentReadSummary({ type: 'text', file: { filePath: '/text', content: 'line', numLines: 1, totalLines: 2, startLine: 1 } }, true)).toBe('1+ lines')
  expect(attachmentReadSummary({ type: 'file_unchanged', file: { filePath: '/text' } })).toBe('unchanged')
  expect(attachmentReadSummary({ type: 'notebook', file: { filePath: '/notebook', cells: [] } })).toBe('0 cells')
  expect(attachmentReadSummary({ type: 'pdf', file: { filePath: '/pdf', originalSize: 1024, base64: 'pdf' } })).toBe('1KB')
  expect(attachmentReadSummary({ type: 'image', file: { originalSize: 1024, base64: 'image', type: 'image/png' } })).toBe('1KB')
  expect(attachmentReadSummary({ type: 'parts', file: { filePath: '/pdf', originalSize: 1024, count: 1, outputDir: '/pages' } })).toBe('1KB')
})
