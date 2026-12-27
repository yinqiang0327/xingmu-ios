import { StarMark } from './brand/StarMark'
import { StarMarkSvg } from './brand/StarMarkSvg'
import { isMobilePlatform } from './device'

/**
 * 启动页：和 TV 的 SplashActivity 同一套——深墨底 + 品牌金星（同一颗矢量星）+ 行书字标
 * + 一行英文副标题 + 一层淡金光晕，约 1.2 秒进首页。leaving 为真时盖一层淡出，避免鉴权接口快的时候闪一下。
 * 字标只写「星幕」，跟 TV 一样不带 TV；副标题跟 TV 一样是 "PREMIUM CINEMA"（第 17 条：改用包内 Yellowtail 英文行书，字距不再靠空格撑）。
 * 字标不做延迟入场：星标和字标同一帧出现，iOS 原生启动屏（星标+字+副标题）才能无缝接上，
 * 否则用户看到的是「先只有一个星，再冒出字」的两层启动感。
 *
 * 第 18 条：PC（Windows/macOS Electron）启动页整体放大一档，且星标改用内联 SVG 矢量放大；
 * 手机 / 平板（安卓 / iOS）与 TV 保持原尺寸、原 PNG 星标，不受影响。
 */
export function Splash({ leaving }: { leaving?: boolean }) {
  // 与 App.tsx 的平台兜底保持一致：桥未就绪的纯浏览器预览按桌面处理（仅取证 harness 会遇到）
  const desktop = !isMobilePlatform(window.panda?.app.platform ?? 'win32')
  return <div className={`splash${desktop ? ' splash--desktop' : ''}`} data-leaving={leaving ? 'true' : 'false'} role="status" aria-label="正在启动">
    <span className="splash__glow" aria-hidden="true" />
    <div className="splash__col">
      {desktop
        ? <StarMarkSvg className="splash__star" title="星幕" />
        : <StarMark className="splash__star" size={112} title="星幕" />}
      <div className="splash__word">星幕</div>
      <div className="splash__sub">PREMIUM CINEMA</div>
    </div>
  </div>
}
