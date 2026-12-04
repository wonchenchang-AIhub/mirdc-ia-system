export const STATUS_LABELS = {
  draft: '草稿', ai_reviewing: 'AI覆核中', pending_revision: '待修正',
  pending_manager: '待人工覆核', manager_reviewing: '覆核中',
  approved: '確認通過', returned: '退件', archived: '已存檔',
}

export function filterCases(rows, { status = 'all', unit = '', year = '', search = '' } = {}) {
  const term = search.trim().toLocaleLowerCase()
  return rows.filter(row =>
    (status === 'all' || row.status === status) &&
    (!unit || row.evaluation_unit === unit) &&
    (!year || String(row.evaluation_date || '').slice(0, 4) === year) &&
    (!term || [row.submitter_name, row.submitter_dept, row.evaluation_unit, row.evaluated_task, row.audit_cycle]
      .some(value => String(value || '').toLocaleLowerCase().includes(term))))
}

export function summarizeCases(rows) {
  const counts = Object.fromEntries(Object.keys(STATUS_LABELS).map(key => [key, 0]))
  for (const row of rows) counts[row.status] = (counts[row.status] || 0) + 1
  return { total: rows.length, counts, approved: counts.approved,
    waiting: counts.pending_manager + counts.manager_reviewing,
    revision: counts.pending_revision + counts.returned }
}

function csvCell(value) {
  const text = String(value ?? '')
  // Prevent spreadsheet applications from interpreting untrusted content as a formula.
  const safe = /^[\s]*[=+@-]/.test(text) ? `'${text}` : text
  return `"${safe.replaceAll('"', '""')}"`
}

export function casesCsv(rows) {
  const header = ['案件ID', '填表者', '所屬單位', '評估單位', '受評作業', '評估日期', '送出時間', '狀態']
  return '\uFEFF' + [header, ...rows.map(row => [row.id, row.submitter_name, row.submitter_dept,
    row.evaluation_unit, row.evaluated_task, row.evaluation_date, row.submitted_at,
    STATUS_LABELS[row.status] || row.status])].map(row => row.map(csvCell).join(',')).join('\r\n')
}

export async function loadAllCases(client) {
  const rows = []
  const size = 500
  for (let offset = 0; ; offset += size) {
    const { data, error } = await client.from('v_submission_list').select('*')
      .order('id', { ascending: true }).range(offset, offset + size - 1)
    if (error) throw error
    rows.push(...(data || []))
    if (!data || data.length < size) return rows
  }
}
