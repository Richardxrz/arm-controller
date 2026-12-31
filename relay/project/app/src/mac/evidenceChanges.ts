import type {Project, Recording} from '../project.ts'
import {defaultGrade, type Category, type EvidenceMap, type Grade} from '../workspaceState.ts'

export type EvidenceValue = {grade: Grade; note: string; explicit: boolean}
export type EvidenceChange = {
  key: Category
  before: EvidenceValue | null
  after: EvidenceValue | null
  gradeChanged: boolean
  explicitChanged: boolean
  noteChange: 'same' | 'added' | 'removed' | 'changed' | 'unpaired'
}
export type EvidenceClip = {
  index: number
  name: string
  date: string
  started: string | null
  sourceStart: number | null
  sampleHz: number | null
  frames: number
  incompleteFrom: number | null
}
export type EvidenceRevision = {
  frame: number
  side: 'both' | 'before' | 'after'
  changes: EvidenceChange[]
}
export type EvidenceHistory = {
  before: EvidenceClip | null
  after: EvidenceClip | null
  reason: 'paired' | 'unmatched' | 'ambiguous' | 'no-trace'
  revisions: EvidenceRevision[]
}
export type EvidenceComparison = {current: EvidenceChange[]; history: EvidenceHistory[]}

const groups: readonly Category[] = ['body', 'payload', 'motors', 'geometry']

// null 表示没有可对照的版本。已有版本中未填写的组使用默认等级，单独保留是否显式标注。
function value(map: EvidenceMap | null, key: Category): EvidenceValue | null {
  if (map === null) return null
  const row = Object.hasOwn(map, key) ? map[key] : undefined
  return row ? {grade: row.grade, note: row.note, explicit: true}
    : {grade: defaultGrade[key], note: '', explicit: false}
}

function compareGroups(left: EvidenceMap | null, right: EvidenceMap | null): EvidenceChange[] {
  const result: EvidenceChange[] = []
  for (const key of groups) {
    const before = value(left, key), after = value(right, key)
    if (!before || !after) {
      result.push({key, before, after, gradeChanged: false, explicitChanged: false, noteChange: 'unpaired'})
      continue
    }
    const gradeChanged = before.grade !== after.grade
    const explicitChanged = before.explicit !== after.explicit
    const noteChange = before.note === after.note ? 'same'
      : !before.note ? 'added' : !after.note ? 'removed' : 'changed'
    if (gradeChanged || explicitChanged || noteChange !== 'same')
      result.push({key, before, after, gradeChanged, explicitChanged, noteChange})
  }
  return result
}

function identify(clip: Recording, index: number) {
  const {name, date, trace} = clip
  const info: EvidenceClip = {
    index, name, date, frames: clip.frames.length,
    started: trace?.started ?? null, sourceStart: trace?.sourceStart ?? null,
    sampleHz: trace?.sampleHz ?? null, incompleteFrom: trace?.incompleteFrom ?? null
  }
  return {clip, info}
}
type Item = ReturnType<typeof identify>

function sameOrigin(a: EvidenceClip, b: EvidenceClip) {
  return a.started !== null && a.started === b.started && a.sourceStart === b.sourceStart &&
    a.sampleHz === b.sampleHz
}

// 已经唯一匹配的来源还须核对整条时间线。同一帧下标在有缺口的不同时间线上可能含义不同。
// 不访问样本值、历史设置或事件描述。
function sameTimeline(a: Recording, b: Recording) {
  if (a.name !== b.name || a.date !== b.date || a.frames.length !== b.frames.length) return false
  for (let i = 0; i < a.frames.length; i++) {
    const x = a.frames[i], y = b.frames[i]
    if (x.t !== y.t || !!x.cut !== !!y.cut) return false
  }
  return true
}

function known(item: Item | null) {
  const trace = item?.clip.trace
  if (!trace) return []
  const end = trace.incompleteFrom
  return end === null ? trace.revisions : trace.revisions.filter(row => row.frame < end)
}

// 工程解码器保证版本起始帧严格递增。只比较相同的起始帧，不用相邻版本补齐缺口。
function compareRevisions(a: Item | null, b: Item | null): EvidenceRevision[] {
  const left = known(a), right = known(b)
  const result: EvidenceRevision[] = []
  let i = 0, j = 0
  while (i < left.length || j < right.length) {
    const x = left[i], y = right[j]
    const side = x && y && x.frame === y.frame ? 'both'
      : !y || (x && x.frame < y.frame) ? 'before' : 'after'
    const frame = side === 'after' ? y.frame : x.frame
    const before = side === 'after' ? null : left[i++].evidence
    const after = side === 'before' ? null : right[j++].evidence
    const changes = compareGroups(before, after)
    if (changes.length) result.push({frame, side, changes})
  }
  return result
}

/** 仅比较已校验的工程元数据。按当前工程的片段顺序列出，再附上另一侧未配对的片段。
 * 片段下标、版本起始帧和首个缺失帧均从 0 开始。完整且无变化的配对会被省略。
 */
export function compareEvidence(now: Project, next: Project): EvidenceComparison {
  const current = compareGroups(now.workspace?.evidence ?? {}, next.workspace?.evidence ?? {})
  const history: EvidenceHistory[] = []
  const left = now.clips.map(identify), right = next.clips.map(identify)
  const paired = new Set<number>()

  function append(a: Item | null, b: Item | null, reason: EvidenceHistory['reason']) {
    const before = a?.info ?? null, after = b?.info ?? null
    const revisions = compareRevisions(a, b)
    if (reason === 'paired' && !revisions.length &&
        before?.incompleteFrom === null && after?.incompleteFrom === null) return
    history.push({before, after, reason, revisions})
  }

  // 没有稳定片段 ID。同源副本即使名称不同也不依赖列表位置或名称猜测归属。
  function conflict(item: Item) {
    if (!item.clip.trace) return 'no-trace'
    const same = (other: Item) => sameOrigin(item.info, other.info)
    return left.filter(same).length > 1 || right.filter(same).length > 1 ? 'ambiguous' : null
  }
  for (const a of left) {
    const reason = conflict(a)
    const b = reason ? undefined : right.find(item => sameOrigin(a.info, item.info))
    if (b && sameTimeline(a.clip, b.clip)) {
      paired.add(b.info.index)
      append(a, b, 'paired')
    } else append(a, null, reason ?? 'unmatched')
  }
  for (const b of right) {
    if (!paired.has(b.info.index)) append(null, b, conflict(b) ?? 'unmatched')
  }
  return {current, history}
}
