import { useState } from 'react'
import { go } from './router'
import { useUser } from './state'
import { Icon } from './components'
import { MemberPanel } from './MemberPanel'
import { AccountError, daysLeftText, expireText, useAccount } from './account'
import { useAuth } from './AuthGate'
import { useDeviceLayout } from './device'
import { useSupport } from './support'
import { measureOnce } from './pages'
import logo from './brand/star-mark.png?url'
import { AccountName } from './brand/AccountName'
import { AccountField } from './brand/AccountField'

// 「我的」= 我们自己的账号卡 + 2×2 功能卡（源码没有账号体系，这块整块替换）
type MeForm = { view: 'login' | 'member' | 'redeem' } | null

/** 延迟档位：和 TV 网络测试同一套阈值（优 <80 / 良 <200 / 偏慢 / 失败） */
function netGrade(ms: number | undefined) {
  if (ms === undefined) return { text: '点一下测速', color: 'var(--c-text-3)', ms: undefined as number | undefined }
  if (ms < 0) return { text: '连不上服务器', color: '#E5534B', ms: -1 }
  if (ms < 80) return { text: '优秀', color: '#59C98B', ms }
  if (ms < 200) return { text: '良好', color: 'var(--c-accent)', ms }
  return { text: '偏慢', color: '#FF8A3D', ms }
}

