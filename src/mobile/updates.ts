import { extra } from '../copy.extra'
import type { AppNotice, MobilePlatform, UpdateDownloadProgress, UpdateResult } from '../shared/api'
import { getNativeConfigSync, nativeAction, proxyFetch, type NativeHostConfig, type ProxyFetchOptions, type ProxyFetchResult } from './native-bridge'

/**
 * 兜底落地页：checkUpdate 命中的安装包直链（ver.url）优先；没有就退回官网首页。
 * 导出名保持不变，避免主进程 / 桥接层 import 报错。
 */
export const RELEASES_PAGE = 'https://tv.admin.zeidaijin.com/'
const CONFIG_BASE = 'https://tv.admin.zeidaijin.com'
const REQUEST_TIMEOUT_MS = 10_000
const POLL_INTERVAL_MS = 150
const MAX_DOWNLOAD_POLL_MS = 10 * 60 * 1000
const MAX_POLL_ERRORS = 5

interface BackendVer {
  code?: number | string
  name?: string
  url?: string
  force?: boolean
  desc?: string
  size?: number | string
  sha256?: string
}

interface BackendConfig {
  code?: number
  ver?: BackendVer
  vers?: Record<string, BackendVer>
}

export interface MobileUpdateAsset {
  version: string
  name: string
  url: string
  size: number
  sha256?: string
  releaseUrl: string
}

interface NativeUpdateStatus {
  status?: string
  name?: string
  transferred?: number
  total?: number
  error?: string
}

export interface MobileUpdaterDeps {
  getConfig?: () => NativeHostConfig
  fetchUpstream?: (url: string, options?: ProxyFetchOptions) => Promise<ProxyFetchResult>
  localFetch?: typeof fetch
  openUrl?: (url: string) => Promise<void>
  pollIntervalMs?: number
  sleep?: (ms: number) => Promise<void>
}

export interface MobileUpdaterController {
  checkUpdate: () => Promise<UpdateResult>
  downloadUpdate: (onProgress?: (progress: UpdateDownloadProgress) => void) => Promise<boolean>
  installUpdate: (emitNotice?: (notice: AppNotice) => void) => Promise<void>
  openReleases: () => Promise<void>
}

