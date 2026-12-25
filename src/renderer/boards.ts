// 影院板块：从自家后端取一次，拿不到就用内置五个（绝不让页面空着）。
import { useEffect, useState } from 'react'
import { boardsOrFallback, type Board, DEFAULT_BOARDS } from '../shared/boards'
import { apiBase } from './account'

const CACHE_KEY = 'xingmu.boards.v3'
const CACHE_TTL = 6 * 60 * 60 * 1000

let flight: Promise<Board[]> | undefined

function fromCache(): Board[] | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { at?: number; boards?: unknown }
    if (!parsed?.at || Date.now() - parsed.at > CACHE_TTL) return null
    const boards = boardsOrFallback(parsed.boards)
    return boards.length ? boards : null
  } catch { return null }
}

function toCache(boards: Board[]) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), boards })) } catch { /* ignore */ }
}

async function request(path: string): Promise<Board[]> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 4000)
  try {
    const response = await fetch(apiBase() + path, { signal: controller.signal, cache: 'no-store' })
    if (!response.ok) return []
    const body = await response.json() as Record<string, unknown>
    if (Number(body?.code ?? 0) !== 0) return []
    return boardsOrFallback(body.boards ?? body.boardsList ?? (body.config as Record<string, unknown> | undefined)?.boards)
  } catch { return [] }
  finally { clearTimeout(timer) }
}

export function loadBoards(): Promise<Board[]> {
  if (!flight) {
    // 缓存只负责首屏秒开，每次启动都要向后台要一次最新板块：后台改了「隐藏端」/上下线，客户端得当场生效，
    // 不能像以前那样命中 6 小时缓存就直接返回（用户改完后台，手机上还挂着「少儿」就是这个原因）。
    flight = (async () => {
      // 先要 /api/boards（后台 cinemaBoards，on=false 的不下发），拿不到再退回 config 里的 boards
      let boards = await request('/api/boards')
      if (!boards.length) boards = await request('/api/config?p=web')
      if (boards.length) { toCache(boards); return boards }
      return fromCache() ?? DEFAULT_BOARDS
    })().catch(() => fromCache() ?? DEFAULT_BOARDS)
  }
  return flight
}

export function useBoards(): Board[] {
  const [boards, setBoards] = useState<Board[]>(() => fromCache() ?? DEFAULT_BOARDS)
  useEffect(() => {
    let dead = false
    void loadBoards().then(next => { if (!dead && next.length) setBoards(next) })
    return () => { dead = true }
  }, [])
  return boards
}