export function MePage() {
  const account = useAccount()
  const { state } = useUser()
  const auth = useAuth()
  const askLogout = async () => {
    // 统一走 AuthProvider.signOut：二次确认 + 回游客作用域（计数归 0）+ 门禁复核 + 释放设备
    const signedOut = await auth.signOut()
    if (signedOut) account.reload()
  }
  const [user, setUser] = useState('')
  const [pass, setPass] = useState('')
  const [loginCode, setLoginCode] = useState('')
  const [needCode, setNeedCode] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [form, setForm] = useState<MeForm>(null)

  const submitLogin = async () => {
    if (!user.trim() || !pass) { setError('账号和密码都要填'); return }
    setBusy('login'); setError('')
    try {
      // 走 AuthProvider.login：登录成功先切账号作用域、云合并，再复核门禁，避免串号
      await auth.login(user.trim(), pass, loginCode.trim() || undefined)
      setForm(null); setPass(''); setLoginCode(''); setNeedCode(false)
      account.reload()
    } catch (cause) {
      // 服务端说「这台设备第一次登录，要登录码」时把输入框亮出来，别让人对着提示找不到地方填
      if (cause instanceof AccountError && cause.need === 'loginCode') setNeedCode(true)
      setError(cause instanceof Error ? cause.message : '登录失败')
    } finally { setBusy('') }
  }

  const current = account.account
  const openMember = () => { setForm(current ? { view: 'member' } : { view: 'login' }); setError('') }
  const openRedeem = () => { setForm({ view: 'redeem' }); setError('') }
  const support = useSupport()
  const [supportOpen, setSupportOpen] = useState(false)
  const formFactor = useDeviceLayout(window.panda?.app.platform ?? 'win32')

  const [netMs, setNetMs] = useState<number | undefined>(undefined)
  const [netBusy, setNetBusy] = useState(false)
  const grade = netGrade(netMs)
  const testNet = async () => {
    if (netBusy) return
    setNetBusy(true)
    try {
      const best = await Promise.all([0, 1, 2].map(() => measureOnce())).then(list => Math.min(...list))
      setNetMs(best)
    } finally { setNetBusy(false) }
  }

  return <main className="page me">
    {formFactor !== 'tablet' && <header className="page__head"><h1 className="page__title">我的</h1></header>}
    <section className="me-acccard">
      <div className="me-acccard__row">
        <div className="me-avatar">{current?.avatar
          ? <img src={current.avatar} alt="" onError={event => {
            const img = event.currentTarget
            img.classList.add('me-avatar__mark')
            img.src = logo
          }} />
          : <img className="me-avatar__mark" src={logo} alt="" />}</div>
        <div className="me-acccard__name">
          <b>
            <span className="me-acccard__nick">{current ? <AccountName value={current.nickname || current.user} /> : '未登录'}</span>
            {current && current.status === 'active' && !current.expired && <span className="me-svip">{current.permanent ? '永久 SVIP' : 'SVIP'}</span>}
            {current?.status === 'disabled' && <span className="me-svip me-svip--off">已停用</span>}
          </b>
          <p>{current
            ? (current.expired
              ? '会员已到期，升级后继续看'
              : `${current.card?.name || '免费卡'} · ${expireText(current)}`)
            : '首次打开会自动生成账号'}</p>
        </div>
        {!current && <button type="button" className="me-link" onClick={() => { setForm({ view: 'login' }); setError('') }}>登录</button>}
      </div>
      {current && <div className="me-acccard__stats">
        <div><b>{daysLeftText(current)}</b><span>会员剩余</span></div>
        <div><b>{state.favorites.length}</b><span>收藏</span></div>
        <div><b>{state.history.length}</b><span>历史</span></div>
      </div>}
      {/* 我的账号 / 退出单独一行：窄屏（真机 360dp）塞进昵称那一行会把昵称和 SVIP 挤成三行 */}
      {current && <div className="me-acccard__links">
        <button type="button" className="me-link" onClick={() => go('/me/account')}>我的账号 ›</button>
        <button type="button" className="me-link" onClick={() => go('/me/orders')}>我的订单 ›</button>
        <button type="button" className="me-link" onClick={() => void askLogout()}>退出登录</button>
      </div>}
      {!current && <div className="me-acccard__actions">
        <button type="button" className="me-btn" onClick={() => { setForm({ view: 'login' }); setError('') }}>换账号登录</button>
        <button type="button" className="me-btn me-btn--ghost" onClick={openRedeem}>卡密兑换</button>
      </div>}
    </section>

    <button type="button" className="me-upgrade" onClick={openMember}>
      开通 / 升级 SVIP
      <svg className="me-upgrade__arrow" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m9 18 6-6-6-6" /></svg>
    </button>

    {form && <section className="me-form">
      {form.view === 'login' ? <>
        <label className="me-field"><span>账号</span><AccountField value={user} onChange={setUser} /></label>
        <label className="me-field"><span>密码</span><input type="password" value={pass} autoComplete="current-password" onChange={event => setPass(event.target.value)} /></label>
        {needCode && <label className="me-field"><span>登录码</span><input inputMode="numeric" value={loginCode} onChange={event => setLoginCode(event.target.value)} placeholder="没要就留空" autoFocus /></label>}
        {needCode && <p className="me-form__hint">在已经登录的那台设备上打开「我的 → 我的账号 → 换个设备登录 → 生成登录码」，5 分钟内有效、只能用一次。</p>}
        <div className="me-form__actions">
          <button type="button" className="me-btn" disabled={busy === 'login'} onClick={() => void submitLogin()}>{busy === 'login' ? '登录中…' : '登录'}</button>
          <button type="button" className="me-btn me-btn--ghost" onClick={() => { setForm(null); setError(''); setNeedCode(false) }}>取消</button>
        </div>
      </> : <>
        {form.view === 'member' && <MemberPanel onDone={() => {
          setForm(null)
          void account.reload()
        }} onClose={() => setForm(null)} />}
        {form.view === 'redeem' && <MemberPanel redeemOnly onDone={() => {
          setForm(null)
          void account.reload()
        }} onClose={() => setForm(null)} />}
      </>}
      {form.view === 'login' && error && <p className="me-form__error">{error}</p>}
    </section>}

    {support && <button type="button" className="me-kefu" onClick={() => setSupportOpen(true)}>
      <span className="me-card__icon"><Icon name="user" size="sm" /></span>
      <span className="me-kefu__text"><b>联系客服</b><span>{support.name || '在线答疑'}</span></span>
      <Icon name="chevron-right" size="sm" />
    </button>}

    {supportOpen && support && <div className="me-kefu__panel" role="dialog" aria-label="联系客服">
      <header><b>{support.type === 'wx' ? '微信客服' : '公众号'}</b><button type="button" className="me-link" onClick={() => setSupportOpen(false)}>关闭</button></header>
      {support.qr && <img src={support.qr} alt="" />}
      {support.name && <p>{support.type === 'wx' ? '微信扫一扫加客服' : '微信扫码关注'}：<b>{support.name}</b></p>}
    </div>}

    {account.phase === 'error' && <p className="me-error">{account.error} · <button type="button" className="me-link" onClick={() => account.reload()}>重试</button></p>}

    <div className="me-grid">
      <button type="button" className="me-card" onClick={() => go('/me/favorites')}>
        <span className="me-card__icon"><Icon name="bookmark" size="sm" /></span>
        <span className="me-card__title">我的收藏</span>
        <span className="me-card__sub">{state.favorites.length} 部</span>
      </button>
      <button type="button" className="me-card" onClick={() => go('/me/history')}>
        <span className="me-card__icon"><Icon name="history" size="sm" /></span>
        <span className="me-card__title">观看历史</span>
        <span className="me-card__sub">{state.history.length} 条</span>
      </button>
      <button type="button" className="me-card" onClick={openRedeem}>
        <span className="me-card__icon"><Icon name="star" size="sm" /></span>
        <span className="me-card__title">卡密兑换</span>
        <span className="me-card__sub">拿到卡密填这里</span>
      </button>
      <button type="button" className="me-card" onClick={() => go('/settings')}>
        <span className="me-card__icon"><Icon name="settings" size="sm" /></span>
        <span className="me-card__title">设置中心</span>
        <span className="me-card__sub">播放与偏好</span>
      </button>
      <button type="button" className="me-card me-net" onClick={() => void testNet()}>
        <span className="me-card__icon"><Icon name="globe" size="sm" /></span>
        <span className="me-card__title">网络测试</span>
        <span className="netcard">
          <span className="netcard__num" style={{ color: grade.color }}>
            {netBusy ? <b>…</b> : grade.ms === undefined ? <b>—</b> : grade.ms < 0 ? <b>失败</b> : <><b>{grade.ms}</b><span>ms</span></>}
          </span>
          <span className="netcard__pill" style={{ color: grade.color }}>{netBusy ? '测速中' : grade.text}</span>
        </span>
      </button>
    </div>
  </main>
}