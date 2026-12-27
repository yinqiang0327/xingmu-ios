// 账号客户端：接自家服务端（与 TV 端同一套账号、同一张卡密）。
// TV 端走后端 /api/login、/api/me、/api/activate，这里保持同一契约，只把设备码换成网页本地生成的稳定 ID。
import { useEffect, useState } from 'react'

const DEFAULT_BASE = 'https://tv.admin.zeidaijin.com'
// 调试用：可在 localStorage 里把账号接口指向本地代理（xingmu.account.base）
export function apiBase(): string {
  try { return localStorage.getItem('xingmu.account.base') || DEFAULT_BASE } catch { return DEFAULT_BASE }
}

const BASE = apiBase()
const TOKEN_KEY = 'xingmu.account.token'
const DEVICE_KEY = 'xingmu.account.device'

// 会员卡：后台四张卡（免费 / 月 / 年 / 永久），席位一个数字同时管设备数与同时播放数
export interface Card {
  key: string
  kind: 'free' | 'month' | 'year' | 'forever' | string
  name: string
  unit?: string
  days: number
  bonusDays: number
  price: number
  origPrice: number
  priceLabel: string
  seats: number
  platforms: string[]
  badges: { text: string; style?: string }[]
  promo: string
  promoEndAt: string
  promoDaysLeft: number
  perks: string[]
  sort?: number
  enabled?: boolean
}

export interface Account {
  id: string
  user: string
  nickname: string
  avatar: string
  permanent: boolean
  expireAt: number
  daysLeft: number
  expired: boolean
  status: 'active' | 'disabled'
  disabledReason?: string
  deviceId?: string
  maxDevices?: number
  seats?: number
  card?: Card
  cardKind?: string
  cardEndAt?: number
  createdAt?: number
  /** 这个账号名下的设备（服务端 devices[]）：deviceId + 型号 + 最后活跃 */
  devices?: { deviceId: string; model?: string; lastSeen?: number }[]
  /** 最近一次被顶掉的设备码（服务端记录） */
  kickedDevice?: string
  /** 会员到期后收藏/历史还能保留的天数（服务端 keepDays，默认 7） */
  keepDays?: number
  /** 上述保留期还剩几天 */
  keepLeftDays?: number
}

export class AccountError extends Error {
  code: number
  /** 服务端要求的下一步动作，目前只有 'loginCode'（新设备要一次性登录码） */
  need: string
  constructor(message: string, code: number, need = '') {
    super(message)
    this.code = code
    this.need = need
  }
}

function readDevice(): string {
  let id = ''
  try { id = localStorage.getItem(DEVICE_KEY) ?? '' } catch { /* 隐私模式 */ }
  if (!id) {
    const rand = Math.random().toString(36).slice(2, 10) + Date.now().toString(36)
    id = `web-${rand}`
    try { localStorage.setItem(DEVICE_KEY, id) } catch { /* ignore */ }
  }
  return id
}

export const deviceCode = readDevice()

export function savedToken(): string {
  try { return localStorage.getItem(TOKEN_KEY) ?? '' } catch { return '' }
}

export function saveToken(token: string) {
  try { token ? localStorage.setItem(TOKEN_KEY, token) : localStorage.removeItem(TOKEN_KEY) } catch { /* ignore */ }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(BASE + path, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    })
  } catch {
    throw new AccountError('网络不通，检查一下网络再试', 0)
  }
  let body: Record<string, unknown> | null = null
  try { body = await response.json() as Record<string, unknown> } catch { body = null }
  const code = Number(body?.code ?? response.status)
  if (!body || code !== 0) {
    throw new AccountError(String(body?.msg || `请求失败（${response.status}）`), code || response.status, String(body?.need || ''))
  }
  return body as T
}

/** 这次登录顶掉了谁（服务端只在这一台真的顶掉别人时返回，没顶就是 null） */
export interface KickedInfo { deviceId: string; model: string; tail: string }

export async function login(user: string, pass: string, code = ''): Promise<{ token: string; account: Account; kicked?: KickedInfo | null }> {
  const body = await call<{ token: string; account: Account; kicked?: KickedInfo | null }>('/api/login', {
    method: 'POST',
    body: JSON.stringify({ user, pass, code, deviceId: deviceCode, model: 'web' }),
  })
  saveToken(body.token)
  return body
}

