import { useCallback, useMemo, useState } from 'react'
import type { Playback } from '../contract/types'
import { clock } from '../contract/rules'
import { IntroMarks, type IntroMark } from '../shared/intro-marks'

/**
 * 片头片尾标记的渲染层入口：本地存储 + 优先级拼装。
 *
 * 优先级（用户拍板）：手动 > 源章节 > 继承 > 学习。
 * 「学习」是按剧累计的统计值，属于兜底，不参与这里的权威值。
 */
const STORAGE_KEY = 'xingmu.intro-marks.v1'
/** 片头结束点的有效区间：开头 3 秒之后、结尾前 1 分钟之内。 */
const INTRO_MIN = 3
const INTRO_TAIL = 60
/** 片尾长度的有效区间：结尾前 10 秒到 10 分钟之间。 */
const OUTRO_MIN = 10
const OUTRO_MAX = 600

let store: IntroMarks | undefined

function marksStore(): IntroMarks {
  if (!store) {
    store = new IntroMarks(
      () => { try { return window.localStorage.getItem(STORAGE_KEY) } catch { return null } },
      value => { try { window.localStorage.setItem(STORAGE_KEY, value) } catch { /* 隐私模式忽略 */ } },
    )
  }
  return store
}

export type ResolvedMarks = {
  /** 片头区间（秒）。 */
  intro?: { start: number; end: number }
  /** 片尾开始位置（秒，绝对值）。 */
  outro?: number
  /** 本条线路没有人工值，采用的是同剧其他线路的最近一次人工标记。 */
  inherited: boolean
}

const validIntroEnd = (value: number | undefined, duration: number) =>
  value !== undefined && Number.isFinite(value) && value >= INTRO_MIN && value <= duration - INTRO_TAIL ? value : undefined

const validOutroLength = (value: number | undefined, duration: number) =>
  value !== undefined && Number.isFinite(value) && value >= OUTRO_MIN && value <= OUTRO_MAX && value < duration - INTRO_TAIL ? value : undefined

/** 权威片头/片尾：本条线路手动 > 本条线路源章节 > 同剧最近一次手动（继承）。 */
export function resolveMarks(itemId: string, source: string, playback: Playback | undefined, duration: number): ResolvedMarks {
  if (!playback || !itemId || !source || !(duration > 0)) return { inherited: false }
  const marks = marksStore()
  const manual = marks.manual(itemId, source)
  const inheritedMark = manual ? undefined : marks.inherited(itemId, source)

  let introEnd = validIntroEnd(manual?.intro, duration)
  let outroLength = validOutroLength(manual?.outroLength, duration)
  if (introEnd === undefined && playback.intro) {
    introEnd = validIntroEnd(playback.intro.end, duration)
  }
  if (outroLength === undefined && playback.outro !== undefined) {
    outroLength = validOutroLength(duration - playback.outro, duration)
  }
  const inheritedIntro = validIntroEnd(inheritedMark?.intro, duration)
  const inheritedOutro = validOutroLength(inheritedMark?.outroLength, duration)
  if (introEnd === undefined) introEnd = inheritedIntro
  if (outroLength === undefined) outroLength = inheritedOutro

  const adopted = (inheritedIntro !== undefined && introEnd === inheritedIntro) || (inheritedOutro !== undefined && outroLength === inheritedOutro)
  if (adopted && inheritedMark) marks.seed(itemId, source, inheritedMark.intro, inheritedMark.outroLength)

  const outro = outroLength !== undefined && duration - outroLength > (introEnd ?? 0) ? duration - outroLength : undefined
  return {
    intro: introEnd !== undefined ? { start: 0, end: introEnd } : undefined,
    outro,
    inherited: adopted,
  }
}

export type MarkResult = { ok: boolean; message: string }

export type IntroMarksHandle = {
  marks: ResolvedMarks
  manual: IntroMark | undefined
  inherited: IntroMark | undefined
  /** 这条线路是否具备标记条件（有剧 id、有线路 key、拿到时长）。 */
  canMark: boolean
  markIntro(position: number): MarkResult
  markOutro(position: number): MarkResult
  clear(): void
}

/**
 * @param itemId 剧 id
 * @param source  线路 key（同一部剧换线路是另一条记录）
 * @param playback 当前线路的播放数据（源章节兜底）
 * @param duration 当前时长（秒），拿不到时不允许标记
 */
export function useIntroMarks(itemId: string, source: string | undefined, playback: Playback | undefined, duration: number): IntroMarksHandle {
  const [revision, setRevision] = useState(0)
  const key = source ?? ''
  const canMark = Boolean(itemId) && Boolean(key) && duration > 0

  const marks = useMemo(
    () => resolveMarks(itemId, key, playback, duration),
    // revision 参与依赖：标记变化后强制重算
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [itemId, key, playback, duration, revision],
  )
  const manual = useMemo(() => (canMark ? marksStore().manual(itemId, key) : undefined), [itemId, key, canMark, revision])
  const inherited = useMemo(
    () => (canMark && !manual ? marksStore().inherited(itemId, key) : undefined),
    [itemId, key, canMark, manual, revision],
  )

  const markIntro = useCallback((position: number): MarkResult => {
    if (!itemId || !key) return { ok: false, message: '这条线路不支持片头标记' }
    if (!(duration > 0)) return { ok: false, message: '还没拿到时长，稍等一下' }
    if (position < INTRO_MIN || position > duration - INTRO_TAIL) return { ok: false, message: '片头点在 3 秒之后、结尾前 1 分钟之内' }
    marksStore().saveManual(itemId, key, position, undefined)
    setRevision(value => value + 1)
    return { ok: true, message: '已标记片头 ' + clock(position) }
  }, [itemId, key, duration])

  const markOutro = useCallback((position: number): MarkResult => {
    if (!itemId || !key) return { ok: false, message: '这条线路不支持片尾标记' }
    if (!(duration > 0)) return { ok: false, message: '还没拿到时长，稍等一下' }
    const length = duration - position
    if (!(validOutroLength(length, duration) !== undefined)) return { ok: false, message: '片尾点在结尾前 10 秒到 10 分钟之间' }
    marksStore().saveManual(itemId, key, undefined, length)
    setRevision(value => value + 1)
    return { ok: true, message: '已标记片尾 -' + clock(length) }
  }, [itemId, key, duration])

  const clear = useCallback(() => {
    if (!itemId || !key) return
    marksStore().clear(itemId, key)
    setRevision(value => value + 1)
  }, [itemId, key])

  return { marks, manual, inherited, canMark, markIntro, markOutro, clear }
}