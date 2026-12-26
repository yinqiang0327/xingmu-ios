// 开机鉴权：和 TV 端同一套（/api/auto 自动开户 → /api/gate 查状态 → 四种遮挡）。
// 没有账号的机器第一次打开会自动开一个试用号，之后所有播放都受账号状态约束。
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  AccountError, autoBind, changePassword, gate, login as apiLogin, logout as apiLogout, pulse,
  register as apiRegister, savedToken, type Account, type GateCode,
} from './account'
import { StarMark } from './brand/StarMark'
import { AccountField } from './brand/AccountField'
import { Splash } from './Splash'
import { t } from '../contract/copy'

export interface AuthValue {
  ready: boolean
  account: Account | null
  blocked: GateCode
  message: string
  limits?: { devices: number; streams: number }
  linePicker: boolean
  login: (user: string, pass: string, code?: string) => Promise<void>
  register: (user: string, pass: string) => Promise<void>
  changePassword: (pass: string) => Promise<void>
  signOut: () => void
  refresh: () => void
}

const AuthContext = createContext<AuthValue | null>(null)

export function useAuth(): AuthValue {
  const value = useContext(AuthContext)
  if (!value) throw new Error('AuthProvider missing')
  return value
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  const [account, setAccount] = useState<Account | null>(null)
  const [blocked, setBlocked] = useState<GateCode>('')
  const [message, setMessage] = useState('')
  const [limits, setLimits] = useState<{ devices: number; streams: number } | undefined>()
  const [linePicker, setLinePicker] = useState(false)
  const [tick, setTick] = useState(0)
  const busy = useRef(false)

  // 开机：没 token 就先 /api/auto 开一个，然后 /api/gate 查一次
  useEffect(() => {
    let dead = false
    if (busy.current) return
    busy.current = true
    ;(async () => {
      try {
        if (!savedToken()) {
          try { await autoBind() } catch (cause) {
            if (!dead) {
              setBlocked('offline')
              setMessage(cause instanceof Error ? cause.message : '网络不通，检查一下网络再试')
              setReady(true)
            }
            return
          }
        }
        const result = await gate()
        if (dead) return
        if (result.account) setAccount(result.account)
        setLimits(result.limits)
        if (result.ok) { setBlocked(''); setMessage(''); setReady(true); return }
        // 登录失效（被后台删号/换设备）——重开一次自动开户再试
        if (result.code === 'nologin' && savedToken()) {
          apiLogout()
          try { await autoBind() } catch { /* ignore */ }
          const again = await gate()
          if (dead) return
          if (again.account) setAccount(again.account)
          setLimits(again.limits)
          setBlocked(again.ok ? '' : again.code || 'nologin')
          setMessage(again.msg)
          setReady(true)
          return
        }
        setBlocked(result.code || 'nologin')
        setMessage(result.msg)
        setReady(true)
      } finally {
        busy.current = false
      }
    })()
    return () => { dead = true }
  }, [tick])

  // 心跳：每 10 分钟问一次（后台停用/改短到期，客户端 10 分钟内就能反映）
  useEffect(() => {
    if (blocked) return
    const timer = setInterval(() => {
      pulse('web-heartbeat', false).then(result => {
        if (result.code === 'disabled') { setBlocked('disabled'); setMessage('这个账号已被停用') }
        else if (result.code === 'expired') { setBlocked('expired'); setMessage('会员已到期') }
        else if (result.code === 'nologin') { setBlocked('nologin'); setMessage('登录已失效，请重新登录') }
        else if (result.code === 'kicked') { setBlocked('kicked'); setMessage('这个账号刚在另一台设备登录，这台被顶掉了。') }
        else {
          if (result.limits) setLimits(result.limits)
          setLinePicker(result.lp === 1)
        }
      }).catch(() => { /* 心跳失败不打扰用户 */ })
    }, 10 * 60 * 1000)
    return () => clearInterval(timer)
  }, [blocked])

  const afterAuth = useCallback(async () => {
    const result = await gate()
    setAccount(result.account)
    setLimits(result.limits)
    setBlocked(result.ok ? '' : result.code || 'nologin')
    setMessage(result.msg)
  }, [])

  return <AuthContext.Provider value={{
    ready, account, blocked, message, limits, linePicker,
    login: async (user: string, pass: string, code?: string) => {
      try { await apiLogin(user, pass, code) } catch (cause) {
        throw cause instanceof AccountError ? cause : new AccountError('登录失败，稍后再试', 0)
      }
      await afterAuth()
    },
    register: async (user, pass) => {
      try { await apiRegister(user, pass) } catch (cause) {
        throw cause instanceof AccountError ? cause : new AccountError('注册失败，稍后再试', 0)
      }
      await afterAuth()
    },
    changePassword: async pass => { setAccount(await changePassword(pass)) },
    signOut: () => { apiLogout(); setAccount(null); setBlocked('nologin'); setMessage('已退出登录') },
    refresh: () => setTick(value => value + 1),
  }}>{children}</AuthContext.Provider>
}