export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map(n => Number.parseInt(n, 10) || 0)
  const pb = b.replace(/^v/i, '').split('.').map(n => Number.parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

/**
 * 客户端平台 → 后端 ?p= 参数；ipados 归并到 ios。
 * 手机 Android 用 mobile：服务端的 android 那条是电视（com.xingmu.tv）的版本线和安装包，
 * 两者混用会把电视 APK 推给手机，必须分开。
 */
function mobilePlatformParam(platform: MobilePlatform): 'mobile' | 'ios' {
  return platform === 'ios' || platform === 'ipados' ? 'ios' : 'mobile'
}

function backendVer(config: BackendConfig, param: 'mobile' | 'ios'): BackendVer | undefined {
  const fromTable = config.vers?.[param]
  if (fromTable && (fromTable.name || fromTable.url)) return fromTable
  return config.ver
}

function urlBasename(url: string, fallback: string): string {
  try {
    const last = new URL(url).pathname.split('/').filter(Boolean).pop()
    return last || fallback
  } catch {
    return fallback
  }
}

function parseAsset(ver: BackendVer, param: 'mobile' | 'ios'): MobileUpdateAsset | undefined {
  const name = typeof ver.name === 'string' ? ver.name.trim() : ''
  const url = typeof ver.url === 'string' ? ver.url.trim() : ''
  // 未配置的平台后端会把 name/url 置空，视为未发布。
  if (!name || !url) return undefined
  const size = typeof ver.size === 'number' && Number.isSafeInteger(ver.size) && ver.size > 0 ? ver.size : 0
  const sha256 = typeof ver.sha256 === 'string' && ver.sha256 ? ver.sha256 : undefined
  const fileName = urlBasename(url, `xm-${param}-${name}`)
  return { version: name, name: fileName, url, size, sha256, releaseUrl: url }
}

const defaultSleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

export function createMobileUpdater(deps: MobileUpdaterDeps = {}): MobileUpdaterController {
  const getConfig = deps.getConfig ?? getNativeConfigSync
  const fetchUpstream = deps.fetchUpstream ?? proxyFetch
  const localFetch = deps.localFetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init))
  const openUrl = deps.openUrl ?? (async (url: string) => { await nativeAction('open-url', { url }) })
  const pollIntervalMs = deps.pollIntervalMs ?? POLL_INTERVAL_MS
  const sleep = deps.sleep ?? defaultSleep

  let pendingAsset: MobileUpdateAsset | undefined
  let latestReleaseUrl: string | undefined

  const checkUpdate = async (): Promise<UpdateResult> => {
    const cfg = getConfig()
    const param = mobilePlatformParam(cfg.platform)
    let parsed: BackendConfig
    try {
      const url = `${CONFIG_BASE}/api/config?p=${param}`
      const res = await fetchUpstream(url, { timeoutMs: REQUEST_TIMEOUT_MS })
      if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status}`)
      parsed = JSON.parse(res.text) as BackendConfig
    } catch {
      throw new Error(extra.updateFailed)
    }

    const ver = backendVer(parsed, param)
    const asset = ver ? parseAsset(ver, param) : undefined
    if (!asset) {
      pendingAsset = undefined
      latestReleaseUrl = undefined
      return { status: 'unpublished' }
    }

    latestReleaseUrl = asset.releaseUrl
    if (compareVersions(asset.version, cfg.version) > 0) {
      pendingAsset = asset
      // desc 带出去给启动更新弹窗用（后台「版本管理」里填的更新说明）
      const desc = typeof ver?.desc === 'string' ? ver.desc.trim() : ''
      return { status: 'available', version: asset.version, canOpenReleases: true, canDownload: true, ...(desc ? { desc } : {}) }
    }

    pendingAsset = undefined
    return { status: 'current', version: cfg.version, canOpenReleases: true }
  }

  const downloadUpdate = async (onProgress?: (progress: UpdateDownloadProgress) => void): Promise<boolean> => {
    const cfg = getConfig()
    const asset = pendingAsset
    if (!asset) return false

    // iOS / iPadOS 永远只在浏览器里打开下载链接，绝不把 APK 当更新包下发。
    if (cfg.platform === 'ios' || cfg.platform === 'ipados') {
      await openUrl(asset.url)
      return false
    }

    if (!cfg.token) {
      throw new Error(extra.updateDownloadFailed)
    }

    const body: Record<string, unknown> = {
      name: asset.name,
      url: asset.url,
      size: asset.size,
    }
    // 后端不一定下发 sha256；缺省时不带摘要字段，由宿主代理侧完成安装包校验。
    if (asset.sha256) body.sha256 = asset.sha256

    const startRes = await localFetch(`${cfg.origin}/__panda/update/download`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Panda-Token': cfg.token,
      },
      body: JSON.stringify(body),
    })
    if (!startRes.ok) throw new Error(extra.updateDownloadFailed)

    const initial = (await startRes.json()) as NativeUpdateStatus
    const emitProgress = (snapshot: NativeUpdateStatus) => {
      const total = typeof snapshot.total === 'number' && snapshot.total > 0 ? snapshot.total : asset.size
      const transferred = typeof snapshot.transferred === 'number' && snapshot.transferred >= 0 ? Math.min(snapshot.transferred, total) : 0
      onProgress?.({ transferred, total })
    }

    if (initial.status === 'ready') {
      emitProgress({ transferred: asset.size, total: asset.size })
      return true
    }
    if (initial.status === 'error') {
      throw new Error(extra.updateDownloadFailed)
    }
    emitProgress(initial)

    const deadline = Date.now() + MAX_DOWNLOAD_POLL_MS
    let lastTransferred = initial.transferred ?? -1
    let consecutiveErrors = 0

    while (Date.now() < deadline) {
      await sleep(pollIntervalMs)
      let snapshot: NativeUpdateStatus
      try {
        const res = await localFetch(`${cfg.origin}/__panda/update/status`, {
          headers: { 'X-Panda-Token': cfg.token },
          cache: 'no-store',
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        snapshot = (await res.json()) as NativeUpdateStatus
        consecutiveErrors = 0
      } catch {
        consecutiveErrors += 1
        if (consecutiveErrors >= MAX_POLL_ERRORS) throw new Error(extra.updateDownloadFailed)
        continue
      }

      if (snapshot.status === 'ready') {
        emitProgress({ transferred: asset.size, total: asset.size })
        return true
      }
      if (snapshot.status === 'error' || snapshot.status === 'idle') {
        throw new Error(extra.updateDownloadFailed)
      }
      const transferred = snapshot.transferred ?? 0
      if (transferred !== lastTransferred) {
        lastTransferred = transferred
        emitProgress(snapshot)
      }
    }

    throw new Error(extra.updateDownloadFailed)
  }

  const installUpdate = async (emitNotice?: (notice: AppNotice) => void): Promise<void> => {
    const cfg = getConfig()
    if (cfg.platform !== 'android') {
      if (pendingAsset?.url) await openUrl(pendingAsset.url)
      return
    }
    if (!cfg.token) throw new Error(extra.updateInstallFailed)

    const res = await localFetch(`${cfg.origin}/__panda/update/install`, {
      method: 'POST',
      headers: {
        'X-Panda-Token': cfg.token,
      },
    })
    let body: { status?: string } = {}
    try {
      body = (await res.json()) as { status?: string }
    } catch {
      /* ignore */
    }
    if (res.ok && body.status === 'launched') return
    if (res.ok && body.status === 'permission') {
      emitNotice?.({ code: 'UPDATE_INSTALL_PERMISSION', message: extra.updateInstallPermissionHint })
      return
    }
    throw new Error(extra.updateInstallFailed)
  }

  const openReleases = async (): Promise<void> => {
    await openUrl(pendingAsset?.url ?? latestReleaseUrl ?? RELEASES_PAGE)
  }

  return { checkUpdate, downloadUpdate, installUpdate, openReleases }
}
