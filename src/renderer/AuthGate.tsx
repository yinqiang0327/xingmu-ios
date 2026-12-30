// 开机鉴权 + 被顶号门禁：和 TV 端同一套状态机（gateState 六态 + web 离线态）。
// 单一 gateState 驱动整屏遮挡；会员卡 / 登录都在遮挡之上再叠一层浮层，取消只回遮挡、不撤遮挡。
// 没有账号的机器第一次打开会自动开一个试用号，之后所有播放都受账号状态约束。
import {
  createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import {
  AccountError, autoBind, changePassword, login as apiLogin, logout as apiLogout, pulse, reclaim as apiReclaim,
  register as apiRegister, savedAccount, savedToken, syncUserScope, type Account, type GateResult,
} from './account'
import {
  ensureGate, getGateState, getLastGate, reportGateResult, subscribeGate, useGateState,
  type GateState,
} from './gate-guard'
import { StarMark } from './brand/StarMark'
import { AccountField } from './brand/AccountField'
import { Splash } from './Splash'
import { MemberPanel } from './MemberPanel'
import { useSupport } from './support'
import { useConfirm, useNotify } from './state'
import { resetRemoteState, syncFromCloud } from './remote-state'
import { useBackHandler, useRoute } from './router'
import { Icon } from './components'
import { deviceDisplayName } from './account-format'
import { t } from '../contract/copy'

export type GatePanelKind = '' | 'login' | 'member'

export interface AuthValue {
  ready: boolean
  account: Account | null
  /** 单一门禁状态：ok / kicked / expired / disabled / device / nologin / offline */
  gateState: GateState
  message: string
  limits?: { devices: number; streams: number }
  linePicker: boolean
  /** 遮挡之上的浮层：登录 / 会员卡（账号页设备卡也能唤起） */
  panel: GatePanelKind
  openPanel: (panel: Exclude<GatePanelKind, ''>) => void
  closePanel: () => void
  login: (user: string, pass: string, code?: string) => Promise<GateResult>
  /** 被顶号后点「重新登录」：先免密顶回来，只有密码改过才弹账号密码表单 */
  retryLogin: () => Promise<void>
  register: (user: string, pass: string) => Promise<GateResult>
  changePassword: (pass: string) => Promise<void>
  /** 返回是否真的退出（用户在二次确认里取消时为 false），供「我的」页同步本地账号快照。 */
  signOut: () => Promise<boolean>
  refresh: () => void
}

const AuthContext = createContext<AuthValue | null>(null)

export function useAuth(): AuthValue {
  const value = useContext(AuthContext)
  if (!value) throw new Error('AuthProvider missing')
  return value
}

/** 六态文案逐字照实施规范第二节；expired 的保留天数沿用账号上的 keepDays/keepLeftDays。 */
/**
 * hint：服务端原话（gate / auto 的 msg）。席位不够停在登录页时，把那句「已用 x/y 席…」原样给用户看，
 * 而不是只给一句固定引导语 —— 否则用户不知道为什么这台机器不自动登录。
 */
export function gateCopy(state: GateState, account: Account | null, hint = ''): { title: string; desc: string } {
  switch (state) {
    case 'expired': {
      const keep = account?.keepDays ?? 7
      const left = account?.keepLeftDays
      const keepText = left != null && left > 0
        ? `收藏和历史还保留 ${left} 天，续费后原样回来。`
        : `收藏和历史到期后保留 ${keep} 天，别拖太久。`
      return { title: '会员已到期', desc: `续费后就能继续看。${keepText}` }
    }
    case 'disabled':
      return { title: '此账号不可用', desc: '请联系客服' }
    case 'kicked':
      return {
        title: '账号已在另一台设备登录',
        desc: '这个账号刚在另一台设备登录。想在这台继续看，点「重新登录」就好。',
      }
    case 'device':
      return { title: '这台设备已绑定其它账号', desc: '一个设备只能绑一个账号，要换号请重新登录（需登录码）' }
    case 'nologin':
      return {
        title: '需要登录',
        desc: hint.includes('席')
          ? `${hint}登录后就能继续看，收藏和历史会跟账号一起回来。`
          : '登录后才能播放，收藏和历史会跟账号一起回来。',
      }
    case 'offline':
      return { title: '网络连不上', desc: '这台设备还没连上服务器。换个网络（比如手机热点）再点重试；一直不行就联系客服。' }
    default:
      return { title: '账号还没就绪', desc: '这台设备会自动生成账号，稍等一下再试；也可以输入已有账号的密码登录。' }
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const gateState = useGateState()
  const [ready, setReady] = useState(false)
  const [account, setAccount] = useState<Account | null>(null)
  const [message, setMessage] = useState('')
  const [limits, setLimits] = useState<{ devices: number; streams: number } | undefined>()
  const [linePicker, setLinePicker] = useState(false)
  const [panel, setPanel] = useState<GatePanelKind>('')
  const [tick, setTick] = useState(0)
  const busy = useRef(false)
  const notify = useNotify()
  const confirm = useConfirm()
  const gateStateRef = useRef(gateState)
  gateStateRef.current = gateState

  const applyResult = useCallback((result: GateResult | null) => {
    if (!result) return
    if (result.account) setAccount(result.account)
    setLimits(result.limits)
    setMessage(result.msg ?? '')
  }, [])

  /**
   * 门禁结果与收藏/历史作用域对账（契约 §3.4）：
   * - ok：确保停在该账号作用域（覆盖开机/自动开户/登录回流）；
   * - nologin 且本地已无 token：回游客作用域，计数归零；
   * - kicked / device / expired / disabled / offline：保持当前账号作用域，数据仍属该账号，不清空。
   */
  const reconcileScope = useCallback((result: GateResult | null) => {
    if (!result) return
    if (result.ok && result.account?.user) {
      void syncUserScope(result.account.user)
    } else if (result.code === 'nologin' && !savedToken()) {
      void syncUserScope('')
    }
  }, [])

  // gate-guard 是单一数据源：ensureGate / 心跳复核 / 登录复核都从这里回流账号与限额。
  useEffect(() => subscribeGate(() => {
    const result = getLastGate()
    applyResult(result)
    reconcileScope(result)
  }), [applyResult, reconcileScope])

  // 开机：没 token 就先 /api/auto 开一个，然后 /api/gate 查一次
  useEffect(() => {
    let dead = false
    if (busy.current) return
    busy.current = true
    ;(async () => {
      try {
        // 契约 §3.1：读到第一份计数前，先把本地收藏/历史切到「当前账号」那一份，别拿上个号的数据去和云端合并
        await syncUserScope(savedAccount()).catch(() => {})
        if (!savedToken()) {
          try {
            const bound = await autoBind()
            // 自动开户/认回账号成功：切到新账号作用域，并用返回的 UserState 覆盖 UI（契约 §3.2）
            if (bound.account?.user) await syncUserScope(bound.account.user).catch(() => {})
          } catch (cause) {
            if (!dead) {
              // 主动退出过的设备：服务端拒绝自动开户（need=login），应停在登录页，
              // 不能报「网络连不上」，更不能自己再建一个新免费号。
              const needLogin = cause instanceof AccountError && cause.need === 'login'
              // 无 token 即游客作用域：退出/开户失败后计数必须归零（契约 §3.3/§3.4）
              await syncUserScope('').catch(() => {})
              reportGateResult({
                ok: false, code: needLogin ? 'nologin' : 'offline',
                msg: cause instanceof Error ? cause.message : '网络不通，检查一下网络再试',
                account: null,
              })
              setReady(true)
            }
            return
          }
        }
        let result = await ensureGate({ force: true })
        if (dead) return
        // 登录失效（被后台删号/换设备）——重开一次自动开户再试
        if (result.code === 'nologin' && savedToken()) {
          apiLogout()
          try {
            const bound = await autoBind()
            if (bound.account?.user) await syncUserScope(bound.account.user).catch(() => {})
            else await syncUserScope('').catch(() => {})
          } catch {
            await syncUserScope('').catch(() => {})
          }
          result = await ensureGate({ force: true })
          if (dead) return
        }
        applyResult(result)
        setReady(true)
      } finally {
        busy.current = false
      }
    })()
    return () => { dead = true }
  }, [tick, applyResult])

  // 交互级入口守卫：榜单内部 board tab、板块筛选 chips 等不改 hash 的切换，
  // 路由守卫覆盖不到；在捕获阶段统一补一次 ensureGate（60s 缓存，最多每分钟一次请求）。
  // 已是非 ok 时不发请求（非 ok 不缓存，避免每次点击都打服务端），复核交给 60s 心跳。
  useEffect(() => {
    const touch = () => {
      if (getGateState() !== 'ok') return
      void ensureGate()
    }
    document.addEventListener('pointerdown', touch, true)
    document.addEventListener('keydown', touch, true)
    return () => {
      document.removeEventListener('pointerdown', touch, true)
      document.removeEventListener('keydown', touch, true)
    }
  }, [])

  // 心跳：每 60 秒一次（/api/pulse 很轻），被顶号 1 分钟内发现。
  // 播放中的 2 分钟会话续期在 play-session.ts，不受这里影响。
  useEffect(() => {
    const timer = setInterval(() => {
      pulse('web-heartbeat', false).then(result => {
        const code = result.code
        if (code === 'kicked' || code === 'device' || code === 'disabled'
          || code === 'expired' || code === 'nologin') {
          // pulse 只给状态码，拉一次完整 /api/gate 拿账号/保留天数/文案并驱动遮挡
          void ensureGate({ force: true })
        } else if (!code) {
          if (result.limits) setLimits(result.limits)
          setLinePicker(result.lp === 1)
          // pulse 正常但本地还挡着（例如另一台掉线后服务端恢复）：立刻复核撤遮挡
          if (gateStateRef.current !== 'ok') void ensureGate({ force: true })
        }
      }).catch(() => { /* 心跳失败不打扰用户 */ })
    }, 60 * 1000)
    return () => clearInterval(timer)
  }, [])

  const login = useCallback(async (user: string, pass: string, code?: string): Promise<GateResult> => {
    let body: Awaited<ReturnType<typeof apiLogin>>
    try { body = await apiLogin(user, pass, code) } catch (cause) {
      throw cause instanceof AccountError ? cause : new AccountError('登录失败，稍后再试', 0)
    }
    const kicked = body.kicked
    // A 端（顶人的这台）：只在真的顶掉了设备时才提示一句，不弹遮挡、不用"被顶"这种被动措辞；
    // 没顶掉任何人就完全静默。
    if (kicked && (kicked.model || kicked.tail)) {
      // A 端（顶人的那台）：只在服务端确认顶掉了设备时提示一次，固定 3 秒后自动消失；设备名统一格式
      const name = deviceDisplayName(kicked.model, kicked.deviceId)
      notify(`已在这台登录，${name || '另一台设备'}已自动退出`, undefined, 3000)
    }
    // 换了账号：先把本地收藏/历史切到这个账号自己的那份（用服务端规范账号名），再并云端。
    // syncUserScope 会把该作用域的 UserState 推给 UserProvider 直接覆盖计数（契约 §3.2/§4）。
    await syncUserScope(body.account?.user || user).catch(() => {})
    // 清掉上一账号的云端 revision/防抖推送，否则第一次推送会和别人（或自己另一台）的 revision 撞、被整份覆盖。
    resetRemoteState()
    void syncFromCloud()
    // 登录成功后立刻复核 gate；ok 才允许撤遮挡（由 gateState 驱动）。
    return ensureGate({ force: true })
  }, [notify])

  const register = useCallback(async (user: string, pass: string): Promise<GateResult> => {
    let body: Awaited<ReturnType<typeof apiRegister>>
    try { body = await apiRegister(user, pass) } catch (cause) {
      throw cause instanceof AccountError ? cause : new AccountError('注册失败，稍后再试', 0)
    }
    // 注册即自动登录：同样切到新账号作用域，再并云端（契约 §3.2）
    await syncUserScope(body.account?.user || user).catch(() => {})
    resetRemoteState()
    void syncFromCloud()
    return ensureGate({ force: true })
  }, [])

  /** 被顶号遮挡的「重新登录」：默认免密顶回来（顶掉最久没活跃的那台），
   *  只有服务端说密码改过（need=password）才回到账号密码表单。 */
  const retryLogin = useCallback(async () => {
    try {
      const res = await apiReclaim()
      if (res.kicked && (res.kicked.model || res.kicked.tail)) {
        const name = deviceDisplayName(res.kicked.model, res.kicked.deviceId)
        notify(`已在这台登录，${name || '另一台设备'}已自动退出`, undefined, 3000)
      }
      await syncUserScope(res.account?.user || savedAccount()).catch(() => {})
      resetRemoteState()
      void syncFromCloud()
      const gate = await ensureGate({ force: true })
      if (gate.code) notify(gate.msg || '登录没有成功，稍后再试')
    } catch (cause) {
      const error = cause instanceof AccountError ? cause : new AccountError('网络不通，稍后再试', 0)
      if (error.need === 'password') {
        notify('密码已修改，请重新输入账号密码', undefined, 3000)
        setPanel('login')
        return
      }
      notify(error.message || '登录失败，稍后再试')
    }
  }, [notify])

  const openPanel = useCallback((next: Exclude<GatePanelKind, ''>) => setPanel(next), [])
  const closePanel = useCallback(() => setPanel(''), [])

  return <AuthContext.Provider value={{
    ready, account, gateState, message, limits, linePicker,
    panel, openPanel, closePanel,
    login, retryLogin, register,
    changePassword: async pass => { setAccount(await changePassword(pass)) },
    signOut: async () => {
      // 退出后必须重新输账号登录（服务端会把这台设备释放掉），误点代价高 → 二次确认
      if (!await confirm({ title: '退出登录？', desc: '退出后需要重新输入账号登录，确定退出？', confirm: '退出登录', cancel: '取消' })) return false
      apiLogout()
      // 契约 §3.3：退出登录后切回游客作用域，「我的」计数立即归 0、首页无继续观看
      await syncUserScope('').catch(() => {})
      resetRemoteState()
      setAccount(null)
      setLimits(undefined)
      setLinePicker(false)
      setPanel('')
      // 显式退出允许覆盖被顶态：强制落 nologin 遮挡，再用 /api/gate 复核，避免退出瞬间闪回内容。
      reportGateResult({ ok: false, code: 'nologin', msg: '已退出登录', account: null }, { force: true })
      void ensureGate({ force: true })
      return true
    },
    refresh: () => { void ensureGate({ force: true }); setTick(value => value + 1) },
  }}>{children}</AuthContext.Provider>
}

/* ---------------- 遮挡之上的浮层：登录 / 会员卡（z 序高于 AuthCover） ---------------- */

function GateLoginForm({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const auth = useAuth()
  const notify = useNotify()
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [user, setUser] = useState('')
  const [pass, setPass] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)

  useEffect(() => {
    setMode('login'); setError(''); setPass(''); setCode(''); setUser('')
  }, [auth.panel])

  const submit = async (registering: boolean) => {
    setError('')
    setPending(true)
    try {
      if (registering) await auth.register(user.trim(), pass)
      else await auth.login(user.trim(), pass, code.trim())
      // 登录接口成功：先关浮层，gate 已在 login/register 内复核；ok 才撤遮挡，
      // 若仍是 device/kicked，遮挡或账号页设备卡会按新状态继续展示。
      onDone()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作失败，稍后再试')
    } finally {
      setPending(false)
    }
  }

  return <>
    <label className="auth-cover__field"><span>账号</span>
      <AccountField value={user} onChange={setUser} autoFocus /></label>
    <label className="auth-cover__field"><span>密码</span>
      <input type="password" value={pass} autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
        onChange={event => setPass(event.target.value)} placeholder="默认 123456，改过就填新密码" /></label>
    {mode === 'login' && <label className="auth-cover__field"><span>登录码（只有第一次在这台设备登录才要）</span>
      <input inputMode="numeric" value={code} onChange={event => setCode(event.target.value)} placeholder="没要就留空" /></label>}
    {mode === 'login' && <p className="auth-cover__hint">需要登录码时：在已经登录的那台设备（比如电视）上打开「我的 → 我的账号 → 换个设备登录 → 生成登录码」，填到上面的框里，5 分钟内有效、只能用一次。</p>}
    {error && <p className="auth-cover__error" role="alert">{error}</p>}
    <div className="auth-cover__row">
      <button type="button" className="btn btn--ghost" onClick={onCancel}>返回</button>
      <button type="button" className="btn btn--primary" disabled={pending || !user.trim() || pass.length < 6}
        onClick={() => void submit(mode === 'register')}>{pending ? '处理中…' : mode === 'login' ? '登录' : '注册并登录'}</button>
    </div>
    <button type="button" className="me-link gate-layer__switch"
      onClick={() => { setMode(current => current === 'login' ? 'register' : 'login'); setError('') }}>
      {mode === 'login' ? '没有账号？注册一个' : '已有账号？返回登录'}
    </button>
  </>
}

/** 全局浮层宿主：遮挡内换面板 + 账号页设备卡唤起，都走这里。 */
export function GatePanelLayer() {
  const auth = useAuth()
  const open = auth.panel !== ''
  // 浮层打开时返回键先关浮层（后注册的 handler 先执行），不穿透到遮挡。
  useBackHandler(open, () => auth.closePanel())
  if (!auth.panel) return null
  return createPortal(
    <div className="gate-layer" role="dialog" aria-modal="true"
      aria-label={auth.panel === 'member' ? '开通 / 升级 SVIP' : '登录账号'}>
      <div className="gate-layer__card">
        <header className="gate-layer__head">
          <b>{auth.panel === 'member' ? '开通 / 升级 SVIP' : '登录账号'}</b>
          <button type="button" className="icon-btn" aria-label="关闭" onClick={auth.closePanel}><Icon name="close" size="sm" /></button>
        </header>
        {auth.panel === 'member'
          ? <MemberPanel onClose={auth.closePanel} onDone={() => { auth.closePanel(); void ensureGate({ force: true }) }} />
          : <GateLoginForm onDone={auth.closePanel} onCancel={auth.closePanel} />}
      </div>
    </div>,
    document.body,
  )
}

/* ---------------- 整屏遮挡：六态话术 + 常驻主按钮 ---------------- */

export function AuthCover() {
  const auth = useAuth()
  const support = useSupport()
  const primaryRef = useRef<HTMLButtonElement>(null)
  const state = auth.gateState
  const copy = gateCopy(state, auth.account, auth.message)
  // 永久卡：kicked 遮挡不显示「升级会员」
  const canUpgrade = !auth.account?.permanent

  // 主按钮默认焦点；gateState 切换（如 kicked → device）后重新聚焦。
  useLayoutEffect(() => {
    if (auth.panel) return
    const timer = setTimeout(() => primaryRef.current?.focus(), 60)
    return () => clearTimeout(timer)
  }, [state, auth.panel])

  // 遮挡不可被返回键 / 取消 / 点击外部关掉；出口只有按钮。
  useBackHandler(true, () => { /* 吞掉返回键 */ })

  const primary = (() => {
    if (state === 'kicked' || state === 'device') {
      // 「重新登录」无条件渲染：不依赖 permanent、不依赖次按钮、不被 z 序吞掉。
      return <button ref={primaryRef} type="button" className="btn btn--primary"
        onClick={() => void auth.retryLogin()}>重新登录</button>
    }
    if (state === 'expired') {
      return <button ref={primaryRef} type="button" className="btn btn--primary"
        onClick={() => auth.openPanel('member')}>续费 / 升级</button>
    }
    if (state === 'nologin') {
      return <button ref={primaryRef} type="button" className="btn btn--primary"
        onClick={() => auth.openPanel('login')}>登录 / 注册</button>
    }
    if (state === 'offline') {
      return <button ref={primaryRef} type="button" className="btn btn--primary"
        onClick={() => auth.refresh()}>重试</button>
    }
    return null
  })()

  const secondary = (() => {
    if (state === 'kicked' && canUpgrade) {
      return <button type="button" className="btn btn--ghost"
        onClick={() => auth.openPanel('member')}>升级会员</button>
    }
    return null
  })()

  return <div className="auth-cover" role="dialog" aria-modal="true" aria-labelledby="auth-cover-title"
    inert={auth.panel ? true : undefined}>
    <div className="auth-cover__card">
      <div className="auth-cover__brand"><StarMark className="auth-cover__mark" /><span>{t.app.name}</span></div>
      <h2 id="auth-cover-title" className="auth-cover__title">{copy.title}</h2>
      <p className="auth-cover__desc">{copy.desc}</p>

      {state === 'disabled' ? (
        <div className="auth-cover__kefu">
          {support?.qr
            ? <img className="auth-cover__qr" src={support.qr} alt="客服二维码" />
            : <div className="auth-cover__qr auth-cover__qr--empty">客服二维码</div>}
          <p className="auth-cover__kefu-name">
            请联系客服{support?.name ? `「${support.name}」` : '「小星」'}
          </p>
          {support && <p className="auth-cover__kefu-tip">{support.type === 'wx' ? '微信扫一扫加客服' : '微信扫码关注公众号'}</p>}
        </div>
      ) : (
        <div className="auth-cover__row">
          {primary}
          {secondary}
        </div>
      )}
      {/* 退出入口：只复用既有 signOut（清本地登录态并走既有 /api/logout 释放），不新增任何鉴权/网络逻辑。 */}
      <button type="button" className="auth-cover__exit" onClick={() => { void auth.signOut() }}>退出登录</button>
    </div>
  </div>
}

/** 「我的」页顶部的轻提示条：账号页（我的）不挂整屏遮挡，但要让被顶状态可见可操作。
 *  /me/account 的设备卡已有专门的被顶区块，这里不重复显示。 */
export function GateNotice() {
  const auth = useAuth()
  const route = useRoute()
  if (route.path === '/me/account') return null
  if (auth.gateState === 'ok') return null
  const copy = gateCopy(auth.gateState, auth.account, auth.message)
  const kick = auth.gateState === 'kicked' || auth.gateState === 'device'
  return <div className={`gate-notice gate-notice--${auth.gateState}`} role="alert">
    <div className="gate-notice__text">
      <b>{auth.gateState === 'kicked' ? '这台设备已被顶，需重新登录' : copy.title}</b>
      <p>{auth.gateState === 'kicked' ? '账号刚在另一台设备登录，点右侧按钮重新登录即可拿回这台。' : copy.desc}</p>
    </div>
    {kick && <button type="button" className="me-btn gate-notice__btn" onClick={() => void auth.retryLogin()}>重新登录</button>}
    {auth.gateState === 'expired'
      && <button type="button" className="me-btn gate-notice__btn" onClick={() => auth.openPanel('member')}>续费 / 升级</button>}
  </div>
}

export function AuthGate({ children }: { children: ReactNode }) {
  const auth = useAuth()
  const route = useRoute()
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
  // 账号页（我的）不挡整屏：设备卡 / 提示条自己承载被顶状态与重新登录入口。
  const onAccountPage = route.path.startsWith('/me')
  const blocked = auth.gateState !== 'ok'
  return <>
    {blocked && !onAccountPage && <AuthCover />}
    {children}
    <GatePanelLayer />
  </>
}
