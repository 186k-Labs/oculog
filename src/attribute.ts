// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { DEFAULTS, type Config } from './config.ts'
import { addedBy, authors, blame, datedBeforeParent, filesAt, resolve, type BlameLine } from './gitread.ts'
import { logFiles, readLogs, type LogHealth } from './logs.ts'
import type { Finding } from './seal.ts'
import { VERSION, canon, git, globToRegExp, sha256, sha256File } from './util.ts'

/*
 * The attribution. For every line alive at the ref, git blame names its commit; the engine then asks whether a session
 * log shows an assistant writing that text before that commit. It records facts and how strong the record is. It never
 * says what the law makes of them.
 *
 * Classes (docs/taxonomy.md):
 *   NO-AI-RECORD   no record that an assistant wrote it, in a period the sealed logs cover. This is not "human": it is
 *                  the absence of a record. A person may declare it theirs (grade C); the tool never does.
 *   AI-DIRECTED    an assistant wrote it in a session a person directed    (A: same file; B: same text, file unknown)
 *   AI-AUTONOMOUS  committed by an agent's own account                     (B)
 *   GENERATED      lockfiles, build output                                 (by rule)
 *   THIRD-PARTY    other people's work kept in the repository              (by rule)
 *   UNKNOWN        before the logs begin, where the logs are missing or altered, or a binary nobody has declared
 * A person changing what the assistant wrote is not detected yet: a changed line shows as NO-AI-RECORD.
 * TRIVIAL lines (blank, a lone bracket) carry no authorship and are counted apart.
 */
export type Class = 'NO-AI-RECORD' | 'AI-DIRECTED' | 'AI-AUTONOMOUS' | 'GENERATED' | 'THIRD-PARTY' | 'UNKNOWN' | 'TRIVIAL'
export type Grade = 'A' | 'B' | 'C' | '-'
export const CLASSES: Class[] = ['NO-AI-RECORD', 'AI-DIRECTED', 'AI-AUTONOMOUS', 'GENERATED', 'THIRD-PARTY', 'UNKNOWN', 'TRIVIAL']

/** A commit may be made a little before its last edit is logged (clocks, a commit hook): allow this much. */
export const SLACK_MS = 10 * 60_000
/** A text-only match needs a line long enough not to be a coincidence. */
export const MIN_TEXT_ONLY = 24

