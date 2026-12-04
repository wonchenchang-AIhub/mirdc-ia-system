export const EDITABLE_STATUSES = ['draft', 'pending_revision', 'returned']
export const SCORE_FIELDS = ['score_a_external', 'score_a_internal', 'score_b', 'score_c', 'score_d', 'score_e', 'score_f']
export const RESULT_VALUES = ['fulfilled', 'partial', 'not_fulfilled', 'not_applicable', 'other']
export const needsImprovement = result => ['partial', 'not_fulfilled', 'other'].includes(result)

// Preserve the existing aggregation convention pending business confirmation.
export const riskA = row => Math.max(Number(row.score_a_external) || 0, Number(row.score_a_internal) || 0)
export const riskTotal = row => riskA(row) + ['score_b', 'score_c', 'score_d', 'score_e', 'score_f']
  .reduce((sum, field) => sum + (Number(row[field]) || 0), 0)
export function selectedRiskIndexes(rows) {
  return new Set(rows.map((row, index) => ({ row, index }))
    .sort((a, b) => riskTotal(b.row) - riskTotal(a.row) || riskA(b.row) - riskA(a.row) ||
      Number(b.row.score_b) - Number(a.row.score_b) || Number(b.row.score_e) - Number(a.row.score_e) || a.index - b.index)
    .slice(0, Math.ceil(rows.length / 3)).map(item => item.index))
}

export function minimumSamples(population) {
  if (population === '' || population === null || population === undefined) return null
  const n = Number(population)
  if (!Number.isInteger(n) || n < 0) return null
  return n === 0 ? 0 : n <= 50 ? 1 : n <= 100 ? 5 : n <= 200 ? 10 : 15
}

export function validateAssessment({ submission, t1 = [], t2 = [], t3 = [] }) {
  const issues = []
  const add = (section, index, message) => issues.push({ section, index, message })
  if (!submission?.period_start || !submission?.period_end || submission.period_start > submission.period_end) {
    add('basic', 0, '請確認評估期間起訖日期。')
  }
  if (!t1.length) add('table1', 0, '請填寫附表一控制重點。')
  const selected = selectedRiskIndexes(t1)
  t1.forEach((row, i) => {
    if (!row.control_point?.trim()) add('table1', i, `附表一第 ${i + 1} 項：請填控制重點。`)
    if (i === 0 && row.control_point?.trim() !== '規章適法性之檢視') add('table1', i, '附表一第一項請填「規章適法性之檢視」。')
    if (SCORE_FIELDS.some(field => row[field] === '' || row[field] == null || !Number.isInteger(Number(row[field])) || Number(row[field]) < 1 || Number(row[field]) > 9) || ![1, 5, 9].includes(Number(row.score_f))) {
      add('table1', i, `附表一第 ${i + 1} 項：請完成風險評分，F 請選 1、5 或 9。`)
    }
  })
  const required = t1.filter((_, i) => (submission?.table2_scope || 'top_third') !== 'top_third' || selected.has(i))
  required.forEach(row => {
    if (!t2.some(item => item.table1_id === row.id)) add('table2', 0, `附表二尚未帶入「${row.control_point}」，請開啟附表二儲存更新。`)
  })
  if (!t2.length) add('table2', 0, '請完成附表二自評。')
  required.map((origin, i) => ({ row: t2.find(row => row.table1_id === origin.id), i })).filter(item => item.row).forEach(({ row, i }) => {
    const origin = t1.find(item => item.id === row.table1_id)
    if (!origin || origin.control_point !== row.control_point || Number(row.risk_score) !== riskTotal(origin)) {
      add('table2', i, `附表二第 ${i + 1} 項：控制重點或風險分數已更新，請開啟附表二儲存同步。`)
    }
    if (!RESULT_VALUES.includes(row.result)) add('table2', i, `附表二第 ${i + 1} 項：請選評估結果。`)
    if (needsImprovement(row.result) && !row.improvement_measures?.trim()) add('table2', i, `附表二第 ${i + 1} 項：請填改善措施或興革建議。`)
    if (row.result !== 'not_applicable') {
      const min = minimumSamples(row.population_count)
      const count = row.sample_count === '' || row.sample_count == null ? null : Number(row.sample_count)
      if (min === null || min === 0) add('table2', i, `附表二第 ${i + 1} 項：請填有效母體筆數；期間未發生時請確認是否不適用。`)
      if (min > 0 && (!Number.isInteger(count) || count < min || count > Number(row.population_count))) add('table2', i, `附表二第 ${i + 1} 項：實抽筆數須介於 ${min} 與母體筆數之間。`)
      if (row.result === 'fulfilled' && !row.evidence_list?.trim()) add('table2', i, `附表二第 ${i + 1} 項：請填佐證資料清單，可註明原始資料保管位置。`)
    }
    if (needsImprovement(row.result)) {
      const plan = t3.find(item => item.table2_id === row.id)
      if (!plan || (plan.category === 'deficiency' ? ![plan.description_a, plan.cause_b, plan.improvement_c, plan.target_date_c].every(value => String(value ?? '').trim()) : plan.category !== 'suggestion' || !plan.suggestion_d?.trim() || !plan.target_date_d)) {
        const planIndex = t2.filter(item => required.some(control => control.id === item.table1_id) && needsImprovement(item.result)).findIndex(item => item.id === row.id)
        add('table3', Math.max(0, planIndex), `「${row.control_point}」的附表三尚未完成，請補上說明與預訂日期。`)
      }
    }
  })
  return issues
}
