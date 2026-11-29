/** Self-contained so Playwright can serialize this callback into the page. */
export function visiblePageLinks(anchors: Element[], maxLinks: number): { text: string; url: string }[] {
  return anchors.filter(anchor => {
    if (!anchor.getClientRects().length || !(anchor as HTMLElement).innerText?.trim()) return false
    for (let node: Element | null = anchor; node; node = node.parentElement) {
      const style = getComputedStyle(node)
      if ((node as HTMLElement).hidden || style.display === 'none' || style.visibility === 'hidden'
        || style.visibility === 'collapse' || style.opacity === '0' || style.contentVisibility === 'hidden') return false
    }
    return true
  }).slice(0, maxLinks).map(anchor => ({
    text: (anchor as HTMLElement).innerText.replace(/\s+/g, ' ').trim(),
    url: (anchor as HTMLAnchorElement).href,
  }))
}
