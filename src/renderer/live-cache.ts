// 直播列表本地缓存 + 启动空闲预取（PC 桌面端与 web 手机端共用同一模块；
// 安卓手机壳 android/ 与 iOS 壳加载的都是 src/mobile 打出的同一份 web bundle，因此一并生效）。
//
// 缓存 key：xingmu.liveList.cache.v1（单份全局缓存，直播列表是公开内容，不按账号隔离）。
// 版本校验：服务端 /api/live/list 返回 liveVer（源池版本号 xmSource.version + 直播源清单指纹
//           + 直播体检时间的哈希）。后台刷新时带 ?v=<本地 liveVer>，版本一致服务端只回
//           几十字节的 { unchanged: 1 }；不一致才回全量并覆盖本地。
// 读取策略：直播页同步读 readLiveCache() 先渲染旧表，再 refreshLiveList() 后台校验刷新。
import { apiBase } from './account'

export interface LiveChannel {
  name: string
  url: string
  urls?: string[]
  tags?: string[]
}
export interface LiveGroup {
  name: string
  source?: string
  channels: LiveChannel[]
}
export interface LiveListPayload {
  groups: LiveGroup[]
  reordered?: number
  liveProbeAt?: number
  liveVer?: string
  xmVer?: number
  filteredOut?: number
  cachedAt?: number
}

const STORAGE_KEY = 'xingmu.liveList.cache.v1'
const PREFETCH_DELAY_MS = 2500
// 本地缓存最长保留 7 天：过期也不删，断网/服务抖动时直播页仍能先出旧表（stale-while-revalidate）
const KEEP_MS = 7 * 24 * 3600 * 1000

export interface LiveCacheEntry {
  liveVer?: string
  savedAt: number
  payload: LiveListPayload
}

export type LiveListResult =
  | { ok: true; payload: LiveListPayload; unchanged: boolean }
  | { ok: false; forbidden: boolean; offline: boolean }

let memory: LiveCacheEntry | null = null
let inflight: Promise<LiveListResult> | null = null

function readStorage(): LiveCacheEntry | null {
  if (memory) return memory
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as LiveCacheEntry
    if (!parsed || !parsed.payload || !Array.isArray(parsed.payload.groups)) return null
    memory = parsed
    return parsed
  } catch {
    return null
  }
}

function writeStorage(payload: LiveListPayload) {
  const entry: LiveCacheEntry = { liveVer: payload.liveVer, savedAt: Date.now(), payload }
  memory = entry
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entry))
  } catch {
    // 配额满/隐私模式：只保留内存缓存，本次运行内仍然「点开就有」
  }
}

export function readLiveCache(): LiveCacheEntry | null {
  return readStorage()
}

/** 缓存是否已超过 7 天保留期（仅用于诊断/打点，不影响先渲染旧表）。 */
export function isLiveCacheOld(entry: LiveCacheEntry | null): boolean {
  return !entry || Date.now() - entry.savedAt > KEEP_MS
}

async function requestLiveList(version?: string): Promise<LiveListResult> {
  const qs = version ? `?v=${encodeURIComponent(version)}` : ''
  let res: Response
  try {
    res = await fetch(`${apiBase()}/api/live/list${qs}`, { headers: { Accept: 'application/json' } })
  } catch {
    return { ok: false, forbidden: false, offline: true }
  }
  // 被顶号/门禁拦截：交给 LivePage 的 ensureGate 全局遮挡，不写缓存
  if (res.status === 403) return { ok: false, forbidden: true, offline: false }
  if (!res.ok) return { ok: false, forbidden: false, offline: false }
  const json = await res.json().catch(() => null) as
    | (LiveListPayload & { code?: number; unchanged?: number })
    | null
  if (!json || (json.code !== undefined && json.code !== 0)) {
    return { ok: false, forbidden: false, offline: false }
  }
  // 版本一致：服务端不回 groups，继续用本地缓存
  if (json.unchanged) {
    const cached = readStorage()
    if (!cached) return { ok: false, forbidden: false, offline: false }
    return { ok: true, payload: cached.payload, unchanged: true }
  }
  if (!Array.isArray(json.groups)) return { ok: false, forbidden: false, offline: false }
  writeStorage(json)
  return { ok: true, payload: json, unchanged: false }
}

/** 后台刷新：带本地版本号做条件校验；全局单飞，预取与直播页共用同一个请求。 */
export function refreshLiveList(): Promise<LiveListResult> {
  if (inflight) return inflight
  const version = readStorage()?.liveVer
  inflight = requestLiveList(version).finally(() => { inflight = null })
  return inflight
}

/**
 * 启动后首页空闲时预取：优先 requestIdleCallback（超时 4s 兜底），
 * 不支持时延迟 2.5s，避开首屏海报/榜单抢带宽。
 */
export function prefetchLiveList(): void {
  if (typeof window === 'undefined') return
  const run = () => { void refreshLiveList() }
  const w = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
  }
  if (typeof w.requestIdleCallback === 'function') {
    w.requestIdleCallback(run, { timeout: 4000 })
  } else {
    window.setTimeout(run, PREFETCH_DELAY_MS)
  }
}
