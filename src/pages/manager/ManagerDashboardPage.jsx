import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import Layout, { StatusBadge } from '../../components/Layout'
import { STATUS_LABELS, filterCases, summarizeCases, casesCsv, loadAllCases } from '../../lib/reporting'

export default function ManagerDashboardPage() {
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [filters, setFilters] = useState({ status: 'all', unit: '', year: '', search: '' })
  const [page, setPage] = useState(1)
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    let active = true
    loadAllCases(supabase).then(data => { if (active) { setRows(data); setError('') } })
      .catch(() => { if (active) setError('案件資料載入失敗，請重新載入。若持續失敗，請聯絡系統管理者。') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [refresh])
  const filtered = filterCases(rows, filters)
  const summary = summarizeCases(filtered)
  const units = [...new Set(rows.map(row => row.evaluation_unit).filter(Boolean))].sort()
  const years = [...new Set(rows.map(row => String(row.evaluation_date || '').slice(0, 4)).filter(Boolean))].sort().reverse()
  const pages = Math.max(1, Math.ceil(filtered.length / 25))
  const currentPage = Math.min(page, pages)
  function change(key, value) { setFilters(previous => ({ ...previous, [key]: value })); setPage(1) }
  function download() {
    const url = URL.createObjectURL(new Blob([casesCsv(filtered)], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `內控自評案件_${new Date().toISOString().slice(0, 10)}.csv`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return <Layout>
    <div className="page-header workspace-heading">
      <div><p className="eyebrow">稽核管理工作台</p><h2>覆核進度與統計</h2><p>從整體進度找到待辦，直接進入案件處理。</p></div>
      <div className="toolbar"><button className="btn btn-secondary" disabled={loading} onClick={() => { setLoading(true); setRefresh(value => value + 1) }}>重新載入</button>
        <button className="btn btn-primary" disabled={loading || !!error || !filtered.length} onClick={download}>匯出篩選結果 CSV</button></div>
    </div>
    {error && <div role="alert" className="alert alert-error">{error}</div>}
    <section className="filter-panel" aria-label="案件篩選">
      <label>搜尋案件<input className="form-control" type="search" value={filters.search} placeholder="填表者、單位或受評作業" onChange={e => change('search', e.target.value)} /></label>
      <label>評估日期年份<select className="form-control" value={filters.year} onChange={e => change('year', e.target.value)}><option value="">全部年份</option>{years.map(year => <option key={year}>{year}</option>)}</select></label>
      <label>評估單位<select className="form-control" value={filters.unit} onChange={e => change('unit', e.target.value)}><option value="">全部單位</option>{units.map(unit => <option key={unit}>{unit}</option>)}</select></label>
      <label>案件狀態<select className="form-control" value={filters.status} onChange={e => change('status', e.target.value)}><option value="all">全部狀態</option>{Object.entries(STATUS_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <button className="btn btn-secondary" onClick={() => { setFilters({ status: 'all', unit: '', year: '', search: '' }); setPage(1) }}>清除篩選</button>
    </section>
    {!error && <>
      <section className="metric-grid" aria-label="篩選結果統計" aria-busy={loading}>
        {[['符合條件案件', summary.total], ['待人工處理', summary.waiting], ['待修正與退件', summary.revision], ['確認通過', summary.approved]].map(([label, count]) => <div className="metric-card" key={label}><span>{label}</span><strong>{loading ? '—' : count}</strong><small>依目前篩選條件</small></div>)}
      </section>
      {!loading && <section className="card report-summary"><h3>案件狀態分布</h3><div className="status-distribution">{Object.entries(summary.counts).filter(([, count]) => count > 0).map(([status, count]) => <div key={status}><span>{STATUS_LABELS[status] || status}</span><meter min="0" max={Math.max(1, summary.total)} value={count}>{count}</meter><strong>{count}</strong></div>)}</div><p className="report-note">年份依評估日期篩選，非作業批次年度。每筆案件計為一件；已存檔獨立計數。統計限目前帳號可讀取的案件，並非應填單位完成率。未填評估日期的案件僅列於全部年份。</p></section>}
      <div className="card"><div className="table-scroll" tabIndex="0" role="region" aria-label="案件明細">
        {loading ? <div role="status" className="empty-state">正在載入完整案件資料…</div> : filtered.length === 0 ? <div className="empty-state"><h3>目前沒有符合條件的案件</h3><p>調整年度、單位或狀態，再試一次。</p></div> : <table className="data-table"><caption className="sr-only">目前篩選案件明細</caption><thead><tr>{['填表者', '評估單位', '受評作業', '評估日期', 'AI覆核', '狀態', '操作'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead><tbody>
          {filtered.slice((currentPage - 1) * 25, currentPage * 25).map(row => <tr key={row.id}><td>{row.submitter_name || '—'}<small className="cell-secondary">{row.submitter_dept}</small></td><td>{row.evaluation_unit || '—'}</td><td>{row.evaluated_task || '—'}</td><td>{row.evaluation_date || '未填寫'}</td><td>{row.latest_ai_passed === true ? '通過' : row.latest_ai_passed === false ? '有缺失' : '尚無結果'}</td><td><StatusBadge status={row.status} /></td><td><Link className="btn btn-sm btn-primary" to={`/manager/review/${row.id}`}>開啟案件</Link></td></tr>)}
        </tbody></table>}
      </div>{!loading && <div className="pagination"><span role="status">共 {filtered.length} 件 · 第 {currentPage} / {pages} 頁</span><div className="toolbar"><button className="btn btn-secondary" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>上一頁</button><button className="btn btn-secondary" disabled={currentPage === pages} onClick={() => setPage(currentPage + 1)}>下一頁</button></div></div>}</div>
    </>}
  </Layout>
}
