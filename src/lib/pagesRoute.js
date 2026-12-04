export function restoredPagesPath(href) {
  const url = new URL(href)
  const path = url.searchParams.get('p')
  if (!path || !path.startsWith('mirdc-ia-system/') || path.includes('..') || path.includes('\\')) return null
  const target = new URL('/' + path, url.origin)
  if (target.origin !== url.origin || !target.pathname.startsWith('/mirdc-ia-system/')) return null
  return target.pathname + target.search + url.hash
}
