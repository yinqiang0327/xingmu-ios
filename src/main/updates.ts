import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { chmod, copyFile, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { UpdateDownloadProgress, UpdateResult } from '../shared/api'
import { extra } from '../copy.extra'
import { row } from './data/normalize'
import { getText, openPublic, validatePublicUrl } from './playback/network'

/**
 * 兜底落地页：checkUpdate 命中的安装包直链（ver.url）优先；没有就退回官网首页。
 * 导出名保持不变，避免主进程 import 报错。
 */
export const RELEASE_PAGE = 'https://tv.admin.zeidaijin.com/'
const CONFIG_BASE = 'https://tv.admin.zeidaijin.com'
const REQUEST_TIMEOUT_MS = 10_000

const DESKTOP_INSTALLER_SUFFIX = /\.(exe|dmg|AppImage|deb)$/i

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

export interface UpdateAsset {
  name: string
  url: string
  size: number
  /** 后端缺省时为空串；空串代表「无摘要，按 size 校验」。 */
  sha256: string
}

export type WindowsUpdateAsset = UpdateAsset

type CheckedUpdate = UpdateResult & { asset?: UpdateAsset }
type LaunchInstaller = (filePath: string, args: string[]) => ChildProcess

function urlBasename(url: string, fallback: string): string {
  try {
    const last = new URL(url).pathname.split('/').filter(Boolean).pop()
    return last || fallback
  } catch {
    return fallback
  }
}

/**
 * 桌面平台 → 后端 ?p= 参数。后端目前只维护 win/mac（外加 android/ios）两条桌面线；
 * linux 没有对应安装包，返回 undefined，由 checkUpdate 记为 unpublished，不冒用 win 包。
 */
function desktopPlatformParam(platform: NodeJS.Platform): 'win' | 'mac' | undefined {
  if (platform === 'win32') return 'win'
  if (platform === 'darwin') return 'mac'
  return undefined
}

function versionParts(value: unknown): number[] {
  if (typeof value !== 'string' || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(value)) throw new Error(extra.updateFailed)
  return value.split('.').map(Number)
}

export function updateResult(current: string, published: unknown): Extract<UpdateResult, { version: string }> {
  const a = versionParts(current), b = versionParts(published)
  const first = a.findIndex((part, i) => part !== b[i])
  return { status: first >= 0 && b[first]! > a[first]! ? 'available' : 'current', version: String(published) }
}

function selectVer(parsed: BackendConfig, param: 'win' | 'mac'): BackendVer | undefined {
  const fromTable = parsed.vers?.[param]
  if (fromTable && (fromTable.name || fromTable.url)) return fromTable
  return parsed.ver
}

export async function checkUpdate(
  current: string,
  endpoint = process.env.PANDA_UPDATE_URL,
  platform: NodeJS.Platform = process.platform,
): Promise<CheckedUpdate> {
  const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  try {
    // 保留 PANDA_UPDATE_URL 自定义清单覆盖：必须是 HTTPS，回 { version } 结构。
    if (endpoint) {
      const url = validatePublicUrl(endpoint)
      if (url.protocol !== 'https:') throw new Error()
      const { text } = await getText(url, { signal }, 16384)
      return updateResult(current, row(JSON.parse(text)).version)
    }

    const param = desktopPlatformParam(platform)
    if (!param) return { status: 'unpublished' }

    const configUrl = validatePublicUrl(`${CONFIG_BASE}/api/config?p=${param}`)
    if (configUrl.protocol !== 'https:') throw new Error()
    const { text } = await getText(configUrl, { signal }, 16384)
    const parsed = JSON.parse(text) as BackendConfig
    const ver = selectVer(parsed, param)

    const name = typeof ver?.name === 'string' ? ver.name.trim() : ''
    const url = typeof ver?.url === 'string' ? ver.url.trim() : ''
    // 未配置的平台后端会把 name/url 置空，视为未发布。
    if (!name || !url) return { status: 'unpublished' }

    const result = updateResult(current, name)
    const size = typeof ver!.size === 'number' && Number.isSafeInteger(ver!.size) && ver!.size > 0 ? ver!.size : 0
    const sha256 = typeof ver!.sha256 === 'string' && ver!.sha256 ? ver!.sha256 : ''
    const asset: UpdateAsset = { name: urlBasename(url, `xm-${param}-${name}`), url, size, sha256 }

    if (result.status === 'available') {
      // desc 一起带出去：渲染层启动时的更新弹窗要显示后台填的更新说明（和 TV 一致）
      const desc = typeof ver!.desc === 'string' ? ver!.desc.trim() : ''
      return { ...result, canOpenReleases: true, canDownload: true, asset, ...(desc ? { desc } : {}) }
    }
    return { ...result, canOpenReleases: true }
  } catch { throw new Error(extra.updateFailed) }
}

export async function verifyUpdateFile(filePath: string, asset: UpdateAsset): Promise<boolean> {
  try {
    const info = await stat(filePath)
    if (!info.isFile()) return false
    // 体积已知时先比对 size；size 未知（后端下发 ""）则跳过体积校验。
    if (asset.size > 0 && info.size !== asset.size) return false
    // 后端不一定给 sha256：缺摘要时退化为「存在 + size 校验」，不再做哈希比对。
    if (!asset.sha256) return true
    const hash = createHash('sha256')
    await pipeline(createReadStream(filePath), new Transform({
      transform(chunk: Buffer, _encoding, done) { hash.update(chunk); done() },
    }))
    return hash.digest('hex') === asset.sha256
  } catch {
    return false
  }
}

export async function cleanupUpdateCache(directory: string, keepName?: string): Promise<void> {
  let entries: string[]
  try { entries = await readdir(directory) } catch { return }
  await Promise.all(entries.map(async name => {
    if (name === keepName) return
    if (!DESKTOP_INSTALLER_SUFFIX.test(name) && !name.startsWith('.panda-update-')) return
    await rm(join(directory, name), { force: true }).catch(() => {})
  }))
}

async function writeUpdate(
  url: string,
  asset: UpdateAsset,
  temporary: string,
  onProgress?: (progress: UpdateDownloadProgress) => void,
): Promise<void> {
  const signal = AbortSignal.timeout(20 * 60_000)
  const result = await openPublic(url, { signal, timeoutMs: 15_000, handshakeMs: 7000 })
  const { response } = result
  try {
    const contentLength = response.headers['content-length']
    if (result.url.protocol !== 'https:' || response.statusCode !== 200 ||
        (asset.size > 0 && contentLength !== undefined && Number(contentLength) !== asset.size)) {
      throw new Error(extra.updateDownloadFailed)
    }
    const hash = asset.sha256 ? createHash('sha256') : undefined
    let size = 0
    let lastReport = 0
    onProgress?.({ transferred: 0, total: asset.size })
    const measure = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        size += chunk.length
        if (asset.size > 0 && size > asset.size) return done(new Error(extra.updateDownloadFailed))
        hash?.update(chunk)
        const now = Date.now()
        if (onProgress && (asset.size === 0 || size === asset.size || now - lastReport >= 100)) {
          lastReport = now
          onProgress({ transferred: size, total: asset.size })
        }
        done(null, chunk)
      },
    })
    await pipeline(response, measure, createWriteStream(temporary, { flags: 'wx' }), { signal })
    if (asset.size > 0 && size !== asset.size) throw new Error(extra.updateDownloadFailed)
    // 缺 sha256 时跳过哈希终检，链路不因缺摘要失败。
    if (asset.sha256 && hash && hash.digest('hex') !== asset.sha256) throw new Error(extra.updateDownloadFailed)
  } finally {
    response.destroy()
  }
}

