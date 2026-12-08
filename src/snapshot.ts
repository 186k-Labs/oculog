// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import type { Config } from './config.ts'
import { head, ofKind, readJournal, record } from './journal.ts'
import { linesOf } from './logs.ts'
import { recordSeal, sealLogs } from './seal.ts'
import { VERSION, git, privateDir, sha256, sha256File, writePrivate } from './util.ts'

/*
 * A snapshot: the repository and its evidence as they were, in files whose hashes are listed in a manifest. The
 * manifest's own hash goes into the journal, so a snapshot can't be swapped, redated or slipped in afterwards.
 * Nothing in git is changed: a bundle is a copy. Only the logs about this repository are archived, and they never
 * leave the machine.
 */
export const MANIFEST = 'MANIFEST.sha256'
export const snapshotsDir = (store: string) => path.join(store, 'snapshots')
export interface SnapshotEntry { name: string; manifest: string; logs: number; secrets: number }
export const listSnapshots = (store: string) => ofKind<SnapshotEntry>(readJournal(store), 'snapshot').map(e => e.data.name)

/** Things that look like keys. Counted, never shown: the archive is private, and its owner should know why. */
const SECRETS = [/sk-ant-[A-Za-z0-9_-]{20,}/g, /\bsk-[A-Za-z0-9]{32,}/g, /\bAKIA[0-9A-Z]{16}\b/g, /\bgh[pousr]_[A-Za-z0-9]{30,}/g, /-----BEGIN [A-Z ]*PRIVATE KEY-----/g, /\bxox[baprs]-[A-Za-z0-9-]{10,}/g, /\beyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/g]
export async function countSecrets(files: string[]): Promise<number> {
  let n = 0
  for (const f of files) for await (const line of linesOf(f)) for (const r of SECRETS) n += line.match(r)?.length ?? 0
  return n
}

export async function snapshot(store: string, c: Config, o: { logs?: boolean; now?: Date } = {}): Promise<{ dir: string; files: number; logs: number; unrelated: number; secrets: number; findings: string[] }> {
  const now = o.now ?? new Date(), name = now.toISOString().replace(/[:.]/g, '-').replace(/-\d{3}Z$/, 'Z')
  const dir = path.join(snapshotsDir(store), name)
  if (existsSync(dir)) throw new Error(`There is already a snapshot named ${name}.`)
  privateDir(snapshotsDir(store)); privateDir(dir)
  let logs = 0, unrelated = 0, secrets = 0, findings: string[] = []
  try {
    git(c.repo, ['bundle', 'create', path.join(dir, 'repo.bundle'), '--all'])
    git(c.repo, ['bundle', 'verify', path.join(dir, 'repo.bundle')])
    writePrivate(path.join(dir, 'refs.txt'), git(c.repo, ['for-each-ref', '--format=%(objectname) %(refname) %(committerdate:iso-strict)']))
    writePrivate(path.join(dir, 'status.txt'), git(c.repo, ['status', '--porcelain']))
    writePrivate(path.join(dir, 'uncommitted.patch'), git(c.repo, ['diff', '--no-ext-diff', '--no-textconv', 'HEAD'], { allowFail: true }))
    if (o.logs !== false && existsSync(c.logs)) {
      const seal = await sealLogs(store, c)
      logs = seal.use.length; unrelated = seal.unrelated; findings = seal.findings.map(f => f.text)
      if (logs) {
        // Names go through a list, each from "./": a folder may be named like an option.
        const list = path.join(dir, '.list')
        writePrivate(list, seal.use.map(f => `./${path.relative(c.logs, f)}`).join('\n') + '\n')
        const r = spawnSync('tar', ['-czf', path.join(dir, 'session-logs.tar.gz'), '-C', c.logs, '-T', list], { encoding: 'utf8' })
        rmSync(list)
        if (r.status !== 0) throw new Error(`The session logs couldn’t be archived: ${(r.stderr || '').trim().split('\n').at(-1)}`)
        secrets = await countSecrets(seal.use)
      }
      recordSeal(store, seal, now)
    }
    writePrivate(path.join(dir, 'snapshot.json'), JSON.stringify({ tool: `oculog ${VERSION}`, made: now.toISOString(), repo: path.resolve(c.repo), head: git(c.repo, ['rev-parse', 'HEAD']).trim(), journal: head(readJournal(store)), logs, likelySecrets: secrets }, null, 2) + '\n')
    const names = readdirSync(dir).filter(n => n !== MANIFEST).sort(), lines: string[] = []
    for (const n of names) lines.push(`${await sha256File(path.join(dir, n))}  ${n}`)
    writePrivate(path.join(dir, MANIFEST), lines.join('\n') + '\n')
    record<SnapshotEntry>(store, 'snapshot', { name, manifest: sha256(readFileSync(path.join(dir, MANIFEST))), logs, secrets }, now)
    return { dir, files: names.length, logs, unrelated, secrets, findings }
  } catch (e) { rmSync(dir, { recursive: true, force: true }); throw e }
}
