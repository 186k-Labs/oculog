// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
import { createHash } from 'node:crypto'
import { createReadStream, lstatSync, readdirSync } from 'node:fs'
import path from 'node:path'

/*
 * The Claude Code collector. A session log is one JSON object a line. An assistant line may ask for a tool call; a
 * later line carries that call's result. Only a call whose result came back without an error is evidence: an edit the
 * person rejected, or one that failed, never reached the file.
 *
 * An Edit or a Write names the file and carries the text the assistant wrote: direct evidence. A shell command's
 * here-document carries text too, but not always the file it went to: weaker evidence, matched by text alone.
 */
export interface AiText { session: string; at: number; file: string; text: string; via: 'edit' | 'shell'; log: string; line: number }
export interface ShellCommand { session: string; at: number; command: string; log: string; line: number }
export interface LogVisitor {
  text?(t: AiText): void
  shell?(c: ShellCommand): void
  /** Something a person typed to the assistant: the direction the work was given. */
  instruction?(session: string, at: number): void
}
/** What reading one log found about the log itself. */
export interface LogHealth { file: string; lines: number; unreadable: number; first: number | null; last: number | null; backwards: number; unconfirmed: number; rejected: number; sessions: number }
export interface ReadState { log: string; session: string; line: number; pending: Map<string, (() => void)[]>; top: number; ids: Set<string>; used: Set<string>; health: LogHealth }
export const newState = (log: string, session = path.basename(log, '.jsonl')): ReadState => ({ log, session, line: 0, pending: new Map(), top: -Infinity, ids: new Set(), used: new Set(), health: { file: log, lines: 0, unreadable: 0, first: null, last: null, backwards: 0, unconfirmed: 0, rejected: 0, sessions: 0 } })
/*
 * Entries of one log are not always in time order: a summary written when a long session is compacted carries the
 * date of what it summarises. Counted for the curious; measured on real logs, it is not a sign of editing.
 */
export const ORDER_SLACK_MS = 5 * 60_000

/** Every session log under a folder. Links are not followed: a link can point anywhere, or back at itself. */
export function logFiles(dir: string): string[] {
  const out: string[] = []
  const walk = (d: string, depth: number) => {
    if (depth > 12) return
    for (const n of readdirSync(d)) { const p = path.join(d, n), s = lstatSync(p); if (s.isSymbolicLink()) continue; if (s.isDirectory()) walk(p, depth + 1); else if (s.isFile() && n.endsWith('.jsonl')) out.push(p) }
  }
  walk(dir, 0)
  return out.sort()
}

