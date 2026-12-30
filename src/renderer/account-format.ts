// 账号域展示层纯函数：作用域归一、订单标题、会员卡可用端、设备名格式化。
// 单独成模块且不碰 window/document，方便 vitest 直接覆盖（契约 v1 §1/§4、问题 5/6/7）。

/** 作用域账号名归一：与移动端 user-store、主进程 userScope 同一套规则（契约 §1）。 */

export function normalizeScopeName(name: unknown): string {
  return String(name ?? '').trim().toLowerCase().slice(0, 40)
}

/* ---------------- 订单标题：统一「月卡 / 年卡 / 永久卡」，不展示「30 天卡 / 365 天卡」 ---------------- */

export interface OrderLike {
  plan?: string | null
  planName?: string | null
  kind?: string | null
  cardKind?: string | null
  /** 服务端 JSON 可能给数字或数字字符串，统一按宽松类型接收 */
  days?: number | string | null
}

export function orderTitle(order?: OrderLike | null): string {
  if (!order) return '会员订单'
  const plan = String(order.plan ?? '')
  const planName = String(order.planName ?? '')
  const kind = String(order.kind ?? order.cardKind ?? '')
  const hay = `${plan} ${planName} ${kind}`.toLowerCase()
  const rawDays = order.days
  const hasDays = rawDays !== undefined && rawDays !== null && rawDays !== ''
  const days = hasDays ? (Number(rawDays) || 0) : 0
  if (!plan.trim() && !planName.trim() && !kind.trim() && !hasDays) return '会员订单'

  if (/永久|终身|forever|permanent|lifetime/.test(hay)) return '永久卡'
  if (/年卡|年费|year|annual|365|360\s*天|370\s*天/.test(hay) || (days >= 300 && days <= 400)) return '年卡'
  if (/月卡|月费|month|30\s*天|31\s*天/.test(hay) || (days >= 25 && days <= 31)) return '月卡'
  if (hasDays && days === 0) return '永久卡'
  if (hasDays && days > 0) return `${days}天卡`

  // 兜底：后台若直接下发「XX 天卡」之类文案，去掉天数口径后再展示
  const raw = planName.trim()
  if (raw) {
    const cleaned = raw.replace(/\d+\s*天(卡)?/g, '').trim()
    return cleaned || '会员订单'
  }
  return '会员订单'
}

/* ---------------- 会员卡「可用端」按卡种置灰（产品定稿，问题 5） ----------------
 * 免费：不支持 iOS / PC（安卓手机 + TV）
 * 月卡：安卓手机 + TV
 * 年卡 / 永久：全端
 * 后端 card.platforms 仅作历史字段保留，本轮置灰以卡种规则为唯一真相，避免后台误配把 iOS/PC 点亮。 */

export const CARD_PLATFORM_KEYS = ['android', 'tv', 'ios', 'desktop'] as const
export type CardPlatformKey = (typeof CARD_PLATFORM_KEYS)[number]

export const CARD_PLATFORM_RULES: Record<string, CardPlatformKey[]> = {
  free: ['android', 'tv'],
  month: ['android', 'tv'],
  year: ['android', 'tv', 'ios', 'desktop'],
  forever: ['android', 'tv', 'ios', 'desktop'],
}

export function cardPlatformAvailable(kind: string | null | undefined, platform: string): boolean {
  const rule = CARD_PLATFORM_RULES[String(kind || '').trim().toLowerCase()] ?? CARD_PLATFORM_RULES.month
  return (rule as string[]).includes(platform)
}

/* ---------------- 设备名：统一「端-品牌 型号」，不再展示设备尾号（问题 6） ---------------- */

const DEVICE_PREFIX_RE = /^(安卓|iOS|iPadOS|电脑|鸿蒙|TV|电视|Windows|macOS|Linux)[\s\-_]/i

/** 已经是「端-…」格式的原样保留；旧数据只存了裸型号时补一个端前缀（无法判断端时按手机兜底）。 */
export function normalizeDeviceName(model?: string | null): string {
  const text = String(model || '').trim().replace(/\s+/g, ' ').slice(0, 40)
  if (!text) return ''
  if (DEVICE_PREFIX_RE.test(text)) return text
  return `手机-${text}`
}

/** 设备列表行展示名：优先服务端回传的型号（登录时上报），缺省按设备码前缀给端名，绝不显示尾号。 */
export function deviceDisplayName(model?: string | null, deviceId?: string | null): string {
  const normalized = normalizeDeviceName(model)
  if (normalized) return normalized
  const id = String(deviceId || '')
  if (id.startsWith('web-')) return '电脑-网页浏览器'
  if (id.startsWith('tv-')) return 'TV-电视端'
  return '手机-移动设备'
}
