import test from 'node:test'
import assert from 'node:assert/strict'
import { restoredPagesPath } from '../src/lib/pagesRoute.js'
test('restores GitHub Pages links and retains recovery hash', () => {
  assert.equal(restoredPagesPath('https://example.com/mirdc-ia-system/?p=mirdc-ia-system%2Freset-password#type=recovery'), '/mirdc-ia-system/reset-password#type=recovery')
  assert.equal(restoredPagesPath('https://example.com/mirdc-ia-system/?p=mirdc-ia-system%2Flogin'), '/mirdc-ia-system/login')
})
test('does not rewrite ordinary routes or accept paths outside the app', () => {
  for (const path of ['', '?p=https%3A%2F%2Fevil.test', '?p=mirdc-ia-system%2F..%2Foutside', '?p=%2F%2Fevil.test'])
    assert.equal(restoredPagesPath('https://example.com/mirdc-ia-system/' + path), null)
})