export async function downloadUpdate(
  asset: UpdateAsset,
  destination: string,
  onProgress?: (progress: UpdateDownloadProgress) => void,
): Promise<void> {
  await mkdir(dirname(destination), { recursive: true })
  if (await verifyUpdateFile(destination, asset)) {
    onProgress?.({ transferred: asset.size, total: asset.size })
    return
  }
  const temporary = join(dirname(destination), `.panda-update-${randomUUID()}.part`)
  try {
    try {
      await writeUpdate(asset.url, asset, temporary, onProgress)
    } catch {
      await rm(temporary, { force: true })
      throw new Error(extra.updateDownloadFailed)
    }
    if (process.platform === 'win32') {
      await writeFile(`${temporary}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n').catch(() => {})
    } else if (process.platform === 'linux' && asset.name.endsWith('.AppImage')) {
      await chmod(temporary, 0o755).catch(() => {})
    }
    await rename(temporary, destination)
    return
  } catch {
    throw new Error(extra.updateDownloadFailed)
  } finally {
    await rm(temporary, { force: true }).catch(() => {})
  }
}

export function installerArgs(installDir?: string): string[] {
  const args = ['--updated', '--currentuser']
  if (installDir) args.push(`/D=${installDir}`)
  return args
}

export async function launchUpdateInstaller(
  installerPath: string,
  asset: UpdateAsset,
  installDir?: string,
  launcher?: LaunchInstaller,
  platform: NodeJS.Platform = process.platform,
  appImagePath: string | undefined = platform === 'linux' ? process.env.APPIMAGE : undefined,
): Promise<void> {
  if (!await verifyUpdateFile(installerPath, asset)) throw new Error(extra.updateInstallFailed)
  const effectiveLauncher: LaunchInstaller = launcher ?? ((filePath, args) => spawn(filePath, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  }))
  let launchTarget = installerPath
  if (platform === 'linux' && asset.name.endsWith('.AppImage')) {
    await chmod(installerPath, 0o755).catch(() => {})
    if (appImagePath) {
      const staged = `${appImagePath}.panda-new-${randomUUID()}`
      try {
        await copyFile(installerPath, staged)
        await chmod(staged, 0o755).catch(() => {})
        await rename(staged, appImagePath)
        launchTarget = appImagePath
      } catch {
        await rm(staged, { force: true }).catch(() => {})
      }
    }
  }
  const [command, args]: [string, string[]] = platform === 'darwin'
    ? ['open', [installerPath]]
    : platform === 'linux'
      ? (asset.name.endsWith('.AppImage') ? [launchTarget, []] : ['xdg-open', [installerPath]])
      : [installerPath, installerArgs(installDir)]

  await new Promise<void>((resolve, reject) => {
    let settled = false
    const finish = (error?: Error) => {
      if (settled) return
      settled = true
      error ? reject(error) : resolve()
    }
    try {
      const child = effectiveLauncher(command, args)
      child.once('error', () => finish(new Error(extra.updateInstallFailed)))
      child.once('spawn', () => {
        child.unref()
        finish()
      })
      if (child.pid) {
        child.unref()
        finish()
      }
    } catch {
      finish(new Error(extra.updateInstallFailed))
    }
  })
}
