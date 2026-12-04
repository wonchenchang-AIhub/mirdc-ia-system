import test from 'node:test'
import assert from 'node:assert/strict'
import { filterCases, summarizeCases, casesCsv, loadAllCases } from '../src/lib/reporting.js'
const rows = [
  { id: '1', evaluation_date: '2026-01-01', evaluation_unit: '行政處', status: 'approved', evaluated_task: '採購' },
  { id: '2', evaluation_date: '2025-12-31', evaluation_unit: '行政處', status: 'archived' },
  { id: '3', evaluation_date: null, evaluation_unit: '研發處', status: 'returned' },
  { id: '4', evaluation_date: '2026-02-01', evaluation_unit: '行政處', status: 'pending_manager' },
]
test('combined filters use evaluation year and preserve undated rows in all years', () => {
  assert.deepEqual(filterCases(rows, { year: '2026', unit: '行政處', search: '採購', status: 'approved' }).map(r => r.id), ['1'])
  assert.equal(filterCases(rows).length, 4)
  assert.equal(filterCases(rows, { year: '2026' }).length, 2)
})
test('archived is independent of approval, empty denominators remain zero', () => {
  const summary = summarizeCases(rows)
  assert.equal(summary.approved, 1)
  assert.equal(summary.waiting, 1)
  assert.equal(summary.revision, 1)
  assert.equal(Object.values(summary.counts).reduce((a, b) => a + b, 0), summary.total)
  assert.equal(summarizeCases([]).total, 0)
})
test('CSV preserves Chinese, quoting and newlines while neutralizing formulas', () => {
  const csv = casesCsv([{ id: '1', submitter_name: ' =HYPERLINK("bad")', evaluated_task: '採購,"測試"\n第二行' }])
  assert.ok(csv.startsWith('\uFEFF'))
  assert.ok(csv.includes('"\' =HYPERLINK(""bad"")"'))
  assert.ok(csv.includes('"採購,""測試""\n第二行"'))
  assert.equal(casesCsv(filterCases(rows, { year: '2026' })).split('\r\n').length, 3)
})
test('fetches beyond the first server page and rejects partial results on error', async () => {
  let calls = 0
  const client = { from: () => ({ select: () => ({ order: () => ({ range: async (start, end) => {
    calls++
    assert.equal(end - start, 499)
    return { data: start === 0 ? Array.from({ length: 500 }, (_, id) => ({ id })) : [{ id: 500 }], error: null }
  } }) }) }) }
  assert.equal((await loadAllCases(client)).length, 501)
  assert.equal(calls, 2)
  const broken = { from: () => ({ select: () => ({ order: () => ({ range: async () => ({ error: new Error('denied') }) }) }) }) }
  await assert.rejects(loadAllCases(broken), /denied/)
})
