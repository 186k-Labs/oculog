// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
import { existsSync, realpathSync } from 'node:fs'
import path from 'node:path'
import type { Config } from './config.ts'
import { ofKind, readJournal, record, type Entry } from './journal.ts'
import { inspect, logFiles } from './logs.ts'
import { git } from './util.ts'

/*
 * The seal on the session logs. A log only grows: what it held at one seal it must still begin with at the next. Each
 * seal writes every log's size, line count and hash into the journal. From then on:
 *
 *   a sealed log that is missing, or no longer begins the way it did  → the record is broken from that log's first
 *       entry onward. Lines with no AI record after that are UNKNOWN, not "no AI record": removing evidence can't make
 *       work look human-made.
 *   an entry dated before a seal that didn't contain it                → set aside. Evidence can't be slipped in
 *       afterwards with an old date.
 *
 * The first seal has nothing to compare with: it takes the logs as it finds them. Seal early, and anchor the journal.
 */
export interface Sealed { size: number; sha256: string; lines: number; first: string | null; last: string | null }
export interface Ledger { dir: string; files: Record<string, Sealed> }
export interface Finding { level: 'alert' | 'note'; text: string }
export interface Seal {
  /** Logs about this repository, read for evidence (absolute paths). */
  use: string[]
  /** Logs set aside whole: they no longer begin the way they were sealed. */
  rewritten: string[]
  gone: string[]
  /** How many logs under the folder are about something else and were left unread. */
  unrelated: number
  ledger: Ledger
  /** An entry at this line of this log can't be older than this: the last seal that didn't hold it. */
  notBefore: (log: string, line: number) => number
  /** No AI record after this time proves nothing: evidence from then on is missing or altered. */
  brokenSince: number | null
  firstSealedAt: string | null
  findings: Finding[]
}
/** The text that marks a log as being about this repository: where it is on disk, and what its host calls it. */
export function needles(c: Config): string[] {
  const real = existsSync(c.repo) ? realpathSync(c.repo) : c.repo
  const origin = existsSync(c.repo) ? git(c.repo, ['remote', 'get-url', 'origin'], { allowFail: true }).trim() : ''
  const slug = /[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(origin)?.[1] ?? ''
  return [...new Set([c.repo, real, slug, ...c.scope])].filter(n => n.length >= 6)
}

export async function sealLogs(store: string, c: Config, o: { all?: boolean } = {}): Promise<Seal> {
  // Logs are known by their path inside the folder, so moving the folder, or pointing at a copy of it, changes nothing:
  // the copy must still hold every sealed log, beginning the way it did.
  const past = ofKind<Ledger>(readJournal(store), 'logs') as Entry<Ledger>[], before = past.at(-1)?.data.files ?? {}
  const found = existsSync(c.logs) ? logFiles(c.logs) : [], ns = needles(c), files: Record<string, Sealed> = {}
  const use: string[] = [], rewritten: string[] = [], findings: Finding[] = []
  let unrelated = 0, brokenSince: number | null = null
  const broke = (first: string | null) => { const t = first ? Date.parse(first) : 0; brokenSince = brokenSince === null ? t : Math.min(brokenSince, t) }
  for (const f of found) {
    const rel = path.relative(c.logs, f), was = before[rel]
    const i = await inspect(f, ns, was ? was.size : null)
    if (!was && !i.relevant && !o.all) { unrelated++; continue }
    if (was && (i.size < was.size || i.prefix !== was.sha256)) {
      rewritten.push(f); broke(was.first)
      findings.push({ level: 'alert', text: `The session log ${rel} no longer begins the way it did when it was sealed: it was edited or replaced. Its evidence is set aside.` })
      files[rel] = was   // the seal keeps what it saw: a rewritten log doesn't get a fresh start
      continue
    }
    files[rel] = { size: i.size, sha256: i.sha256, lines: i.lines, first: i.first, last: i.last }
    use.push(f)
  }
  const gone = Object.keys(before).filter(rel => !found.includes(path.join(c.logs, rel)))
  for (const rel of gone) { files[rel] = before[rel]; broke(before[rel].first); findings.push({ level: 'alert', text: `The session log ${rel} was sealed and is now missing.` }) }
  if (brokenSince !== null) findings.unshift({ level: 'alert', text: `Evidence is missing or altered from ${new Date(brokenSince).toISOString().slice(0, 10)} on. Lines written since then with no AI record are counted UNKNOWN: their record can’t be relied on.` })
  const lastDir = past.at(-1)?.data.dir
  if (lastDir && lastDir !== c.logs) findings.push({ level: 'note', text: `The logs are now read from ${c.logs}; they were sealed at ${lastDir}. Each log is still checked against its seal.` })
  if (!found.length) findings.push({ level: 'alert', text: `No session logs at ${c.logs}. Nothing here can show that an assistant wrote anything.` })
  // For each log, how many lines each past seal held.
  const history = past.map(e => ({ at: Date.parse(e.at), files: e.data.files }))
  const notBefore = (log: string, line: number) => {
    const rel = path.relative(c.logs, log)
    for (let k = history.length - 1; k >= 0; k--) if ((history[k].files[rel]?.lines ?? 0) < line) return history[k].at
    return -Infinity
  }
  return { use, rewritten, gone, unrelated, ledger: { dir: c.logs, files }, notBefore, brokenSince, firstSealedAt: past[0]?.at ?? null, findings }
}
/** Write the seal into the journal. */
export const recordSeal = (store: string, s: Seal, now?: Date) => record<Ledger>(store, 'logs', s.ledger, now)
