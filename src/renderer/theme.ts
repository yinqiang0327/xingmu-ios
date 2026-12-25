// 主题色：跟 TV 设置页同一套色板（纯色一行 8 个、三色渐变一行 6 个），
// 存在账号设置里，换设备也跟着同步；值就是最终色（纯色 hex / 三色 linear-gradient）。
export interface Accent {
  key: string
  name: string
  color: string
  hover: string
  /** 三色渐变（按 TV ACCENT_GRADIENTS 的顺序），纯色为空 */
  stops?: [string, string, string]
}

export const ACCENTS: Accent[] = [
  { key: 'gold', name: '星芒金', color: '#E8B44A', hover: '#F0C468' },
  { key: 'jade', name: '竹青', color: '#79D4A1', hover: '#93E0B6' },
  { key: 'ice', name: '冰蓝', color: '#5AA9FF', hover: '#7FBFF0' },
  { key: 'dusk', name: '暮橙', color: '#FF8A3D', hover: '#FFA566' },
  { key: 'rose', name: '玫红', color: '#FF3D77', hover: '#FF6A96' },
  { key: 'violet', name: '星紫', color: '#9B6BFF', hover: '#B48CFF' },
  { key: 'lime', name: '青柠', color: '#3DD6FF', hover: '#6FE0FF' },
  { key: 'silver', name: '银白', color: '#E8EDF5', hover: '#F5F8FC' },
]

export const GRADIENTS: Accent[] = [
  { key: 'sunset', name: '落日', color: '#FF3D77', hover: '#FF6A96', stops: ['#FF8A3D', '#FF3D77', '#9B6BFF'] },
  { key: 'aurora', name: '极光', color: '#34E0A1', hover: '#5FE8B8', stops: ['#3DD6FF', '#34E0A1', '#9B6BFF'] },
  { key: 'gilt', name: '鎏金', color: '#FFA13D', hover: '#FFB766', stops: ['#FFD166', '#FFA13D', '#FF6B6B'] },
  { key: 'nebula', name: '星云', color: '#4FC3FF', hover: '#7BD3FF', stops: ['#9B6BFF', '#4FC3FF', '#FF6FA8'] },
  { key: 'sakura', name: '樱雾', color: '#FFB86B', hover: '#FFCB92', stops: ['#FF6FA8', '#FFB86B', '#FFE066'] },
  { key: 'bamboo', name: '青竹', color: '#3DD6FF', hover: '#6FE0FF', stops: ['#5BE0A0', '#3DD6FF', '#5B7BFF'] },
]

export const DEFAULT_ACCENT = ACCENTS[0].color

/** 一个色板项写进设置里的最终值：纯色就是 hex，渐变是 CSS 渐变串 */
export function accentValue(accent: Accent): string {
  if (!accent.stops) return accent.color
  const [a, b, c] = accent.stops
  return `linear-gradient(135deg, ${a} 0%, ${b} 50%, ${c} 100%)`
}

const GRADIENT_VALUES = GRADIENTS.map(accentValue)

function rgbOf(hex: string): string {
  const value = hex.replace('#', '')
  const full = value.length === 3 ? value.split('').map(ch => ch + ch).join('') : value
  const num = Number.parseInt(full, 16)
  return `${(num >> 16) & 255} ${(num >> 8) & 255} ${num & 255}`
}

