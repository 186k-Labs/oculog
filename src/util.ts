// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
import { createHash } from 'node:crypto'
import { chmodSync, createReadStream, mkdirSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

export const VERSION = '0.1.0'

export function sha256File(path: string): Promise<string> {
  return new Promise((res, rej) => {
    const h = createHash('sha256')
    createReadStream(path).on('data', d => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', rej)
  })
}
export const sha256 = (s: string | Uint8Array) => createHash('sha256').update(s).digest('hex')

/** Hash the first `bytes` of a file: what an append-only file must still begin with. */
export function sha256Prefix(path: string, bytes: number): Promise<string> {
  return new Promise((res, rej) => {
    const h = createHash('sha256')
    if (bytes <= 0) return res(h.digest('hex'))
    createReadStream(path, { end: bytes - 1 }).on('data', d => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', rej)
  })
}
/** JSON with its keys in order, so the same facts always hash the same. */
export function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`
  if (v && typeof v === 'object') return `{${Object.keys(v as object).filter(k => (v as Record<string, unknown>)[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`).join(',')}}`
  return JSON.stringify(v ?? null)
}
/** The store holds private evidence: only its owner may read it. */
export function privateDir(dir: string) { mkdirSync(dir, { recursive: true, mode: 0o700 }); try { chmodSync(dir, 0o700) } catch { /* a file system without modes */ } }
export function writePrivate(file: string, data: string | Uint8Array) { writeFileSync(file, data, { mode: 0o600 }) }

/*
 * Git is run on repositories this tool doesn't trust: no hooks, no file-system monitor, no external diff or text
 * conversion programs, and nothing a caller passes can be read as an option.
 */
const SAFE = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'protocol.ext.allow=never', '-c', 'diff.external=', '-c', 'core.pager=cat']
/** A ref a person may name: never something git would read as an option. */
export function safeRef(ref: string): string {
  if (!/^[A-Za-z0-9_][\w./@^~{}-]*$/.test(ref) || ref.includes('..')) throw new Error(`“${ref}” isn’t a ref this tool will pass to git.`)
  return ref
}
/** Run git in a repository. Throws with git's own words when it fails. */
export function git(repo: string, args: string[], o: { allowFail?: boolean } = {}): string {
  const r = spawnSync('git', ['-C', repo, ...SAFE, ...args], { encoding: 'utf8', maxBuffer: 1 << 30, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_EXTERNAL_DIFF: '' } })
  if (r.status !== 0 && !o.allowFail) throw new Error(`git ${args.slice(0, 3).join(' ')} failed: ${(r.stderr || '').trim().split('\n').at(-1)}`)
  return r.stdout ?? ''
}

/** A glob (**, *, ?) as a regular expression over a repository path. */
export function globToRegExp(glob: string): RegExp {
  let re = ''
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]
    if (c === '*') {
      if (glob[i + 1] === '*') { re += '.*'; i++; if (glob[i + 1] === '/') i++ } else re += '[^/]*'
    } else if (c === '?') re += '[^/]'
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${re}$`)
}
export const matcher = (globs: string[]) => { const rs = globs.map(globToRegExp); return (p: string) => rs.some(r => r.test(p)) }

/** Flags after the command: --name value, or --name alone for true. */
export function flags(argv: string[]): { _: string[]; [k: string]: string | boolean | string[] } {
  const out: { _: string[]; [k: string]: string | boolean | string[] } = { _: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith('--')) { const next = argv[i + 1]; if (next !== undefined && !next.startsWith('--')) { out[a.slice(2)] = next; i++ } else out[a.slice(2)] = true }
    else out._.push(a)
  }
  return out
}
export const today = (d = new Date()) => d.toISOString().slice(0, 10)