export const norm = (s: string) => s.trim().replace(/\s+/g, ' ')
export const trivial = (s: string) => { const t = norm(s); return t.length < 4 || /^[\s{}()[\];,<>/*'"`+\-=:.|&]*$/.test(t) }

interface Seen { at: number; session: string }
/** What the logs show for each line of text we care about: by file when the log names one, else by text alone. */
export class Evidence {
  byFile = new Map<string, Map<string, Seen>>()   // text → file path → earliest
  byText = new Map<string, Seen>()                // text → earliest, from the shell (no file named)
  sessions = new Map<string, { edits: number; instructions: number; first: number; last: number }>()
  earliest = Infinity
  private wanted: Set<string>
  constructor(wanted: Set<string>) { this.wanted = wanted }
  touch(session: string, at: number, k: 'edits' | 'instructions') {
    const s = this.sessions.get(session) ?? { edits: 0, instructions: 0, first: at, last: at }
    s[k]++; s.first = Math.min(s.first, at); s.last = Math.max(s.last, at); this.sessions.set(session, s)
    this.earliest = Math.min(this.earliest, at)
  }
  add(session: string, at: number, file: string, text: string) {
    this.touch(session, at, 'edits')
    for (const raw of text.split('\n')) {
      const t = norm(raw)
      if (!this.wanted.has(t)) continue
      const keep = (old: Seen | undefined) => (!old || at < old.at ? { at, session } : old)
      this.byText.set(t, keep(this.byText.get(t)))
      if (file) { const m = this.byFile.get(t) ?? new Map<string, Seen>(); m.set(file, keep(m.get(file))); this.byFile.set(t, m) }
    }
  }
  private same(file: string, t: string): Seen | null {
    const tail = `/${file}`
    let best: Seen | null = null
    for (const [f, seen] of this.byFile.get(t) ?? []) if ((f === file || f.endsWith(tail)) && (!best || seen.at < best.at)) best = seen
    return best
  }
  /** The record that an assistant wrote this line of this file before its commit, and how strong it is. */
  find(file: string, text: string, commitTime: number): { grade: 'A' | 'B'; session: string } | null {
    const t = norm(text), limit = commitTime + SLACK_MS, same = this.same(file, t)
    if (same && same.at <= limit) return { grade: 'A', session: same.session }
    const any = this.byText.get(t)
    return any && any.at <= limit && t.length >= MIN_TEXT_ONLY ? { grade: 'B', session: any.session } : null
  }
  /** An assistant wrote this line to this file, but only after the commit that holds it says it was made. */
  after(file: string, text: string, commitTime: number): boolean { const s = this.same(file, norm(text)); return !!s && s.at > commitTime + SLACK_MS }
}

export interface FileResult { path: string; kind: 'text' | 'asset'; lines: number; counts: Partial<Record<Class, number>>; gradeA: number; gradeB: number; note?: string }
export interface Rule { kind: 'bot' | 'generated' | 'third-party'; pattern: string; standard: boolean; lines: number }
export interface Inventory {
  tool: string; toolDigest: string; made: string; repo: string; ref: string; commit: string
  logs: { dir: string; files: number; unrelated: number; digest: string; earliest: string | null; sessions: number; instructions: number; edits: number; rejected: number; unconfirmed: number; setAside: number; firstSealed: string | null }
  totals: Record<Class, number>; gradeA: number; gradeB: number
  /** Lines an assistant wrote to the same file, but logged after the commit's own date. */
  afterCommit: number
  /** Lines held by a commit dated before its own parent. */
  oddDates: { lines: number; commits: string[] }
  rules: Rule[]
  findings: Finding[]
  files: FileResult[]
  caveats: string[]
  /** The same commit, logs and rules give the same digest on any machine: how a second person checks this one. */
  resultDigest: string
}
export interface ScanOptions {
  say?: (s: string) => void
  /** The logs to read (default: every log under the folder). */
  logs?: string[]
  unrelated?: number
  notBefore?: (log: string, line: number) => number
  brokenSince?: number | null
  firstSealed?: string | null
  findings?: Finding[]
  now?: Date
}

const first = (m: Map<string, { at: number; session: string }>, k: string, at: number, session: string) => { const old = m.get(k); if (!old || at < old.at) m.set(k, { at, session }) }
const isBot = (c: Config) => { const rs = c.bots.map(b => new RegExp(b, 'i')); return (author: string, mail: string) => rs.some(r => r.test(`${author} <${mail}>`)) }
/** A hash of this tool's own source: a report says which code made it. */
export function toolDigest(): string {
  const dir = import.meta.dirname
  return sha256(readdirSync(dir).filter(n => n.endsWith('.ts')).sort().map(n => `${sha256(readFileSync(path.join(dir, n)))}  ${n}`).join('\n'))
}

export function classifyLine(l: BlameLine, file: string, ev: Evidence, bot: (a: string, m: string) => boolean, brokenSince: number | null = null): { cls: Class; grade: Grade; after?: boolean } {
  if (trivial(l.text)) return { cls: 'TRIVIAL', grade: '-' }
  if (bot(l.author, l.mail)) return { cls: 'AI-AUTONOMOUS', grade: 'B' }
  const hit = ev.find(file, l.text, l.time)
  if (hit) return { cls: 'AI-DIRECTED', grade: hit.grade }
  const after = ev.after(file, l.text, l.time) || undefined
  if (l.time < ev.earliest) return { cls: 'UNKNOWN', grade: '-', after }
  if (brokenSince !== null && l.time >= brokenSince) return { cls: 'UNKNOWN', grade: '-', after }
  return { cls: 'NO-AI-RECORD', grade: 'B', after }
}

export async function scan(c: Config, o: ScanOptions = {}): Promise<Inventory> {
  const say = o.say ?? (() => {}), now = o.now ?? new Date()
  const commit = resolve(c.repo, c.ref), files = filesAt(c.repo, commit)
  const bot = isBot(c), brokenSince = o.brokenSince ?? null, findings: Finding[] = [...(o.findings ?? [])]
  const rules: (Rule & { test: (p: string) => boolean })[] = [
    ...c.generated.map(g => { const r = globToRegExp(g); return { kind: 'generated' as const, pattern: g, standard: DEFAULTS.generated.includes(g), lines: 0, test: (p: string) => r.test(p) } }),
    ...c.thirdParty.map(g => { const r = globToRegExp(g); return { kind: 'third-party' as const, pattern: g, standard: DEFAULTS.thirdParty.includes(g), lines: 0, test: (p: string) => r.test(p) } }),
  ]
  const ruleFor = (p: string) => rules.find(r => r.kind === 'third-party' && r.test(p)) ?? rules.find(r => r.test(p)) ?? null
  // 1. Blame every text file that someone authored.
  const blamed = new Map<string, BlameLine[]>(), wanted = new Set<string>()
  for (const f of files) {
    if (f.binary || ruleFor(f.path)) continue
    const lines = blame(c.repo, commit, f.path)
    blamed.set(f.path, lines)
    for (const l of lines) if (!trivial(l.text)) wanted.add(norm(l.text))
  }
  say(`${files.length} files at ${commit.slice(0, 8)}; ${blamed.size} blamed, ${wanted.size} distinct lines to look for`)
  // 2. Read the logs once, keeping only text that survives, and the commands that name an asset.
  const assets = files.filter(f => f.binary && !ruleFor(f.path))
  const names = new Map<string, string[]>()   // base name → paths
  for (const a of assets) { const b = path.basename(a.path); names.set(b, [...(names.get(b) ?? []), a.path]) }
  const handled = new Map<string, { at: number; session: string }>()   // asset path → earliest command that named it
  const written = new Map<string, { at: number; session: string }>()   // asset path → earliest Write of it
  const ev = new Evidence(wanted), logs = o.logs ?? logFiles(c.logs)
  let setAside = 0
  // An entry dated before a seal that didn't hold it, or dated in the future, is not evidence.
  const sound = (log: string, line: number, at: number) => { if (at + SLACK_MS < (o.notBefore?.(log, line) ?? -Infinity) || at > now.getTime() + SLACK_MS) { setAside++; return false } return true }
  const health: LogHealth[] = await readLogs(logs, {
    text: t => {
      if (!sound(t.log, t.line, t.at)) return
      ev.add(t.session, t.at, t.file, t.text)
      if (t.file) for (const p of names.get(path.basename(t.file)) ?? []) if (t.file.endsWith(`/${p}`)) first(written, p, t.at, t.session)
    },
    shell: s => { if (sound(s.log, s.line, s.at)) for (const m of s.command.matchAll(/[\w@.\-]+\.[A-Za-z0-9]{2,5}/g)) for (const p of names.get(m[0]) ?? []) first(handled, p, s.at, s.session) },
    instruction: (session, at) => ev.touch(session, at, 'instructions'),
  })
  say(`${logs.length} session logs read; ${ev.sessions.size} sessions touched files`)
  // 3. Classify.
  const totals = Object.fromEntries(CLASSES.map(k => [k, 0])) as Record<Class, number>
  const out: FileResult[] = [], odd = datedBeforeParent(c.repo, commit), oddSeen = new Set<string>(), botLines = new Map<string, number>()
  let gradeA = 0, gradeB = 0, afterCommit = 0, oddLines = 0
  for (const f of files) {
    const r: FileResult = { path: f.path, kind: f.binary ? 'asset' : 'text', lines: 0, counts: {}, gradeA: 0, gradeB: 0 }
    const count = (cls: Class, n = 1) => { r.counts[cls] = (r.counts[cls] ?? 0) + n; totals[cls] += n }
    const rule = ruleFor(f.path)
    if (rule) {
      r.lines = f.binary ? 1 : git(c.repo, ['show', '--no-textconv', `${commit}:${f.path}`]).split('\n').length
      rule.lines += r.lines; r.note = `set aside by the rule ${rule.pattern}`
      count(rule.kind === 'third-party' ? 'THIRD-PARTY' : 'GENERATED', r.lines)
    } else if (f.binary) {
      // An asset is one unit. Its record: who committed it first, and whether an AI session wrote or handled it before.
      r.lines = 1
      const a = addedBy(c.repo, commit, f.path), limit = (a?.time ?? 0) + SLACK_MS
      const w = written.get(f.path), h = handled.get(f.path)
      if (a && bot(a.author, a.mail)) { count('AI-AUTONOMOUS'); r.gradeB++; r.note = 'first committed by an agent account' }
      else if (w && w.at <= limit) { count('AI-DIRECTED'); r.gradeA++; r.note = 'written by an assistant in a session' }
      else if (h && h.at <= limit) { count('AI-DIRECTED'); r.gradeB++; r.note = 'named in a command an assistant ran before it was committed' }
      else { count('UNKNOWN'); r.note = 'no record of how it was made: declare it' }
    } else {
      const lines = blamed.get(f.path) ?? []
      r.lines = lines.length
      for (const l of lines) {
        const k = classifyLine(l, f.path, ev, bot, brokenSince)
        count(k.cls)
        if (k.grade === 'A') r.gradeA++; else if (k.grade === 'B' && k.cls !== 'NO-AI-RECORD') r.gradeB++
        if (k.after) afterCommit++
        if (k.cls !== 'TRIVIAL' && odd.has(l.commit)) { oddLines++; oddSeen.add(l.commit) }
        if (k.cls === 'AI-AUTONOMOUS') { const who = c.bots.find(b => new RegExp(b, 'i').test(`${l.author} <${l.mail}>`)) ?? ''; botLines.set(who, (botLines.get(who) ?? 0) + 1) }
      }
    }
    gradeA += r.gradeA; gradeB += r.gradeB
    out.push(r)
  }
  // 4. What a reader should question: the rules this was made under, dates that don't add up, logs that look edited.
  const allRules: Rule[] = [...c.bots.map(b => ({ kind: 'bot' as const, pattern: b, standard: DEFAULTS.bots.includes(b), lines: botLines.get(b) ?? 0 })), ...rules.map(({ test: _t, ...r }) => r)]
  const people = authors(c.repo, commit), authored = totals['NO-AI-RECORD'] + totals['AI-DIRECTED'] + totals['AI-AUTONOMOUS'] + totals.UNKNOWN
  if (people.length && people.every(p => c.bots.some(b => new RegExp(b, 'i').test(p)))) findings.push({ level: 'alert', text: 'The agent-account patterns match every author in the history: no commit here is counted as a person’s.' })
  const own = allRules.filter(r => !r.standard && r.kind !== 'bot').reduce((n, r) => n + r.lines, 0)
  if (own && own > 0.2 * (authored + totals.GENERATED + totals['THIRD-PARTY'])) findings.push({ level: 'alert', text: `Rules added in this store set aside ${own.toLocaleString('en-US')} lines as generated or third-party: more than a fifth of the repository. They are listed below.` })
  if (oddLines) findings.push({ level: 'alert', text: `${oddLines.toLocaleString('en-US')} lines are held by ${oddSeen.size} commit${oddSeen.size === 1 ? '' : 's'} dated before their own parent (${[...oddSeen].slice(0, 5).map(h => h.slice(0, 8)).join(', ')}): a clock was wrong or a date was written by hand.` })
  if (afterCommit) findings.push({ level: 'note', text: `${afterCommit.toLocaleString('en-US')} lines have a record of an assistant writing them to the same file, but only after the date of the commit that holds them. Usually the assistant later rewrote a whole file that already had those lines; it is also what a backdated commit looks like. They are not counted as AI.` })
  if (setAside) findings.push({ level: 'alert', text: `${setAside.toLocaleString('en-US')} log entries were set aside: they are dated before a seal that didn’t contain them, or in the future.` })
  const torn = health.filter(h => h.unreadable > 1)
  if (torn.length) findings.push({ level: 'note', text: `${torn.length} log${torn.length === 1 ? ' has' : 's have'} more than one line that can’t be read (${torn.slice(0, 3).map(h => path.relative(c.logs, h.file)).join(', ')}).` })
  // The logs' identity: a digest of each file's own hash, so the inventory says exactly which evidence it read.
  const hashes: string[] = []
  for (const f of logs) hashes.push(`${await sha256File(f)}  ${path.relative(c.logs, f)}`)
  let instructions = 0, edits = 0
  for (const s of ev.sessions.values()) { instructions += s.instructions; edits += s.edits }
  const sum = (k: 'rejected' | 'unconfirmed') => health.reduce((n, h) => n + h[k], 0), digest = sha256(hashes.join('\n'))
  return {
    tool: `oculog ${VERSION}`, toolDigest: toolDigest(), made: now.toISOString(), repo: path.resolve(c.repo), ref: c.ref, commit,
    logs: { dir: c.logs, files: logs.length, unrelated: o.unrelated ?? 0, digest, earliest: Number.isFinite(ev.earliest) ? new Date(ev.earliest).toISOString() : null, sessions: ev.sessions.size, instructions, edits, rejected: sum('rejected'), unconfirmed: sum('unconfirmed'), setAside, firstSealed: o.firstSealed ?? null },
    totals, gradeA, gradeB, afterCommit, oddDates: { lines: oddLines, commits: [...oddSeen] }, rules: allRules, findings, files: out,
    caveats: [
      'NO-AI-RECORD means no record was found that an assistant wrote the line, in a period the logs cover. It is the absence of a record, not proof that a person wrote it.',
      'Edits an assistant made through scripts or commands that carry no text (sed, a formatter, a code generator) leave no line-level record and show as NO-AI-RECORD.',
      'A line an assistant wrote and a person then changed, even by one character, shows as NO-AI-RECORD.',
      'Only assistants whose logs were read are counted. Text pasted from a chat window, or written by another tool or on another computer, leaves no record here.',
      'A session log is a file on its owner’s computer. Before its first seal, nothing here can tell a real log from a careful forgery; the assistant’s provider holds the request ids that could.',
      'Commit dates are set by the author’s computer. The code host’s own records are the cross-check.',
      'Every date in this store comes from this computer’s clock, except where an outside timestamp (an anchor) bounds it.',
      'This is a record of facts for counsel. It states no legal conclusion.',
    ],
    resultDigest: sha256(canon({ commit, logs: digest, rules: allRules, brokenSince, files: out })),
  }
}