/** 在已登录的设备上取一个 6 位一次性登录码（给另一台设备登录用） */
export async function requestLoginCode(): Promise<{ code: string; expiresAt: number }> {
  const token = savedToken()
  const body = await call<{ loginCode: string; expiresAt: number }>('/api/login/code', {
    method: 'POST',
    body: JSON.stringify({ token }),
  })
  return { code: body.loginCode, expiresAt: body.expiresAt }
}

export async function fetchMe(token = savedToken()): Promise<Account> {
  const body = await call<{ account: Account }>(`/api/me?token=${encodeURIComponent(token)}`)
  return body.account
}

export async function activate(code: string): Promise<Account> {
  const token = savedToken()
  await call('/api/activate', {
    method: 'POST',
    body: JSON.stringify({ code, deviceId: deviceCode, model: 'web', token }),
  })
  return fetchMe(token)
}

// 待审核订单：扫码下单后后台确认收款，一键出卡密开卡
export interface Order {
  id: string
  plan: string
  planName: string
  days: number
  price: number
  status: string
  createdAt: number
  cardCode?: string
  /** 付款方式：qr 扫码 / card 卡密（卡密与后补的订单金额是 0，界面显示「卡密」不显示 ¥0） */
  pay?: string
  /** 这笔订单对应卡的到期时间（0 = 永久或未知） */
  expireAt?: number
}

export async function createOrder(plan: string): Promise<{ order: Order; repeat?: boolean }> {
  // 带上设备码：审批通过后服务端凭它把设备绑回账号，端上重开即可免密恢复登录态
  const body = await call<{ order: Order; repeat?: boolean }>('/api/order', {
    method: 'POST',
    body: JSON.stringify({ token: savedToken(), plan, deviceId: deviceCode, model: 'web' }),
  })
  return body
}

export async function listOrders(): Promise<Order[]> {
  const body = await call<{ orders: Order[] }>(`/api/order/list?token=${encodeURIComponent(savedToken())}`)
  return body.orders ?? []
}

/* ---------------- 与 TV 完全一致的开机鉴权 ----------------
   TV 的流程：bootAccount()（没有号就 /api/auto 自动开一个）→ gateAccount()（/api/gate 查状态）
   → nologin/expired/disabled/device 四种结果整屏遮挡。这里照同一套来。 */
export async function autoBind(): Promise<{ token: string; account: Account; password?: string; created?: boolean }> {
  const body = await call<{ token: string; account: Account; password?: string; created?: boolean }>('/api/auto', {
    method: 'POST',
    body: JSON.stringify({ deviceId: deviceCode, model: 'web', bind: 1 }),
  })
  if (body.token) saveToken(body.token)
  return body
}

export async function register(user: string, pass: string): Promise<{ token: string; account: Account }> {
  const body = await call<{ token: string; account: Account }>('/api/register', {
    method: 'POST',
    body: JSON.stringify({ user, pass, deviceId: deviceCode, model: 'web' }),
  })
  if (body.token) saveToken(body.token)
  return body
}

export async function changePassword(newPass: string): Promise<Account> {
  const body = await call<{ account: Account }>('/api/password', {
    method: 'POST',
    body: JSON.stringify({ token: savedToken(), newPass }),
  })
  return body.account
}

export type GateCode = '' | 'nologin' | 'expired' | 'disabled' | 'device' | 'kicked' | 'offline'

export interface GateResult {
  ok: boolean
  code: GateCode
  msg: string
  account: Account | null
  limits?: { devices: number; streams: number }
}

export async function gate(): Promise<GateResult> {
  const token = savedToken()
  if (!token) return { ok: false, code: 'nologin', msg: '请先登录', account: null }
  // 注意：/api/gate 的 code 字段本身就是结果（nologin/expired/disabled/device），
  // 不能走 call() 的「code 必须为 0」判断，否则每种拦截都会被当成网络错误。
  let response: Response
  try {
    response = await fetch(`${BASE}/api/gate?token=${encodeURIComponent(token)}&deviceId=${encodeURIComponent(deviceCode)}`)
  } catch {
    return { ok: false, code: 'offline', msg: '网络不通，检查一下网络再试', account: null }
  }
  let body: { ok?: number; code?: string | number; msg?: string; account?: Account; limits?: { devices: number; streams: number } } | null = null
  try { body = await response.json() } catch { body = null }
  if (!body) return { ok: false, code: 'offline', msg: '服务没响应，稍后再试', account: null }
  const code = (typeof body.code === 'string' ? body.code : '') as GateCode
  return { ok: Number(body.ok) === 1, code, msg: body.msg ?? '', account: body.account ?? null, limits: body.limits }
}

