import test from 'node:test'
import assert from 'node:assert/strict'
import { minimumSamples, riskTotal, selectedRiskIndexes, validateAssessment } from '../src/lib/assessmentRules.js'
const risk = (id, extra = {}) => ({ id, control_point: '規章適法性之檢視', score_a_external: 1, score_a_internal: 1, score_b: 1, score_c: 1, score_d: 1, score_e: 1, score_f: 1, ...extra })
test('sampling boundaries distinguish missing, zero and invalid populations', () => {
  assert.deepEqual([0,1,50,51,100,101,200,201].map(minimumSamples),[0,1,1,5,5,10,10,15])
  for (const value of ['', null, undefined, -1, 2.5, 'x']) assert.equal(minimumSamples(value), null)
})
test('risk ranking breaks equal totals by A then B then E', () => {
  const cases = [
    [risk('a',{score_c:3}),risk('b',{score_a_external:3})],
    [risk('a',{score_c:3}),risk('b',{score_b:3})],
    [risk('a',{score_c:3}),risk('b',{score_e:3})],
  ]
  for (const pair of cases) {
    assert.equal(riskTotal(pair[0]),riskTotal(pair[1]))
    assert.deepEqual([...selectedRiskIndexes([...pair,risk('c')])],[1])
  }
  assert.deepEqual([...selectedRiskIndexes([])], [])
})
test('preflight accepts evidence references and checks selected control samples without AI', () => {
  const t1=[risk('risk-1')]
  const t2=[{ id:'assessment-1', table1_id:'risk-1', control_point:t1[0].control_point, risk_score:riskTotal(t1[0]), result:'fulfilled', population_count:51, sample_count:5, evidence_list:'抽核單號 A001–A005，原始資料由承辦人保管' }]
  const snapshot={submission:{period_start:'2025-12-01',period_end:'2026-11-30',table2_scope:'top_third'},t1,t2}
  assert.deepEqual(validateAssessment(snapshot),[])
  assert.ok(validateAssessment({...snapshot,t2:[{...t2[0],sample_count:4}]}).some(i=>i.section==='table2'))
  assert.deepEqual(validateAssessment({...snapshot,t2:[{...t2[0],result:'not_applicable',population_count:0,sample_count:0,evidence_list:''}]}),[])
  assert.ok(validateAssessment({...snapshot,t2:[{...t2[0],result:'partial',improvement_measures:'補強流程'}]}).some(i=>i.section==='table3'))
})
test('pending results and whitespace-only remediation are not treated as completed', () => {
  const t1=[risk('risk-1')]
  const t2=[{ id:'assessment-1',table1_id:'risk-1',control_point:t1[0].control_point,risk_score:6,result:'pending',population_count:1,sample_count:1 }]
  const snapshot={submission:{period_start:'2026-01-01',period_end:'2026-01-01',table2_scope:'all'},t1,t2}
  assert.ok(validateAssessment(snapshot).some(i=>i.message.includes('請選評估結果')))
  const partial={...t2[0],result:'partial',improvement_measures:'措施'}
  assert.ok(validateAssessment({...snapshot,t2:[partial],t3:[{table2_id:partial.id,category:'deficiency',description_a:' ',cause_b:'分析',improvement_c:'措施',target_date_c:'2026-12-31'}]}).some(i=>i.section==='table3'))
})
