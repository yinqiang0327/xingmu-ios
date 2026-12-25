import { StarMark } from './brand/StarMark'

/**
 * 启动页：和 TV 的 SplashActivity 同一套——深墨底 + 品牌金星（同一颗矢量星）+ 行书字标 + 一层淡金光晕，
 * 约 1.2 秒进首页。leaving 为真时盖一层淡出，避免鉴权接口快的时候闪一下。
 * 字标只写「星幕」，跟 TV 一样不带 TV；启动时那行白字和英文副标题都不要。
 */
export function Splash({ leaving }: { leaving?: boolean }) {
  return <div className="splash" data-leaving={leaving ? 'true' : 'false'} role="status" aria-label="正在启动">
    <span className="splash__glow" aria-hidden="true" />
    <div className="splash__col">
      <StarMark className="splash__star" size={112} title="星幕" />
      <div className="splash__word">星幕</div>
    </div>
  </div>
}