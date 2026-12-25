/**
 * 片头片尾手工标记，按「剧 + 线路」各存一条，互不覆盖。
 *
 * 与 TV 端 `playback/IntroMarks.kt` 同一份规则：读取优先级由调用方拼装
 * （手动 > 源章节 > 继承 > 本地学习），这里只回答两个问题：
 *  - 本条线路有没有人工标过（manual）
 *  - 同剧其他线路里，最近一次人工标的是哪条（inherited，用作继承源）
 *
 * `seeded` 的记录是从别的线路继承来的，manualAt 恒为 0，永远不作为继承源，
 * 否则值会在线路之间层层传染、越漂越远。
 */
export type IntroMark = {
  itemId: string
  source: string
  /** 片头结束位置（秒）。 */
  intro?: number
  /** 片尾长度（秒），相对结尾倒数。 */
  outroLength?: number
  /** 人工标记时间戳；继承来的记录为 0。 */
  manualAt: number
  seeded: boolean
}

const MAX_ENTRIES = 300

export class IntroMarks {
  constructor(
    private readonly read: () => string | null,
    private readonly write: (value: string) => void,
  ) {}

  /** 本条线路的人工标记。 */
  manual(itemId: string, source: string): IntroMark | undefined {
    return this.load().find(entry => entry.itemId === itemId && entry.source === source && entry.manualAt > 0)
  }

  /** 同剧里「最近一次人工标记」，且不是本条线路：用作继承源。 */
  inherited(itemId: string, source: string): IntroMark | undefined {
    return this.load()
      .filter(entry => entry.itemId === itemId && entry.source !== source && entry.manualAt > 0)
      .reduce<IntroMark | undefined>((best, entry) => (best === undefined || entry.manualAt > best.manualAt ? entry : best), undefined)
  }

  /** 用户亲手标记：覆盖本条线路，并刷新 manualAt。 */
  saveManual(itemId: string, source: string, intro?: number, outroLength?: number) {
    if (intro === undefined && outroLength === undefined) return
    const entries = this.load()
    const index = entries.findIndex(entry => entry.itemId === itemId && entry.source === source)
    const previous = entries[index]
    const merged: IntroMark = {
      itemId,
      source,
      intro: intro ?? previous?.intro,
      outroLength: outroLength ?? previous?.outroLength,
      manualAt: Date.now(),
      seeded: false,
    }
    if (index >= 0) entries[index] = merged
    else entries.push(merged)
    this.save(entries)
  }

  /** 从同剧其他线路继承：只在还没有这条记录时落一次盘，之后归用户自己管。 */
  seed(itemId: string, source: string, intro?: number, outroLength?: number) {
    if (intro === undefined && outroLength === undefined) return
    const entries = this.load()
    if (entries.some(entry => entry.itemId === itemId && entry.source === source)) return
    entries.push({ itemId, source, intro, outroLength, manualAt: 0, seeded: true })
    this.save(entries)
  }

  clear(itemId: string, source: string) {
    this.save(this.load().filter(entry => !(entry.itemId === itemId && entry.source === source)))
  }

  load(): IntroMark[] {
    const stored = this.read()
    if (!stored) return []
    const rows = parseRows(stored)
    return rows.flatMap((fields): IntroMark[] => {
      if (fields.length < 6) return []
      const [rawItem, rawSource, rawIntro, rawOutro, rawAt, rawSeeded] = fields
      if (typeof rawItem !== 'string' || typeof rawSource !== 'string') return []
      const intro = positive(rawIntro)
      const outroLength = positive(rawOutro)
      if (intro === undefined && outroLength === undefined) return []
      return [{
        itemId: rawItem,
        source: rawSource,
        intro,
        outroLength,
        manualAt: Number.isFinite(Number(rawAt)) ? Number(rawAt) : 0,
        seeded: Number(rawSeeded) === 1,
      }]
    })
  }

  /** 上限 300 条；按 manualAt 倒序保留，继承来的（manualAt=0）最先被淘汰。 */
  private save(entries: IntroMark[]) {
    const kept = [...entries].sort((a, b) => b.manualAt - a.manualAt).slice(0, MAX_ENTRIES)
    this.write(JSON.stringify(kept.map(entry => [entry.itemId, entry.source, entry.intro ?? null, entry.outroLength ?? null, entry.manualAt, entry.seeded ? 1 : 0])))
  }
}

function positive(value: unknown) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : undefined
}

function parseRows(stored: string): unknown[][] {
  try {
    const parsed: unknown = JSON.parse(stored)
    return Array.isArray(parsed) ? parsed.filter(Array.isArray) as unknown[][] : []
  } catch {
    return []
  }
}