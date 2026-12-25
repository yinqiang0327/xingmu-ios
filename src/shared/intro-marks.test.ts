import { afterEach, describe, expect, it, vi } from 'vitest'
import { IntroMarks } from './intro-marks'

function memory() {
  let stored: string | null = null
  return {
    marks: new IntroMarks(() => stored, value => { stored = value }),
    raw: () => stored,
  }
}

describe('片头片尾标记', () => {
  afterEach(() => vi.restoreAllMocks())

  it('按「剧 + 线路」各存一条，互不覆盖', () => {
    const { marks } = memory()
    marks.saveManual('db-1', 'a', 90, undefined)
    marks.saveManual('db-1', 'b', 95, undefined)
    expect(marks.manual('db-1', 'a')?.intro).toBe(90)
    expect(marks.manual('db-1', 'b')?.intro).toBe(95)
  })

  it('同一条线路再标一次是覆盖，不是新增', () => {
    const { marks, raw } = memory()
    marks.saveManual('db-1', 'a', 90, undefined)
    marks.saveManual('db-1', 'a', 88, undefined)
    expect(marks.load()).toHaveLength(1)
    expect(marks.manual('db-1', 'a')?.intro).toBe(88)
  })

  it('没重标的那一侧沿用旧值（只标片头不影响已存的片尾）', () => {
    const { marks } = memory()
    marks.saveManual('db-1', 'a', 90, 300)
    marks.saveManual('db-1', 'a', 85, undefined)
    const entry = marks.manual('db-1', 'a')
    expect(entry?.intro).toBe(85)
    expect(entry?.outroLength).toBe(300)
  })

  it('继承源是同剧其他线路里最近一次人工标记', () => {
    const now = vi.spyOn(Date, 'now')
    const { marks } = memory()
    now.mockReturnValue(1_000)
    marks.saveManual('db-1', 'a', 90, undefined)
    now.mockReturnValue(2_000)
    marks.saveManual('db-1', 'b', 80, undefined)
    expect(marks.inherited('db-1', 'c')?.source).toBe('b')
    now.mockReturnValue(3_000)
    marks.saveManual('db-1', 'a', 70, undefined)
    expect(marks.inherited('db-1', 'c')?.source).toBe('a')
    now.mockRestore()
  })

  it('继承来的记录不作为继承源，避免值在线路之间层层传染', () => {
    const now = vi.spyOn(Date, 'now')
    const { marks } = memory()
    now.mockReturnValue(1_000)
    marks.saveManual('db-1', 'a', 90, undefined)
    now.mockReturnValue(2_000)
    marks.saveManual('db-1', 'b', 80, undefined)
    marks.seed('db-1', 'c', 80, undefined)
    expect(marks.inherited('db-1', 'd')?.source).toBe('b')
    now.mockRestore()
  })

  it('seed 只落一次，之后归用户自己管', () => {
    const { marks } = memory()
    marks.saveManual('db-1', 'a', 90, undefined)
    marks.seed('db-1', 'b', 90, undefined)
    expect(marks.load()).toHaveLength(2)
    marks.seed('db-1', 'b', 70, undefined)
    expect(marks.load().filter(entry => entry.source === 'b')[0].intro).toBe(90)
  })

  it('清除只清本条线路', () => {
    const { marks } = memory()
    marks.saveManual('db-1', 'a', 90, undefined)
    marks.saveManual('db-1', 'b', 95, undefined)
    marks.clear('db-1', 'a')
    expect(marks.manual('db-1', 'a')).toBeUndefined()
    expect(marks.manual('db-1', 'b')?.intro).toBe(95)
  })

  it('上限 300 条，继承来的先被淘汰', () => {
    const { marks } = memory()
    for (let i = 0; i < 305; i++) marks.saveManual('db-' + i, 'a', 90, undefined)
    marks.seed('db-seed', 'a', 90, undefined)
    expect(marks.load()).toHaveLength(300)
    expect(marks.manual('db-seed', 'a')).toBeUndefined()
  })

  it('坏数据不炸，直接当没有', () => {
    let stored = '{not json'
    const marks = new IntroMarks(() => stored, value => { stored = value })
    expect(marks.load()).toEqual([])
    expect(marks.manual('db-1', 'a')).toBeUndefined()
  })
})