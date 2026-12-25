// 影院板块（Board）：由后端 /api/boards 下发（后台 cinemaBoards，on=false 不下发），
// 客户端不再写死板块；拿不到就回落到内置五个。
import type { ChannelLane, MediaType } from '../contract/types'

export interface Board {
  /** 板块 id：内置板块就是媒体类型（tv/movie/…），后台新增的是自定义 id（kids/shorts…） */
  key: string
  name: string
  /** 这个板块允许的媒体类型：空数组表示不过滤（全类型混排，和 TV 一致），多个表示取这几类混排 */
  types: MediaType[]
  /** 后台配的筛选题材白名单（空表示用该类型的默认题材表） */
  genres: string[]
  /** 后台配的取数 lane（和 TV 的 Board.lanes 同构）：tv/movie 读豆瓣榜单，kw/cat 转片名搜索 */
  lanes?: ChannelLane[]
  cover?: string
  sort?: 'hot' | 'new' | 'score'
  /** 后台配的「隐藏端」：命中的端不展示这个板块（tv/mobile/pc） */
  hide?: BoardPlatform[]
}

/** 能单独隐藏板块的端。web 渲染层共用一份资源，靠入口 html 的 data-mobile 区分手机壳与桌面壳 */
export type BoardPlatform = 'tv' | 'mobile' | 'pc'

/** 当前这包资源属于哪个端：手机壳的 index.html 带 data-mobile，桌面壳不带 */
export function currentPlatform(): BoardPlatform {
  try {
    return document.documentElement.hasAttribute('data-mobile') ? 'mobile' : 'pc'
  } catch {
    return 'pc'
  }
}

export const BOARD_KEYS: MediaType[] = ['tv', 'movie', 'variety', 'anime', 'doc']

export const DEFAULT_BOARDS: Board[] = [
  { key: 'tv', name: '剧集', types: ['tv'], genres: [] },
  { key: 'movie', name: '电影', types: ['movie'], genres: [] },
  { key: 'variety', name: '综艺', types: ['variety'], genres: [] },
  { key: 'anime', name: '动漫', types: ['anime'], genres: [] },
  { key: 'doc', name: '纪录片', types: ['doc'], genres: [] },
]

export const BOARD_MAX = 14

export const ALL_TYPES: MediaType[] = ['tv', 'movie', 'variety', 'anime', 'doc']

/** 板块取数用的媒体类型（只用来取筛选项/路由）：多类型取第一个，空类型按 id 认，再不行当剧集 */
export function boardType(board: Board | undefined): MediaType {
  if (!board) return 'tv'
  if (board.types?.length) return board.types[0]
  return (BOARD_KEYS as string[]).includes(board.key) ? board.key as MediaType : 'tv'
}

/** 板块真正要混排的类型集合：和 TV 一样，types 空=不过滤（全类型），多类型=这几类混排 */
export function boardTypes(board: Board | undefined): MediaType[] {
  if (!board) return ['tv']
  if (board.types?.length) return board.types
  return (BOARD_KEYS as string[]).includes(board.key) ? [board.key as MediaType] : ALL_TYPES
}

const ID_RE = /^[a-z0-9-]{1,24}$/

export function normalizeBoards(raw: unknown): Board[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: Board[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    if (record.on === false) continue
    const key = String(record.id ?? record.key ?? record.type ?? '').trim().toLowerCase()
    const name = String(record.name ?? record.title ?? '').trim()
    if (!ID_RE.test(key) || !name || seen.has(key)) continue
    const types = (Array.isArray(record.types) ? record.types : [])
      .map(value => String(value).trim().toLowerCase() as MediaType)
      .filter(value => (BOARD_KEYS as string[]).includes(value))
    const fallback: MediaType[] = (BOARD_KEYS as string[]).includes(key) ? [key as MediaType] : []
    const genres = (Array.isArray(record.genres) ? record.genres : [])
      .map(value => String(value).trim())
      .filter(Boolean)
      .slice(0, 60)
    const lanes: ChannelLane[] = (Array.isArray(record.lanes) ? record.lanes : []).flatMap(entry => {
      if (!entry || typeof entry !== 'object') return []
      const lane = entry as Record<string, unknown>
      const kind = String(lane.kind)
      if (!['tv', 'movie', 'kw', 'cat'].includes(kind)) return []
      const tags = (Array.isArray(lane.tags) ? lane.tags : [])
        .map(value => String(value).trim())
        .filter(Boolean)
        .slice(0, 8)
      return tags.length ? [{ kind: kind as ChannelLane['kind'], tags }] : []
    }).slice(0, 8)
    const hide = (Array.isArray(record.hide) ? record.hide : [])
      .map(value => String(value).trim().toLowerCase())
      .filter((value): value is BoardPlatform => value === 'tv' || value === 'mobile' || value === 'pc')
    if (hide.includes(currentPlatform())) continue
    const cover = typeof record.cover === 'string' && /^https?:\/\//i.test(record.cover) ? record.cover : undefined
    const sort = record.sort === 'new' || record.sort === 'score' || record.sort === 'hot' ? record.sort : undefined
    seen.add(key)
    out.push({
      key,
      name: name.slice(0, 12),
      // types 留空表示「不过滤」，不再硬塞成 tv（微短剧这类自定义板块靠它混排）
      types: types.length ? types : fallback,
      genres,
      lanes: lanes.length ? lanes : undefined,
      cover,
      sort,
      hide: hide.length ? hide : undefined,
    })
    if (out.length >= BOARD_MAX) break
  }
  return out
}

export function boardsOrFallback(raw: unknown): Board[] {
  const boards = normalizeBoards(raw)
  return boards.length ? boards : DEFAULT_BOARDS
}