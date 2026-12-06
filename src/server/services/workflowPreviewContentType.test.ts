import { expect, test } from 'bun:test'
import { workflowPreviewContentType } from './workflowPreviewContentType.js'

test.each([
  ['index.html', 'text/html'], ['index.htm', 'text/html'],
  ['app.js', 'text/javascript'], ['nested/APP.MJS', 'text/javascript'],
  ['app.css', 'text/css'], ['data.json', 'application/json'],
  ['logo.svg', 'image/svg+xml'], ['image.png', 'image/png'],
  ['image.jpg', 'image/jpeg'], ['image.jpeg', 'image/jpeg'],
  ['image.webp', 'image/webp'], ['favicon.ico', 'image/x-icon'],
  ['font.woff', 'font/woff'], ['font.woff2', 'font/woff2'],
  ['unknown.bin', 'application/octet-stream'], ['LICENSE', 'application/octet-stream'],
])('serves %s with a browser-compatible content type', (filename, type) => {
  expect(workflowPreviewContentType(filename)).toContain(type)
})
