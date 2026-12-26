import { apiBase } from './account'

/**
 * 首页大图（PC 满屏 banner）的高清版。
 *
 * 豆瓣给我们的横版剧照最大只有 600×337，铺 1440 宽的 banner 必然糊。
 * 自家服务端有 TMDB 官方 backdrop，会裁成 1920×1080 存在 /covers/webhero/ 下，
 * 这里按「片名 + 年份」去要一张；拿到的地址进本地缓存，下次直接命中不再请求。
 *
 * 拿不到（服务端没配 TMDB key、片子在国内站查不到、网断了）就返回空串，
 * 调用方继续用豆瓣那张图——宁可糊一点，也不能让首页空着。
 */
const CACHE_KEY = 'xingmu.hero.v1'
const TIMEOUT_MS = 12000

let cache: Record<string, string> | null = null
let saveTimer: ReturnType<typeof setTimeout> | null = null

function store(): Record<string, string> {
  if (cache) return cache
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    const parsed = raw ? JSON.parse(raw) : null
    cache = parsed && typeof parsed === 'object' ? parsed as Record<string, string> : {}
  } catch (e) {
    cache = {}
  }
  return cache
}

function flush() {
  if (saveTimer) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(store())) } catch (e) { /* 存不下就算了 */ }
  }, 400)
}

function cacheKey(title: string, year?: number) {
  return `${title}|${year ?? ''}`
}

/** 已经问到过的地址（同步读，渲染首帧就能直接用） */
export function cachedHero(title: string, year?: number): string {
  return store()[cacheKey(title, year)] || ''
}

export async function heroUrl(title: string, year?: number): Promise<string> {
  if (!title) return ''
  const hit = cachedHero(title, year)
  if (hit) return hit
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const query = `title=${encodeURIComponent(title)}${year ? `&year=${year}` : ''}`
    const response = await fetch(`${apiBase()}/api/hero?${query}`, { signal: controller.signal })
    if (!response.ok) return ''
    const body = await response.json() as { url?: string }
    const url = typeof body.url === 'string' ? body.url : ''
    if (!url) return ''
    store()[cacheKey(title, year)] = url
    flush()
    return url
  } catch (e) {
    return ''
  } finally {
    clearTimeout(timer)
  }
}