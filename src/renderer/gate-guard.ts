// 被顶号门禁：单一 gateState 驱动 + 本地 ok 快照 + /api/gate 复核。
// 规则（实施规范第五节）：
// - 普通入口缓存 60 秒；上次结论非 ok（kicked/device/expired/disabled/nologin）一律不缓存、不写快照。
// - 起播前若上次结论超过 5 分钟，必须强制复核后才能起播。
// - 网络不通（offline）且手里还有最近一次 ok 快照时沿用快照，不把用户误踢成离线遮挡；下次心跳/入口再复核。
import { useSyncExternalStore } from 'react'
import { gate as apiGate, type GateCode, type GateResult } from './account'

/** web 端比六态多一个 offline（网络不通）；'' 内部统一映射成 'ok'。 */
export type GateState = 'ok' | Exclude<GateCode, ''>

export const GATE_CACHE_MS = 60 * 1000
export const PLAY_GATE_MAX_AGE_MS = 5 * 60 * 1000

const SNAPSHOT_KEY = 'xingmu.gate.snapshot.v1'
/** 最近一次门禁结论（含 kicked/device/expired/disabled/nologin）：冷启动同步恢复，
 *  被顶设备第一帧就是被顶文案，不必等 /api/gate 往返（问题 4）。 */
const LAST_KEY = 'xingmu.gate.last.v1'

interface CacheEntry {
  at: number
  result: GateResult
}

function stateOf(result: GateResult): GateState {
  if (result.ok) return 'ok'
  return (result.code || 'nologin') as GateState
}

/** 只恢复 ok 快照；非 ok 不参与 60 秒缓存复用。 */
function readSnapshot(): CacheEntry | null {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { at?: number; result?: GateResult }
    if (!parsed?.at || !parsed.result?.ok) return null
    return { at: parsed.at, result: parsed.result }
  } catch {
    return null
  }
}

function writeSnapshot(entry: CacheEntry) {
  try { localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(entry)) } catch { /* 隐私模式等：忽略 */ }
}

function removeSnapshot() {
  try { localStorage.removeItem(SNAPSHOT_KEY) } catch { /* ignore */ }
}

function readLastResult(): GateResult | null {
  try {
    const raw = localStorage.getItem(LAST_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { result?: GateResult }
    const result = parsed?.result
    if (result && typeof result.ok === 'boolean' && typeof result.code === 'string' && result.code) return result
  } catch { /* 旧数据/损坏：忽略 */ }
  return null
}

function writeLastResult(result: GateResult) {
  try { localStorage.setItem(LAST_KEY, JSON.stringify({ at: Date.now(), result })) } catch { /* ignore */ }
}

function removeLastResult() {
  try { localStorage.removeItem(LAST_KEY) } catch { /* ignore */ }
}

/** 设备级拦截态：被顶/外绑是设备事实，本地乐观上报不能把它降级成通用 nologin。 */
function isDeviceBlock(code: GateCode): boolean {
  return code === 'kicked' || code === 'device'
}

/** 最近一次 /api/gate 结论（含非 ok），供 UI 取 msg/account/limits；初值取本地持久化，保证首帧正确。 */
let lastResult: GateResult | null = readLastResult()
/** 最近一次 ok 结论（带时间戳），承担 60 秒缓存与离线兜底。 */
let okCache: CacheEntry | null = readSnapshot()
if (!lastResult && okCache) lastResult = okCache.result
let inflight: Promise<GateResult> | null = null

const listeners = new Set<() => void>()

function emitChange() {
  listeners.forEach(listener => listener())
}

export function subscribeGate(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function getLastGate(): GateResult | null {
  return lastResult
}

export function getCachedGate(): GateResult | null {
  return okCache?.result ?? null
}

export function getGateState(): GateState {
  if (lastResult) return stateOf(lastResult)
  // 开机鉴权完成前 AuthGate 用 Splash 盖着，这里先给 ok，避免闪遮挡。
  return 'ok'
}

export function useGateState(): GateState {
  return useSyncExternalStore(subscribeGate, getGateState, getGateState)
}

/** 主动塞入一个本地结论（如自动开户时网络失败的 offline、主动退出的 nologin），并通知 UI。
 *  options.force：显式退出等用户动作允许覆盖被顶态；默认情况下本地乐观 nologin 不得把
 *  已恢复/已确认的 kicked/device 降级成通用「需要登录」（问题 4 首帧文案错）。 */
export function reportGateResult(result: GateResult, options: { force?: boolean } = {}): GateResult {
  // 本地乐观结论（自动开户失败的 nologin/offline）不得把已恢复/已确认的 kicked/device 降级成通用文案；
  // 显式退出（force）与服务端 ensureGate 直写不受此限制。
  if (!options.force && lastResult && isDeviceBlock(lastResult.code)
    && (result.code === 'nologin' || result.code === 'offline')) {
    return lastResult
  }
  lastResult = result
  writeLastResult(result)
  if (result.ok) {
    okCache = { at: Date.now(), result }
    writeSnapshot(okCache)
  } else if (result.code !== 'offline') {
    // 服务端明确给了拦截码：旧 ok 快照立即作废，避免 60 秒内又放行。
    okCache = null
    removeSnapshot()
  }
  emitChange()
  return result
}

export function clearGateCache() {
  lastResult = null
  okCache = null
  inflight = null
  removeSnapshot()
  removeLastResult()
  emitChange()
}

export interface EnsureGateOptions {
  /** 强制走网络，忽略缓存（登录成功后、心跳发现被顶时用）。 */
  force?: boolean
  /** 缓存最大年龄：普通入口默认 60s；起播前传 5 分钟。 */
  maxAgeMs?: number
}

/**
 * 入口门禁统一入口：本地快照/内存缓存 + /api/gate 复核。
 * 同一时刻只发一个请求（inflight 去重）。非 ok 结论不缓存，下次调用必复核。
 */
export function ensureGate(options: EnsureGateOptions = {}): Promise<GateResult> {
  const maxAge = options.maxAgeMs ?? GATE_CACHE_MS
  if (!options.force && okCache && Date.now() - okCache.at < maxAge) {
    return Promise.resolve(okCache.result)
  }
  if (inflight) return inflight
  inflight = (async () => {
    const result = await apiGate()
    if (result.ok) {
      lastResult = result
      writeLastResult(result)
      okCache = { at: Date.now(), result }
      writeSnapshot(okCache)
      emitChange()
      return result
    }
    if (result.code === 'offline') {
      // 设备级拦截态优先保留：离线也不能用「网络连不上/需要登录」盖掉 kicked/device（问题 4）。
      if (lastResult && isDeviceBlock(lastResult.code)) return lastResult
      // 其次沿用最近一次 ok 快照放行，不把传输失败当成账号拦截。
      if (okCache?.result.ok) {
        lastResult = okCache.result
        writeLastResult(okCache.result)
        emitChange()
        return okCache.result
      }
    }
    lastResult = result
    writeLastResult(result)
    okCache = null
    removeSnapshot()
    emitChange()
    return result
  })().finally(() => {
    inflight = null
  })
  return inflight
}
