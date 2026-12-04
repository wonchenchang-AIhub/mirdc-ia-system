import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import Layout from '../../components/Layout'

const AUDIT_CYCLES = [
  '主要業務管理',
  '採購管理',
  '會計作業管理',
  '人事作業管理',
  '資產管理(含智慧財產)',
  '投資與融資管理',
  '數位化及資訊安全管理',
  '環境安全衛生管理',
  '個人資料保護管理',
  '其他',
]

export default function NewSubmissionPage() {
  const { user, profile } = useAuth()
  const navigate = useNavigate()
  const { id } = useParams()
  const [existing, setExisting] = useState(null)
  const [form, setForm] = useState({
    evaluation_unit: profile?.department || '',
    audit_cycle: '',
    evaluated_task: '',
    period_start: '',
    period_end: '',
  })
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' })
  useEffect(() => {
    if (!id) return
    let active = true
    supabase.from('submissions').select('*').eq('id', id).single().then(({ data, error }) => {
      if (!active) return
      if (error || !data) { setError('基本資料載入失敗，請重新整理。'); return }
      setExisting(data)
      setForm({ evaluation_unit: data.evaluation_unit, audit_cycle: data.audit_cycle || '', evaluated_task: data.evaluated_task,
        period_start: data.period_start, period_end: data.period_end })
    }).catch(() => { if (active) setError('基本資料載入失敗，請重新整理。') })
    return () => { active = false }
  }, [id])

  function handleChange(e) {
    setForm(f => ({ ...f, [e.target.name]: e.target.value }))
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setError('')

    if (!form.audit_cycle) {
      setError('請選擇稽核循環類別')
      return
    }
    if (new Date(form.period_start) > new Date(form.period_end)) {
      setError('評估期間起日不可晚於迄日')
      return
    }

    setLoading(true)
    if (id) {
      if (!existing || !['draft', 'pending_revision', 'returned'].includes(existing.status)) {
        setError('此案件目前無法編輯基本資料。'); setLoading(false); return
      }
      try {
        const { data, error } = await supabase.from('submissions').update({ ...form, edit_revision: (existing.edit_revision ?? 0) + 1 })
          .eq('id', id).eq('user_id', user.id).eq('edit_revision', existing.edit_revision ?? 0)
          .in('status', ['draft', 'pending_revision', 'returned']).select().single()
        if (error || !data) throw new Error('基本資料未儲存，案件可能已更新。請重新整理核對後再試。')
        navigate(`/submission/${id}/table1`)
      } catch (saveError) { setError(saveError.message) }
      finally { setLoading(false) }
      return
    }
    const { data, error: dbError } = await supabase
      .from('submissions')
      .insert({
        user_id: user.id,
        evaluation_unit: form.evaluation_unit,
        audit_cycle: form.audit_cycle,
        evaluated_task: form.evaluated_task,
        period_start: form.period_start,
        period_end: form.period_end,
        evaluation_date: today,
        status: 'draft',
      })
      .select()
      .single()

    if (dbError) {
      setError('建立案件失敗，請稍後再試')
      setLoading(false)
      return
    }

    navigate(`/submission/${data.id}/table1`)
  }

  return (
    <Layout>
      <div className="page-header">
        <h2>{id ? '修改基本資料' : '新增內控自評'}</h2>
        <p>請填寫本次自評的基本資訊</p>
      </div>

      <div className="step-indicator">
        <div className="step-item active">
          <span className="step-number">1</span>基本資訊
        </div>
        <div className="step-divider" />
        <div className="step-item"><span className="step-number">2</span>附表一：風險評估</div>
        <div className="step-divider" />
        <div className="step-item"><span className="step-number">3</span>附表二：內控自評</div>
        <div className="step-divider" />
        <div className="step-item"><span className="step-number">4</span>送出覆核</div>
      </div>

      <div className="card" style={{ maxWidth: '640px' }}>
        <div className="card-header">填寫基本資訊</div>
        <div className="card-body">
          {error && <div className="alert alert-error">{error}</div>}

          <form onSubmit={handleSubmit}>
            <div className="form-group">
              <label>評估單位<span className="required">*</span></label>
              <input name="evaluation_unit" type="text" className="form-control"
                value={form.evaluation_unit} onChange={handleChange} required
                placeholder="例：經營管理處人力資源組" />
              <p className="form-hint">請填寫完整的處別及組別名稱</p>
            </div>

            <div className="form-group">
              <label>稽核循環類別<span className="required">*</span></label>
              <select name="audit_cycle" className="form-control"
                value={form.audit_cycle} onChange={handleChange} required>
                <option value="">請選擇稽核循環類別...</option>
                {AUDIT_CYCLES.map(cycle => (
                  <option key={cycle} value={cycle}>{cycle}</option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label>受評作業（規章名稱／編號）<span className="required">*</span></label>
              <input name="evaluated_task" type="text" className="form-control"
                value={form.evaluated_task} onChange={handleChange} required
                placeholder="例：人員招募作業管理辦法（HR-001）" />
            </div>

            <div className="divider" />

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
              <div className="form-group">
                <label>評估期間（起）<span className="required">*</span></label>
                <input name="period_start" type="date" className="form-control"
                  value={form.period_start} onChange={handleChange} required />
                <p className="form-hint">原則為上次評估期間迄月的次月起；全年查核依實際範圍填寫。</p>
              </div>
              <div className="form-group">
                <label>評估期間（迄）<span className="required">*</span></label>
                <input name="period_end" type="date" className="form-control"
                  value={form.period_end} onChange={handleChange} required />
                <p className="form-hint">原則至本次啟動自評前一個月月底；全年查核依實際範圍填寫。</p>
              </div>
            </div>

            <div className="form-group">
              <label>評估日期</label>
              <div style={{
                padding: '9px 12px',
                background: '#f0f4fa',
                border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius-sm)',
                fontSize: '14px',
                color: 'var(--color-text-primary)'
              }}>
                {existing?.evaluation_date || today}（{id ? '原案件評估日期' : '系統帶入今日日期'}）
              </div>
            </div>

            <div className="action-bar">
              <button type="button" className="btn btn-secondary btn-lg"
                onClick={() => navigate('/dashboard')}>
                ← 返回案件列表
              </button>
              <button type="submit" className="btn btn-primary btn-lg" disabled={loading}>
                {loading ? '建立中...' : '下一步：填寫附表一 →'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </Layout>
  )
}
