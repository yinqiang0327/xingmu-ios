/**
 * 账号名的品牌前缀：「星幕」两个字走行书，后面那串系统生成的账号码保持原字体。
 *
 * 账号由服务端生成（prefix '星幕' + 8 位 base31 码），昵称是用户自己起的，不一定带前缀；
 * 只有真以「星幕」开头的串才拆，别把用户昵称里的字也换了字体。
 * 行书 span 自己带一份主题渐变（见 topbar.css 的 .brand-brush），
 * 因为外层渐变文字是 background-clip:text，内层 span 不铺自己的背景就会整段透明消失。
 */
const PREFIX = '星幕'

export function AccountName({ value }: { value: string }) {
  if (!value.startsWith(PREFIX)) return <>{value}</>
  return <><span className="brand-brush">{PREFIX}</span>{value.slice(PREFIX.length)}</>
}