/** 渐变串里的三色抽出来（主色取中间那档，保证文字/图标对比度） */
function stopsOf(value: string): string[] {
  return (value.match(/#[0-9a-f]{3,8}/gi) ?? []).slice(0, 3)
}

function findAccent(value: string): { accent: Accent; gradient: string } | null {
  const target = value.trim().toLowerCase()
  if (!target) return null
  const solid = ACCENTS.find(entry => entry.color.toLowerCase() === target)
  if (solid) return { accent: solid, gradient: '' }
  const index = GRADIENT_VALUES.findIndex(entry => entry.toLowerCase() === target)
  if (index >= 0) return { accent: GRADIENTS[index], gradient: GRADIENT_VALUES[index] }
  // 老版本存的朱砂/远山蓝之类，色值不在新色板里也照原样铺
  if (/^#[0-9a-f]{3,8}$/i.test(target)) {
    return { accent: { key: 'custom', name: '自定义', color: value, hover: value }, gradient: '' }
  }
  const stops = stopsOf(value)
  if (stops.length >= 2) {
    const mid = stops[Math.floor(stops.length / 2)]
    return { accent: { key: 'custom', name: '自定义', color: mid, hover: mid }, gradient: value }
  }
  return null
}

/** 把强调色铺到 CSS 变量上；不传/认不出就回到默认金色 */
/** 把一条三色渐变压成半透明版（tab 高亮、图标底这类 14% 的柔色底也能看出渐变方向） */
function softGradient(gradient: string, alpha = 0.14): string {
  const stops = stopsOf(gradient)
  if (stops.length < 2) return gradient
  const parts = stops.map((hex, index) => {
    const pct = stops.length === 2 ? index * 100 : index * 50
    return `rgb(${rgbOf(hex)} / ${alpha}) ${pct}%`
  })
  return `linear-gradient(135deg, ${parts.join(', ')})`
}

/** 窗口底色：把主题色做成三层低透明度大范围雾（顶部厚、左下/右下薄），
 *  纯色主题三团同色，渐变主题从三色里各取一团——雾的边缘全羽化，不出现色块边界；
 *  最底仍是墨黑，卡片和文字的对比度不受影响。 */
function bgTint(accent: string, gradient?: string): string {
  const stops = gradient ? stopsOf(gradient) : []
  const top = stops[0] ?? accent
  const left = stops[1] ?? accent
  const right = stops[2] ?? stops[stops.length - 1] ?? accent
  return [
    `radial-gradient(135% 72% at 50% -18%, rgb(${rgbOf(top)} / 0.28), transparent 72%)`,
    `radial-gradient(105% 62% at -4% 42%, rgb(${rgbOf(left)} / 0.17), transparent 76%)`,
    `radial-gradient(115% 66% at 104% 86%, rgb(${rgbOf(right)} / 0.14), transparent 78%)`,
    `radial-gradient(170% 90% at 50% 128%, rgb(${rgbOf(right)} / 0.09), transparent 70%)`,
    `radial-gradient(160% 78% at 50% 120%, rgb(242 243 245 / 0.03), transparent 64%)`,
    'var(--ink-950)',
  ].join(', ')
}

export function applyAccent(color?: string) {
  const hit = findAccent(color ?? '') ?? { accent: ACCENTS[0], gradient: '' }
  const { accent, gradient } = hit
  const root = document.documentElement
  // 整个系统的底色跟着主题走：三层雾 + 墨底（--c-bg 在 tokens 里也有一份默认金色版）
  root.style.setProperty('--c-bg', bgTint(accent.color, gradient || undefined))
  root.style.setProperty('--c-accent', accent.color)
  root.style.setProperty('--c-accent-rgb', rgbOf(accent.color))
  root.style.setProperty('--c-accent-hover', accent.hover)
  root.style.setProperty('--c-accent-soft', `rgb(${rgbOf(accent.color)} / 0.14)`)
  root.style.setProperty('--c-accent-grad', gradient || accent.color)
  // 文字用的渐变：走水平方向（90deg）。字标/昵称这种短文本如果跟着 135deg 斜着铺，
  // 一行字只占渐变的一小段，看着还是「单色带点脏」；水平横跨整行才能一眼看出三色。
  if (gradient) {
    const stops = stopsOf(gradient)
    root.style.setProperty('--c-accent-grad-text', stops.length >= 2
      ? `linear-gradient(90deg, ${stops.map((hex, i) => `${hex} ${stops.length === 2 ? i * 100 : i * 50}%`).join(', ')})`
      : gradient)
  } else {
    root.style.removeProperty('--c-accent-grad-text')
  }
  // 填充变量：纯色主题回落成 token 里的单色（删掉内联就等于默认），渐变主题换成整条渐变，
  // 这样所有 background: var(--c-accent-fill) 的元素（含短按钮、标签、进度条）一起吃到渐变。
  if (gradient) {
    root.style.setProperty('--c-accent-fill', gradient)
    root.style.setProperty('--c-accent-soft-fill', softGradient(gradient))
  } else {
    root.style.removeProperty('--c-accent-fill')
    root.style.removeProperty('--c-accent-soft-fill')
  }
  root.dataset.accent = accent.key
  if (gradient) root.dataset.accentGrad = 'true'
  else delete root.dataset.accentGrad
}