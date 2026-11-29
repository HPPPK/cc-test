import { expect, test } from 'bun:test'
import { visiblePageLinks } from './visibleLinks.js'

test('candidate links exclude invisible content before applying the link budget', () => {
  const previous = globalThis.getComputedStyle
  globalThis.getComputedStyle = ((node: { style: unknown }) => node.style) as never
  const anchor = (visible: boolean, text: string, style = {}) => ({ getClientRects: () => visible ? [{}] : [], innerText: text, textContent: 'hidden SEO text', href: 'https://example.com/' + text, style: { display: 'block', visibility: 'visible', opacity: '1', ...style } }) as unknown as Element
  try {
    const transparentParent = anchor(true, 'parent', { opacity: '0' })
    const hiddenChild = Object.assign(anchor(true, 'Hidden ancestor'), { parentElement: transparentParent })
    expect(visiblePageLinks([hiddenChild], 10)).toEqual([])
    for (const style of [{ display: 'none' }, { visibility: 'hidden' }, { visibility: 'collapse' }, { contentVisibility: 'hidden' }]) {
      const hiddenAncestor = anchor(true, 'parent', style)
      expect(visiblePageLinks([Object.assign(anchor(true, 'Child'), { parentElement: hiddenAncestor })], 10)).toEqual([])
    }
    expect(visiblePageLinks([Object.assign(anchor(true, 'Child'), { hidden: true })], 10)).toEqual([])
    expect(visiblePageLinks([anchor(true, '   ')], 10)).toEqual([])
    expect(visiblePageLinks([anchor(false, 'hidden'), anchor(true, 'transparent', { opacity: '0' }), anchor(true, 'Visible source'), anchor(true, 'Later')], 1)).toEqual([{ text: 'Visible source', url: 'https://example.com/Visible source' }])
  } finally { globalThis.getComputedStyle = previous }
})