/* 起播前上报一次：拿线路按钮开关 + 同时播放名额（超了返回 busy 列表给「抢占」） */
export async function pulse(sid: string, playing: boolean): Promise<{ ok: number; code?: string; lp?: number; busy?: Array<{ name?: string }>; limits?: { devices: number; streams: number }; msg?: string; keepDays?: number; keepLeftDays?: number }> {
  const token = savedToken()
  if (!token) return { ok: 0, code: 'nologin' }
  try {
    const response = await fetch(`${BASE}/api/pulse?token=${encodeURIComponent(token)}&deviceId=${encodeURIComponent(deviceCode)}&sid=${encodeURIComponent(sid)}&playing=${playing ? 1 : 0}`)
    const body = await response.json() as { ok?: number; code?: string | number; msg?: string; lp?: number; busy?: Array<{ name?: string }>; limits?: { devices: number; streams: number } }
    const code = typeof body.code === 'string' ? body.code : ''
    return { ...body, ok: Number(body.ok) || 0, code: code || undefined }
  } catch {
    return { ok: 0, code: 'offline' }
  }
}

export async function pulseTakeover(sid: string): Promise<boolean> {
  const token = savedToken()
  if (!token) return false
  try {
    await call('/api/pulse/takeover', { method: 'POST', body: JSON.stringify({ token, deviceId: deviceCode, sid }) })
    return true
  } catch { return false }
}

export function logout() {
  const token = savedToken()
  if (token) {
    // 主动退出必须同时通知服务端释放这台设备：否则 deviceBind 还挂着旧号，
    // «退出 → 换别的号登录» 会被「这台设备已绑定其它账号」挡住（线上实测卡死点）。
    try {
      fetch(`${BASE}/api/logout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, deviceId: deviceCode }),
        keepalive: true,
      }).catch(() => { /* 断网也要能退出，本地照清 */ })
    } catch { /* ignore */ }
  }
  saveToken('')
}

export type AccountPhase = 'loading' | 'guest' | 'ready' | 'error'

export interface AccountState {
  phase: AccountPhase
  account: Account | null
  error: string
  login: (user: string, pass: string, code?: string) => Promise<void>
  activate: (code: string) => Promise<void>
  logout: () => void
  reload: () => void
}

export function useAccount(): AccountState {
  const [phase, setPhase] = useState<AccountPhase>(savedToken() ? 'loading' : 'guest')
  const [account, setAccount] = useState<Account | null>(null)
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)

  useEffect(() => {
    const token = savedToken()
    if (!token) { setPhase('guest'); setAccount(null); return }
    let dead = false
    setPhase('loading')
    fetchMe(token)
      .then(next => { if (!dead) { setAccount(next); setPhase('ready'); setError('') } })
      .catch((cause: unknown) => {
        if (dead) return
        const message = cause instanceof Error ? cause.message : '登录已失效，请重新登录'
        if (cause instanceof AccountError && cause.code === 401) saveToken('')
        setError(message)
        setPhase(cause instanceof AccountError && cause.code === 401 ? 'guest' : 'error')
      })
    return () => { dead = true }
  }, [tick])

  return {
    phase, account, error,
    login: async (user, pass, code) => {
      const body = await login(user, pass, code)
      setAccount(body.account)
      setPhase('ready')
      setError('')
    },
    activate: async code => {
      const next = await activate(code)
      setAccount(next)
      setPhase('ready')
      setError('')
    },
    logout: () => { logout(); setAccount(null); setPhase('guest'); setError('') },
    reload: () => setTick(value => value + 1),
  }
}

export function daysLeftText(account: Account): string {
  if (account.permanent) return '永久'
  if (account.expired || account.daysLeft <= 0) return '已到期'
  return `剩 ${account.daysLeft} 天`
}

export function expireText(account: Account): string {
  if (account.permanent) return '永久有效'
  if (!account.expireAt) return '未开通'
  const date = new Date(account.expireAt)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} 到期`
}