import { useEffect, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import Layout from '../../components/Layout'
import { EDITABLE_STATUSES } from '../../lib/assessmentRules'
import { minimumSamples, needsImprovement, riskTotal } from '../../lib/assessmentRules'
import { saveSection } from '../../lib/assessmentStore'

const RESULT_OPTIONS = [
  { value: 'fulfilled',      label: '落實' },
  { value: 'partial',        label: '部分落實' },
  { value: 'not_fulfilled',  label: '未落實' },
  { value: 'not_applicable', label: '不適用' },
  { value: 'other',          label: '其他' },
]

export default function Table2Page() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [submission, setSubmission] = useState(null)
  const [rows, setRows] = useState([])
  const [attachments, setAttachments] = useState({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saved, setSaved] = useState('')

  useEffect(() => {
    async function load() {
      try {
      const { data: sub, error: subError } = await supabase.from('submissions').select('*').eq('id', id).single()
      if (subError || !sub) throw new Error('資料讀取未完成。請重新整理後再試。')
      setSubmission(sub)

      // 取得附表一控制重點
      let t1query = supabase.from('table1_risk_assessment')
        .select('*').eq('submission_id', id).order('sort_order')

      if ((sub.table2_scope || 'top_third') === 'top_third') {
        t1query = t1query.eq('included_in_table2', true)
      }

      const { data: t1, error: t1Error } = await t1query
      if (t1Error) throw t1Error

      // 取得已存在的附表二
      const { data: t2, error: t2Error } = await supabase.from('table2_self_assessment')
        .select('*').eq('submission_id', id).order('sort_order')

      // 取得已上傳的附件
      const { data: att, error: attError } = await supabase.from('attachments')
        .select('*').eq('submission_id', id)

      if (t2Error || attError) throw new Error('表單或附件讀取未完成。')
      const attMap = {}
      att?.forEach(a => {
        if (!attMap[a.table2_id]) attMap[a.table2_id] = []
        attMap[a.table2_id].push({ name: a.file_name, size: a.file_size, existing: true, id: a.id })
      })
      setAttachments(attMap)
      setRows((t1 || []).map((r, i) => {
        const previous = t2?.find(item => item.table1_id === r.id)
        return { result: 'pending', improvement_measures: '', population_count: '', sample_count: '', evidence_list: '',
          ...previous, id: previous?.id || crypto.randomUUID(), table1_id: r.id, submission_id: id,
          sort_order: i, control_point: r.control_point, risk_score: r.comprehensive_score ?? riskTotal(r) }
      }))
      if (!t1?.length) setError('附表一尚無控制重點，請先完成附表一。')

      setLoading(false)
      setReady(true)
      } catch { setError('資料讀取未完成。請重新整理後再試，避免覆寫尚未載入的資料。') }
    }
    load()
  }, [id])

  function updateRow(index, field, value) {
    setRows(prev => prev.map((r, i) => i === index ? { ...r, [field]: value } : r))
  }

  function handleFileSelect(index, files) {
    const key = rows[index].id || `temp_${index}`
    setAttachments(prev => ({
      ...prev,
      [key]: [...(prev[key] || []), ...Array.from(files).map(f => ({ name: f.name, size: f.size, file: f }))]
    }))
  }

  function removeFile(index, fileIdx) {
    const key = rows[index].id || `temp_${index}`
    setAttachments(prev => ({
      ...prev,
      [key]: (prev[key] || []).filter((_, i) => i !== fileIdx)
    }))
  }

  async function handleSave(goNext = false) {
    setError('')

    setSaved('')
    setSaving(true)
    try {
      const result = await saveSection(supabase, submission, 'table2', rows.map((r, i) => ({
        id: r.id, table1_id: r.table1_id, sort_order: i, control_point: r.control_point,
        risk_score: r.risk_score, result: r.result, improvement_measures: r.improvement_measures || null,
        population_count: r.population_count === '' ? null : r.population_count,
        sample_count: r.sample_count === '' ? null : r.sample_count, evidence_list: r.evidence_list || null,
      })))
      setSubmission(previous => ({ ...previous, edit_revision: result.edit_revision }))
      setRows(result.rows)
    // 上傳新附件
    const { data: { user } } = await supabase.auth.getUser()
    for (let i = 0; i < rows.length; i++) {
      const key = rows[i].id || `temp_${i}`
      const files = (attachments[key] || []).filter(f => f.file)
      const t2id = rows[i].id
      if (!t2id || files.length === 0) continue

      for (const f of files) {
        const filePath = `${user.id}/${id}/${t2id}/${crypto.randomUUID()}_${f.name}`
        const { error: uploadError } = await supabase.storage.from('ia-attachments').upload(filePath, f.file)
        if (uploadError) throw new Error('表單已儲存，部分附件上傳失敗。請重試，完成後再繼續。')
        const { data: attachment, error: attachmentError } = await supabase.from('attachments').insert({
          submission_id: id,
          table2_id: t2id,
          file_name: f.name,
          file_path: filePath,
          file_size: f.size,
          mime_type: f.file?.type || '',
        }).select().single()
        if (attachmentError) {
          await supabase.storage.from('ia-attachments').remove([filePath])
          throw new Error('表單已儲存，附件紀錄未完成。請重試上傳。')
        }
        f.existing = true
        delete f.file
        f.id = attachment.id
        setAttachments(previous => ({ ...previous, [key]: [...(previous[key] || [])] }))
      }
    }

    setSaved('已儲存，原有附件與改善資料保持連結。')
    if (goNext) {
      const hasDeficiency = rows.some(r => needsImprovement(r.result))
      if (hasDeficiency) navigate(`/submission/${id}/table3`)
      else navigate(`/submission/${id}/review-result`)
    }
    } catch (saveError) { setError(saveError.message) }
    finally { setSaving(false) }
  }

  if (!ready || !submission) return <Layout><p role={error ? 'alert' : 'status'}>{error || '載入中…'}</p></Layout>
  if (!EDITABLE_STATUSES.includes(submission.status)) return <Layout><p>案件已送出，目前無法修改。</p><button className="btn btn-secondary" onClick={() => navigate(`/submission/${id}/review-result`)}>查看案件進度</button></Layout>

  return (
    <Layout>
      <div className="page-header">
        <h2>附表二：內控自評表</h2>
        <p>{submission.evaluation_unit}｜{submission.evaluated_task}{submission.audit_cycle && <span style={{ marginLeft: '8px', padding: '2px 8px', background: '#e8f0fe', borderRadius: '12px', fontSize: '12px', color: 'var(--color-primary-light)' }}>{submission.audit_cycle}</span>}</p>
      </div>

      <div className="step-indicator">
        <div className="step-item done"><span className="step-number">✓</span>基本資訊</div>
        <div className="step-divider" />
        <div className="step-item done"><span className="step-number">✓</span>附表一：風險評估</div>
        <div className="step-divider" />
        <div className="step-item active"><span className="step-number">3</span>附表二：內控自評</div>
        <div className="step-divider" />
        <div className="step-item"><span className="step-number">4</span>送出覆核</div>
      </div>

      {error && <div className="alert alert-error" style={{ whiteSpace: 'pre-line', marginBottom: '16px' }}>{error}</div>}

      {saved && <p role="status" className="alert alert-success">{saved}</p>}
      <fieldset className="assessment-fields" disabled={saving}>
      {loading ? (
        <div className="loading-screen">載入中...</div>
      ) : rows.length === 0 ? (
        <div className="card">
          <div className="card-body">
            <div className="empty-state">
              <h3>找不到控制重點</h3>
              <p>請返回附表一新增控制重點後再繼續。</p>
              <button className="btn btn-primary" style={{ marginTop: '16px' }}
                onClick={() => navigate(`/submission/${id}/table1`)}>
                返回附表一
              </button>
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="alert alert-info" style={{ marginBottom: '20px' }}>
            <strong>填寫說明：</strong>控制重點已從附表一帶入（共 {rows.length} 項）。
            請逐項填寫評估結果、填寫佐證清單；有需改善項目時填改善措施。原始資料可自存，附件依實際需要上傳。
          </div>

          {rows.map((row, i) => (
            <div className="card" key={row.id} id={`control-${i}`} style={{ marginBottom: '16px' }}>
              <div className="card-header" style={{
                display: 'flex', justifyContent: 'space-between',
                background: row.result === 'fulfilled' ? '#f0faf4' :
                            needsImprovement(row.result) ? '#fff8f0' : '#f8fafc'
              }}>
                <span>
                  <strong>{i + 1}.</strong> {row.control_point}
                </span>
                <span style={{ fontSize: '13px', color: 'var(--color-text-muted)' }}>
                  綜合評分：<strong>{row.risk_score || '-'}</strong>
                </span>
              </div>
              <div className="card-body">
                <div className="assessment-result-grid">
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label>評估結果<span className="required">*</span></label>
                    <select className="form-control" value={row.result}
                      onChange={e => updateRow(i, 'result', e.target.value)}>
                      <option value="pending">請選擇...</option>
                      {RESULT_OPTIONS.map(o => (
                        <option key={o.value} value={o.value}>{o.label}</option>
                      ))}
                    </select>
                  </div>

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label>母體發生頻率（評估期間總筆數）</label>
                    <input type="number" className="form-control" style={{ maxWidth: '200px' }}
                      value={row.population_count ?? ''}
                      onChange={e => updateRow(i, 'population_count', e.target.value)}
                      placeholder="填寫總件數" />
                    <p className="form-hint">{minimumSamples(row.population_count) === null ? '填母體筆數後，顯示最低抽核量。' : minimumSamples(row.population_count) === 0 ? '期間無發生紀錄，請確認是否不適用。' : `最低抽核 ${minimumSamples(row.population_count)} 筆`}</p>
                    {row.result !== 'not_applicable' && <><label htmlFor={`sample-${i}`}>實際抽核筆數</label><input id={`sample-${i}`} type="number" min="0" step="1" className="form-control" value={row.sample_count ?? ''} onChange={e => updateRow(i, 'sample_count', e.target.value)} /></>}
                  </div>
                </div>

                {needsImprovement(row.result) && (
                  <div className="form-group" style={{ marginTop: '16px' }}>
                    <label style={{ color: 'var(--color-danger)' }}>
                      改善措施／興革建議<span className="required">*</span>
                    </label>
                    <textarea className="form-control" rows="3"
                      value={row.improvement_measures ?? ''}
                      onChange={e => updateRow(i, 'improvement_measures', e.target.value)}
                      placeholder="請填寫具體改善措施或興革建議，並在附表三詳細說明" />
                    <p className="form-hint" style={{ color: 'var(--color-warning)' }}>
                      ⚠ 下一步將進入附表三，請詳填缺失改善或興革建議辦理單
                    </p>
                  </div>
                )}

                <div className="form-group" style={{ marginTop: '16px', marginBottom: 0 }}>
                  <label htmlFor={`evidence-${i}`}>佐證資料清單／原始資料保管位置</label>
                  <textarea id={`evidence-${i}`} className="form-control" rows="2" value={row.evidence_list || ''} onChange={e => updateRow(i, 'evidence_list', e.target.value)} placeholder="例如：抽核單號、資料期間、保管人或存放位置。" />
                  <label>補充附件（依需要上傳）</label>
                  <div className="upload-area" onClick={() => document.getElementById(`file-${i}`).click()}>
                    <p>點擊上傳佐證資料（掃描檔、Office 文件、PDF）</p>
                    <p style={{ fontSize: '11px', marginTop: '4px' }}>
                      支援格式：PDF、Word、Excel、PowerPoint、JPG、PNG
                    </p>
                    <input id={`file-${i}`} type="file" style={{ display: 'none' }} multiple
                      accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.jpg,.jpeg,.png"
                      onChange={e => handleFileSelect(i, e.target.files)} />
                  </div>
                  {(attachments[row.id || `temp_${i}`] || []).map((f, fi) => (
                    <div key={fi} style={{
                      display: 'flex', alignItems: 'center', gap: '8px',
                      marginTop: '8px', fontSize: '13px',
                      padding: '6px 10px', background: '#f8fafc',
                      borderRadius: '4px', border: '1px solid var(--color-border-light)'
                    }}>
                      <span>📎 {f.name}</span>
                      <span style={{ color: 'var(--color-text-muted)' }}>
                        ({f.size ? (f.size / 1024).toFixed(0) + ' KB' : '已上傳'})
                      </span>
                      {!f.existing && (
                        <button className="btn btn-sm btn-danger" onClick={() => removeFile(i, fi)}>移除</button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ))}

          <div className="action-bar">
            <button className="btn btn-secondary btn-lg"
              onClick={() => navigate(`/submission/${id}/table1`)}>
              ← 返回風險評估
            </button>
            <div style={{ display: 'flex', gap: '12px' }}>
              <button className="btn btn-secondary btn-lg" onClick={() => handleSave(false)} disabled={saving}>
                {saving ? '儲存中...' : '儲存草稿'}
              </button>
              <button className="btn btn-primary btn-lg" onClick={() => handleSave(true)} disabled={saving}>
                {saving ? '儲存中...' : '下一步 →'}
              </button>
            </div>
          </div>
        </>
      )}
      </fieldset>
    </Layout>
  )
}