/* 整屏遮挡：和 TV 的 gateAccount() 一致，四种理由给不同话术 */
export function AuthCover() {
  const auth = useAuth()
  const [mode, setMode] = useState<'login' | ''>('')
  const [user, setUser] = useState('')
  const [pass, setPass] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)

  const copy = (() => {
    if (auth.blocked === 'expired') {
      const keep = auth.account?.keepDays ?? 7
      const left = auth.account?.keepLeftDays
      const keepText = left != null && left > 0 ? `收藏和历史还保留 ${left} 天，续费后原样回来。` : `收藏和历史到期后保留 ${keep} 天，别拖太久。`
      return { title: '会员已到期', desc: `续费后就能继续看了。${keepText}卡密可以找客服要，也可以在「我的」里兑换。` }
    }
    if (auth.blocked === 'disabled') return { title: '这个账号已停用', desc: auth.message || '如需恢复，请联系客服。' }
    if (auth.blocked === 'kicked') return { title: '账号已在另一台设备登录', desc: auth.message || '这个账号刚在另一台设备登录，这台被顶掉了。想在这台继续看，点「重新登录」就行。' }
    if (auth.blocked === 'device') return { title: '这台设备不能播放', desc: auth.message || '登录设备数已满，可以在「我的」里解绑不用的设备，或者联系客服。' }
    if (auth.blocked === 'offline') return { title: '网络连不上', desc: '这台设备还没连上服务器。换个网络（比如手机热点）再点重试；一直不行就联系客服。' }
    return { title: '账号还没就绪', desc: '这台设备会自动生成账号，稍等一下再试；也可以输入已有账号的密码登录。' }
  })()
  // 永久卡没有「升级」这回事，被顶号时只留「重新登录 / 找客服」
  const canUpgrade = !auth.account?.permanent

  const submit = async () => {
    setError('')
    setPending(true)
    try {
      await auth.login(user.trim(), pass, code.trim())
      setMode('')
      setPass('')
      setCode('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作失败，稍后再试')
    } finally { setPending(false) }
  }

  return <div className="auth-cover" role="dialog" aria-modal="true">
    <div className="auth-cover__card">
      <div className="auth-cover__brand"><StarMark className="auth-cover__mark" /><span>{t.app.name}</span></div>
      <h2 className="auth-cover__title">{mode ? '登录账号' : copy.title}</h2>
      {!mode && <p className="auth-cover__desc">{copy.desc}</p>}
      {mode
        ? <>
          <label className="auth-cover__field"><span>账号</span>
            <AccountField value={user} onChange={setUser} autoFocus /></label>
          <p className="auth-cover__hint">前面的「星幕」是固定的，不用自己打；老的 6 位纯数字号直接填数字。</p>
          <label className="auth-cover__field"><span>密码</span>
            <input type="password" value={pass} onChange={event => setPass(event.target.value)} placeholder="默认 123456，改过就填新密码" /></label>
          <label className="auth-cover__field"><span>登录码（只有第一次在这台设备登录才要）</span>
            <input inputMode="numeric" value={code} onChange={event => setCode(event.target.value)} placeholder="6 位数字，没要就留空" /></label>
          <p className="auth-cover__hint">要登录码时：在已经登录的那台设备（比如电视）上打开「我的 → 我的账号 → 换个设备登录 → 生成登录码」，拿到 6 位数字填上面的框，5 分钟内有效、只能用一次。</p>
          {error && <p className="auth-cover__error">{error}</p>}
          <div className="auth-cover__row">
            <button className="btn btn--ghost" onClick={() => { setMode(''); setError('') }}>返回</button>
            <button className="btn" disabled={pending || !user.trim() || pass.length < 6} onClick={submit}>{pending ? '处理中…' : '登录'}</button>
          </div>
        </>
        : <div className="auth-cover__row">
          {auth.blocked === 'kicked' || auth.blocked === 'device'
            ? <button className="btn" onClick={() => { setMode('login'); setError('') }}>重新登录</button>
            : <button className="btn" onClick={() => auth.refresh()}>重试</button>}
          {auth.blocked !== 'offline' && (auth.blocked === 'kicked' || auth.blocked === 'device'
            ? (canUpgrade ? <button className="btn btn--ghost" onClick={() => { location.hash = '#/me' }}>升级会员</button> : null)
            : <button className="btn btn--ghost" onClick={() => { setMode('login'); setError('') }}>用账号登录</button>)}
        </div>}
    </div>
  </div>
}

export function AuthGate({ children }: { children: ReactNode }) {
  const auth = useAuth()
  // 启动页：和 TV 一样约 1.2 秒；鉴权比这快就等满，比这慢就等鉴权回来，再淡出
  const [minDone, setMinDone] = useState(false)
  const [gone, setGone] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setMinDone(true), 1200)
    return () => clearTimeout(timer)
  }, [])
  const leaving = minDone && auth.ready
  useEffect(() => {
    if (!leaving) return
    const timer = setTimeout(() => setGone(true), 320)
    return () => clearTimeout(timer)
  }, [leaving])
  if (!gone) return <Splash leaving={leaving} />
  if (auth.blocked) return <AuthCover />
  return <>{children}</>
}