const HEREDOC = /<<-?\s*['"]?([A-Za-z_][A-Za-z0-9_]*)['"]?[^\n]*\n([\s\S]*?)\n[ \t]*\1(?![A-Za-z0-9_])/g
/** The bodies of a command's here-documents: text the assistant wrote through the shell. */
export function heredocs(command: string): string[] { return command.length > 2_000_000 || command.split('<<').length > 200 ? [] : [...command.matchAll(HEREDOC)].map(m => m[2]) }
/** What an edit added: its new lines, less the lines it only carried over from the text it replaced. */
export function added(oldText: string, newText: string): string {
  const had = new Set(oldText.split('\n').map(l => l.trim()))
  return newText.split('\n').filter(l => !had.has(l.trim())).join('\n')
}

interface Line { type?: string; timestamp?: string; sessionId?: string; isMeta?: boolean; isSidechain?: boolean; message?: { content?: unknown } }
type Block = { type?: string; id?: string; tool_use_id?: string; is_error?: boolean; name?: string; input?: Record<string, unknown>; text?: string }

/** What one log line holds, given to the visitor once its tool call is confirmed. */
export function visitLine(raw: string, st: ReadState, v: LogVisitor) {
  st.line++; st.health.lines++
  if (!raw.trim()) return
  if (!raw.includes('tool_use') && !raw.includes('tool_result') && !raw.includes('"user"')) return
  let d: Line
  try { d = JSON.parse(raw) as Line } catch { st.health.unreadable++; return }
  const at = d.timestamp ? Date.parse(d.timestamp) : NaN, id = d.sessionId ?? st.session, line = st.line
  if (Number.isNaN(at)) return
  if (d.sessionId && !st.ids.has(d.sessionId)) { st.ids.add(d.sessionId); st.health.sessions = st.ids.size }
  if (at + ORDER_SLACK_MS < st.top) st.health.backwards++
  st.top = Math.max(st.top, at); st.health.first = Math.min(st.health.first ?? at, at); st.health.last = Math.max(st.health.last ?? at, at)
  const content = d.message?.content
  if (d.type === 'user') {
    if (Array.isArray(content)) for (const b of content as Block[]) {
      if (b.type !== 'tool_result' || !b.tool_use_id) continue
      const waiting = st.pending.get(b.tool_use_id)
      if (!waiting) continue
      st.pending.delete(b.tool_use_id)
      if (b.is_error) st.health.rejected++; else for (const emit of waiting) emit()
    }
    if (d.isMeta || d.isSidechain) return
    const typed = typeof content === 'string' ? content : Array.isArray(content) ? (content as Block[]).filter(b => b.type === 'text').map(b => b.text ?? '').join('\n') : ''
    // Not what the tools or the app itself put there.
    if (typed.trim() && !/^<(local-command|command-name|system-reminder|task-notification)/.test(typed.trim())) v.instruction?.(id, at)
    return
  }
  if (d.type !== 'assistant' || !Array.isArray(content)) return
  for (const b of content as Block[]) {
    if (b.type !== 'tool_use' || !b.input) continue
    const i = b.input, s = (k: string) => (typeof i[k] === 'string' ? (i[k] as string) : ''), emits: (() => void)[] = []
    const put = (file: string, text: string, via: AiText['via']) => { if (text) emits.push(() => v.text?.({ session: id, at, file, text, via, log: st.log, line })) }
    if (b.name === 'Edit') put(s('file_path'), added(s('old_string'), s('new_string')), 'edit')
    else if (b.name === 'Write') put(s('file_path'), s('content'), 'edit')
    else if (b.name === 'NotebookEdit') put(s('notebook_path'), s('new_source'), 'edit')
    else if (b.name === 'MultiEdit' && Array.isArray(i.edits)) for (const e of i.edits as { old_string?: unknown; new_string?: unknown }[]) put(s('file_path'), added(typeof e.old_string === 'string' ? e.old_string : '', typeof e.new_string === 'string' ? e.new_string : ''), 'edit')
    else if (b.name === 'Bash') { const c = s('command'); if (c) { emits.push(() => v.shell?.({ session: id, at, command: c, log: st.log, line })); for (const body of heredocs(c)) put('', body, 'shell') } }
    if (!emits.length) continue
    if (!b.id || st.used.has(b.id)) { st.health.unconfirmed++; continue }   // no id, or an id used twice: not a real call
    st.used.add(b.id); st.pending.set(b.id, emits)
  }
}

/**
 * A file's lines, split on the newline byte and nothing else. (The usual line readers also split on U+2028 and
 * U+2029, which JSON leaves unescaped inside text: one log entry would arrive as two broken halves.)
 */
export const MAX_LINE = 256 * 1024 * 1024
export async function* linesOf(file: string): AsyncGenerator<string> {
  let rest = ''
  for await (const chunk of createReadStream(file, { encoding: 'utf8' })) {
    const parts = (rest + chunk).split('\n')
    rest = parts.pop() ?? ''
    if (rest.length > MAX_LINE) rest = rest.slice(0, 64)   // no log entry is this long: keep a stub, which won't parse
    for (const p of parts) yield p.endsWith('\r') ? p.slice(0, -1) : p
  }
  if (rest) yield rest
}
export async function readLogs(files: string[], v: LogVisitor): Promise<LogHealth[]> {
  const out: LogHealth[] = []
  for (const f of files) {
    const st = newState(f)
    for await (const line of linesOf(f)) visitLine(line, st, v)
    st.health.unconfirmed += st.pending.size   // asked for, never answered: the log ends before the result
    out.push(st.health)
  }
  return out
}

/** One pass over a log's bytes: its size, hash, line count, the hash of what it began with, and whether it concerns us. */
export interface Inspected { size: number; sha256: string; lines: number; prefix: string | null; relevant: boolean; first: string | null; last: string | null }
const STAMP = /"timestamp":"(\d{4}-\d\d-\d\dT[\d:.]+Z)"/g
export function inspect(file: string, needles: string[], prefixBytes: number | null): Promise<Inspected> {
  return new Promise((res, rej) => {
    const h = createHash('sha256'), ns = needles.filter(Boolean).map(n => Buffer.from(n)), keep = Math.max(64, ...ns.map(n => n.length))
    let size = 0, lines = 0, prefix: string | null = prefixBytes === 0 ? createHash('sha256').digest('hex') : null, relevant = false, tail = Buffer.alloc(0), first: string | null = null, last: string | null = null
    createReadStream(file).on('data', chunk => {
      const c = chunk as Buffer
      if (prefixBytes !== null && prefix === null && size + c.length >= prefixBytes) { const p = h.copy(); p.update(c.subarray(0, prefixBytes - size)); prefix = p.digest('hex') }
      h.update(c); size += c.length
      for (let i = c.indexOf(10); i !== -1; i = c.indexOf(10, i + 1)) lines++
      const window = Buffer.concat([tail, c])
      if (!relevant) relevant = ns.some(n => window.includes(n))
      for (const m of window.toString('latin1').matchAll(STAMP)) { first ??= m[1]; if (!last || m[1] > last) last = m[1]; if (m[1] < first) first = m[1] }
      tail = window.subarray(Math.max(0, window.length - keep))
    }).on('end', () => res({ size, sha256: h.digest('hex'), lines, prefix, relevant, first, last })).on('error', rej)
  })
}
