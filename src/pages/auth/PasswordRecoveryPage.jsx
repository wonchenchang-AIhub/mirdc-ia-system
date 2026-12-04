import { useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'

export default function PasswordRecoveryPage({ reset = false }) {
  const { user } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  async function submit(event) {
    event.preventDefault()
    setError('')
    if (reset && (!user || password.length < 12 || password !== confirmation)) {
      setError(!user ? '連結已失效，請重新申請密碼重設信。' : password.length < 12 ? '新密碼請至少設定 12 個字元。' : '兩次密碼輸入不同，請重新確認。')
      return
    }
    setBusy(true)
    try {
      if (reset) {
        const { error: updateError } = await supabase.auth.updateUser({ password })
        if (updateError) throw updateError
        setPassword('')
        setConfirmation('')
        const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' })
        setMessage(signOutError ? '密碼已更新。請先登出，再使用新密碼登入。' : '密碼已更新，請使用新密碼登入。')
      } else {
        const redirectTo = `${window.location.origin}/mirdc-ia-system/?p=mirdc-ia-system%2Freset-password`
        const { error: requestError } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo })
        if (requestError) throw requestError
        setMessage('如果此信箱已註冊，將收到密碼重設信。請檢查收件匣與垃圾郵件。')
      }
      setDone(true)
    } catch {
      setError(reset ? '密碼更新失敗，請確認連結是否有效，並依密碼政策重新設定。' : '目前無法申請密碼重設，請稍後再試或聯絡系統管理者。')
    } finally { setBusy(false) }
  }
  return <div className="auth-page"><div className="auth-card">
    <h1>{reset ? '設定新密碼' : '忘記密碼'}</h1>
    <p className="subtitle">內控自評作業系統</p>
    {message && <p role="status" className="alert">{message}</p>}
    {error && <p role="alert" className="alert alert-error">{error}</p>}
    {!done && (reset && !user ? <p>請從最新的密碼重設信開啟連結。<Link to="/forgot-password">重新申請</Link></p> : <form onSubmit={submit}>
      {reset ? <>
        <div className="form-group"><label htmlFor="new-password">新密碼（至少 12 個字元）</label><input id="new-password" className="form-control" type="password" autoComplete="new-password" required minLength={12} value={password} onChange={e => setPassword(e.target.value)} /></div>
        <div className="form-group"><label htmlFor="confirm-password">再次輸入新密碼</label><input id="confirm-password" className="form-control" type="password" autoComplete="new-password" required value={confirmation} onChange={e => setConfirmation(e.target.value)} /></div>
      </> : <div className="form-group"><label htmlFor="recovery-email">註冊電子郵件</label><input id="recovery-email" className="form-control" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} /></div>}
      <button className="btn btn-primary btn-block" disabled={busy}>{busy ? '處理中…' : reset ? '儲存新密碼' : '申請密碼重設信'}</button>
    </form>)}
    <p style={{ marginTop: 20 }}><Link to="/login">返回登入</Link></p>
  </div></div>
}
