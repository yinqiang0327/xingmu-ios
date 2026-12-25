/**
 * 豆瓣元数据兜底：部分网络（公司网 / 校园网 / 个别宽带 / 安全客户端）会在 TLS 阶段阻断
 * m.douban.com、movie.douban.com，客户端直连直接失败。此时改走自家服务端代理一次。
 *
 * 顺序固定为「直连优先 → 失败才走代理」，正常情况下不消耗服务器流量。
 */
export const META_PROXY_BASE = 'https://tv.admin.zeidaijin.com/api/xm/meta'

/** localStorage 覆盖：置为 "off" 关闭兜底，置为 https 地址可换代理入口。 */
export const META_PROXY_SETTING_KEY = 'xingmu.meta.proxy'

export function metaProxyUrl(target: string, base = META_PROXY_BASE): string {
  return `${base}?u=${encodeURIComponent(target)}`
}

/**
 * 读取生效的代理入口；关闭时返回 null。
 * 主进程没有 localStorage，由调用方自行决定是否传 base。
 */
export function resolveMetaProxyBase(fallback: string = META_PROXY_BASE): string | null {
  try {
    const storage = (globalThis as { localStorage?: Storage }).localStorage
    const raw = storage?.getItem(META_PROXY_SETTING_KEY)?.trim()
    if (raw === 'off') return null
    if (raw && /^https:\/\/[^\s]+$/i.test(raw)) return raw.replace(/\/+$/, '')
  } catch {
    /* 非浏览器环境（主进程 / 测试）直接用默认值。 */
  }
  return fallback
}

/** 只有"网络层失败"才值得换代理：404 / 限流 / 上游 5xx 换代理也一样。 */
export function isNetworkFailure(code: string | undefined): boolean {
  return code === 'NETWORK' || code === 'TIMEOUT'
}