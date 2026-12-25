import mark from './star-mark.png?url'

/**
 * 品牌星标：直接用 TV 端 res/drawable-xhdpi/ic_xingmu_mark.png 这一张原图，
 * 不再自己描矢量——线宽/星形比例跟 TV 完全一致，不会再「变粗」。
 * 尺寸由外部 CSS 控制（给 width 或 height 都行，图自带 1:1 比例）。
 */
export function StarMark({ className, title, size }: { className?: string; title?: string; size?: number }) {
  /* size 同时写到 width/height 属性上：老 ROM 的 WebView 一旦丢掉 CSS 的 width，
     也不会回落到图片原生的 512px（那是真机上「星标巨大」的根因） */
  return <img className={className} src={mark} alt={title ?? ''} draggable={false}
    width={size} height={size}
    aria-hidden={title ? undefined : true} role={title ? 'img' : undefined} />
}
