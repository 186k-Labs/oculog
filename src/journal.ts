// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { canon, privateDir, sha256, writePrivate } from './util.ts'

/*
 * The journal: every fact the store holds, in the order it was recorded, each entry carrying the hash of the one
 * before. Marks, declarations, settings, snapshots, reports and log seals are all read back from here, so editing a
 * file in the store changes nothing and shows in `verify`.
 *
 * What a chain proves on its own: order, and that nothing in the middle was changed. What it can't: when. Whoever
 * holds the store can write a whole new journal with any dates. Only an outside witness fixes a date (anchor.ts), and
 * a date claimed here is only as good as the anchors either side of it.
 */
export interface Entry<T = unknown> { n: number; at: string; kind: string; data: T; prev: string | null; hash: string }
const file = (store: string) => path.join(store, 'journal.jsonl')
export const entryHash = (e: Omit<Entry, 'hash'>) => sha256(canon({ n: e.n, at: e.at, kind: e.kind, data: e.data, prev: e.prev }))
/** A clock may drift between two commands; it may not run backwards by more than this. */
export const CLOCK_SLACK_MS = 2 * 60_000

export function readJournal(store: string): Entry[] {
  if (!existsSync(file(store))) return []
  return readFileSync(file(store), 'utf8').split('\n').filter(Boolean).map((l, i) => { try { return JSON.parse(l) as Entry } catch { return { n: -1, at: '', kind: 'unreadable', data: i + 1, prev: null, hash: '' } } })
}
/** What is wrong with a journal. Empty: every entry is whole, in order, and follows the one before. */
export function checkJournal(es: Entry[]): string[] {
  const out: string[] = []
  es.forEach((e, i) => {
    const prev = i ? es[i - 1] : null
    if (e.kind === 'unreadable') return void out.push(`journal line ${e.data}: can’t be read`)
    if (e.n !== i + 1) out.push(`journal entry ${i + 1}: numbered ${e.n} (an entry was removed, added or moved)`)
    if (entryHash(e) !== e.hash) out.push(`journal entry ${e.n} (${e.kind}): its contents were changed after it was written`)
    if ((prev?.hash ?? null) !== e.prev) out.push(`journal entry ${e.n} (${e.kind}): doesn’t follow the entry before it`)
    if (prev && Date.parse(e.at) + CLOCK_SLACK_MS < Date.parse(prev.at)) out.push(`journal entry ${e.n} (${e.kind}): dated ${e.at}, before the entry it follows (${prev.at})`)
  })
  return out
}
export const head = (es: Entry[]) => es.at(-1)?.hash ?? null

/** Record a fact. Refuses when the journal is broken or the clock reads earlier than the last entry. */
export function record<T>(store: string, kind: string, data: T, now = new Date()): Entry<T> {
  const es = readJournal(store), bad = checkJournal(es)
  if (bad.length) throw new Error(`This store’s journal has been altered, so nothing more is added to it (${bad[0]}). Run: oculog verify`)
  const last = es.at(-1)
  if (last && now.getTime() + CLOCK_SLACK_MS < Date.parse(last.at)) throw new Error(`This computer’s clock reads ${now.toISOString()}, earlier than the last entry (${last.at}). Nothing is recorded with a date before what is already here.`)
  const body = { n: es.length + 1, at: now.toISOString(), kind, data: JSON.parse(canon(data)) as T, prev: last?.hash ?? null }
  const e: Entry<T> = { ...body, hash: entryHash(body) }
  privateDir(store)
  if (!existsSync(file(store))) writePrivate(file(store), '')
  appendFileSync(file(store), JSON.stringify(e) + '\n')
  return e
}
export const ofKind = <T>(es: Entry[], kind: string) => es.filter(e => e.kind === kind) as Entry<T>[]
