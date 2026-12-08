// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
import { git, safeRef } from './util.ts'

export interface BlameLine { n: number; commit: string; author: string; mail: string; time: number; text: string }
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

/** Every file at a ref, and whether git treats it as binary. */
export function filesAt(repo: string, ref: string): { path: string; binary: boolean }[] {
  const out: { path: string; binary: boolean }[] = []
  const parts = git(repo, ['diff', '--numstat', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', EMPTY_TREE, ref, '--']).split('\0')
  for (const p of parts) { const m = /^(-|\d+)\t(-|\d+)\t([\s\S]+)$/.exec(p); if (m) out.push({ path: m[3], binary: m[1] === '-' }) }
  return out.sort((a, b) => a.path.localeCompare(b.path))
}

/** Who last wrote each line of a file at a ref (git blame). Times are in milliseconds. */
export function blame(repo: string, ref: string, file: string): BlameLine[] {
  return parseBlame(git(repo, ['blame', '--line-porcelain', '--no-textconv', ref, '--', file]))
}
export function parseBlame(out: string): BlameLine[] {
  const lines: BlameLine[] = []
  let cur: Partial<BlameLine> = {}
  for (const l of out.split('\n')) {
    if (l.startsWith('\t')) { lines.push({ n: cur.n ?? 0, commit: cur.commit ?? '', author: cur.author ?? '', mail: cur.mail ?? '', time: cur.time ?? 0, text: l.slice(1) }); cur = {}; continue }
    const head = /^([0-9a-f]{40}) \d+ (\d+)/.exec(l)
    if (head) { cur.commit = head[1]; cur.n = Number(head[2]) }
    else if (l.startsWith('author ')) cur.author = l.slice(7)
    else if (l.startsWith('author-mail ')) cur.mail = l.slice(12).replace(/^<|>$/g, '')
    else if (l.startsWith('committer-time ')) cur.time = Number(l.slice(15)) * 1000
  }
  return lines
}

/** The commit that first added a file. */
export function addedBy(repo: string, ref: string, file: string): { commit: string; author: string; mail: string; time: number } | null {
  const l = git(repo, ['log', '--diff-filter=A', '--format=%H%x09%an%x09%ae%x09%ct', ref, '--', file], { allowFail: true }).trim().split('\n').filter(Boolean).at(-1)
  if (!l) return null
  const [commit, author, mail, t] = l.split('\t')
  return { commit, author, mail, time: Number(t) * 1000 }
}

/** A commit id for a ref, or a refusal: everything after this is given the id, never the name. */
export function resolve(repo: string, ref: string): string {
  const id = git(repo, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${safeRef(ref)}^{commit}`], { allowFail: true }).trim()
  if (!/^[0-9a-f]{40,64}$/.test(id)) throw new Error(`No commit at “${ref}”.`)
  return id
}
export function isAncestor(repo: string, older: string, newer: string): boolean { try { git(repo, ['merge-base', '--is-ancestor', older, newer]); return true } catch { return false } }

/** Commits whose own date is earlier than a parent's: a clock set back, or a date written by hand. */
export function datedBeforeParent(repo: string, commit: string, slackMs = 10 * 60_000): Set<string> {
  const time = new Map<string, number>(), parents = new Map<string, string[]>()
  for (const l of git(repo, ['log', '--format=%H %ct %P', commit]).split('\n')) { const [h, t, ...p] = l.split(' '); if (h) { time.set(h, Number(t) * 1000); parents.set(h, p.filter(Boolean)) } }
  const out = new Set<string>()
  for (const [h, ps] of parents) for (const p of ps) if ((time.get(p) ?? 0) - slackMs > (time.get(h) ?? 0)) out.add(h)
  return out
}
/** Everyone who authored a commit reachable from here, as "name <email>". */
export const authors = (repo: string, commit: string) => [...new Set(git(repo, ['log', '--format=%an <%ae>', commit]).split('\n').filter(Boolean))]
