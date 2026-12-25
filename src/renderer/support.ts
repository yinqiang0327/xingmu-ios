// 客服/公众号入口：跟着后台配置走（kefuType=wx|mp、kefu 名称、qrUrl 二维码）。
// 后端没配就整块不出现，绝不我们自己写死一个号。
import { useEffect, useState } from 'react'
import { apiBase } from './account'

export interface SupportInfo {
  type: 'wx' | 'mp'
  name: string
  qr: string
}

const CACHE_KEY = 'xingmu.support.v1'
const CACHE_TTL = 6 * 60 * 60 * 1000

let flight: Promise<SupportInfo | null> | undefined

function fromCache(): SupportInfo | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { at?: number; info?: SupportInfo | null }
    if (!parsed?.at || Date.now() - parsed.at > CACHE_TTL) return null
    return parsed.info ?? null
  } catch { return null }
}

function toCache(info: SupportInfo | null) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), info }))
  } catch { /* ignore */ }
}

function pick(body: Record<string, unknown>): SupportInfo | null {
  const name = String(body.kefu ?? '').trim()
  const qr = String(body.qrUrl ?? '').trim()
  if (!name && !qr) return null
  return { type: body.kefuType === 'wx' ? 'wx' : 'mp', name, qr }
}

export function loadSupport(): Promise<SupportInfo | null> {
  if (!flight) {
    const cached = fromCache()
    flight = (async () => {
      if (cached) return cached
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 4000)
      try {
        const response = await fetch(apiBase() + '/api/config?p=web', { signal: controller.signal, cache: 'no-store' })
        if (!response.ok) return null
        const info = pick(await response.json() as Record<string, unknown>)
        toCache(info)
        return info
      } catch { return null }
      finally { clearTimeout(timer) }
    })()
  }
  return flight
}

export function useSupport(): SupportInfo | null {
  const [info, setInfo] = useState<SupportInfo | null>(() => fromCache())
  useEffect(() => {
    let dead = false
    void loadSupport().then(next => { if (!dead) setInfo(next) })
    return () => { dead = true }
  }, [])
  return info
}