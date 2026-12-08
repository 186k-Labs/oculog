// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { ofKind, readJournal, record } from './journal.ts'
import { canon, globToRegExp, privateDir, safeRef, writePrivate } from './util.ts'

/*
 * What a store knows about its repository. The store is never inside the repository: it holds private evidence
 * (session logs carry prompts, other projects' work and sometimes keys).
 *
 * Settings decide what is counted, so they are evidence too: every change is an entry in the journal, and a report
 * prints the rules it was made under. config.json is a copy for reading; editing it by hand is allowed and recorded.
 */
export interface Config {
  repo: string
  /** Where the AI assistant keeps its session logs (Claude Code: ~/.claude/projects). */
  logs: string
  /** The ref an inventory is computed for. */
  ref: string
  /** Commit authors that are agents acting without a person at the keyboard (regular expressions on "name <email>"). */
  bots: string[]
  /** Files nobody authored: lockfiles, build output, generator scaffolding. */
  generated: string[]
  /** Other people's work kept in the repository, with its own licence. */
  thirdParty: string[]
  /** Besides the repository's own path, text that marks a session log as being about this repository. */
  scope: string[]
}
export const DEFAULTS: Omit<Config, 'repo'> = {
  logs: path.join(homedir(), '.claude', 'projects'),
  ref: 'HEAD',
  bots: ['\\[bot\\]', 'dependabot', 'github-actions'],
  generated: ['**/package-lock.json', 'package-lock.json', '**/yarn.lock', 'yarn.lock', '**/pnpm-lock.yaml', 'pnpm-lock.yaml', '**/*.min.js', '**/*.min.css', 'next-env.d.ts', '**/*.map', '**/dist/**', '**/build/**'],
  thirdParty: ['**/vendor/**', 'vendor/**', '**/third_party/**', '**/node_modules/**', '**/LICENSE*', 'LICENSE*', '**/fonts/**'],
  scope: [],
}
export const defaultStore = (repo: string) => path.join(homedir(), '.oculog', path.basename(path.resolve(repo)))
const file = (store: string) => path.join(store, 'config.json')
const list = (v: unknown, what: string): string[] => { if (!Array.isArray(v) || v.some(x => typeof x !== 'string' || !x)) throw new Error(`${what} is a list of text.`); return v as string[] }

/** Settings a person or a file may give, made safe or refused. */
export function checked(c: Config): Config {
  const out: Config = { repo: path.resolve(String(c.repo)), logs: path.resolve(String(c.logs)), ref: safeRef(String(c.ref)), bots: list(c.bots, 'bots'), generated: list(c.generated, 'generated'), thirdParty: list(c.thirdParty, 'thirdParty'), scope: list(c.scope ?? [], 'scope') }
  for (const b of out.bots) { try { new RegExp(b, 'i') } catch { throw new Error(`The bot pattern “${b}” isn’t a regular expression.`) } if (b.length > 200) throw new Error('A bot pattern is at most 200 characters.') }
  for (const g of [...out.generated, ...out.thirdParty]) globToRegExp(g)
  return out
}
export function saveConfig(store: string, c: Config, why = 'set by command', now?: Date): Config {
  const ok = checked(c)
  privateDir(store)
  record(store, 'config', { config: ok, why }, now)
  writePrivate(file(store), JSON.stringify(ok, null, 2) + '\n')
  return ok
}
export function loadConfig(store: string): Config {
  const last = ofKind<{ config: Config }>(readJournal(store), 'config').at(-1)
  if (!last) throw new Error(`No store at ${store}. Run: oculog init --repo <path> --store ${store}`)
  const current = checked({ ...DEFAULTS, ...last.data.config })
  // A hand edit is taken up, checked, and written into the journal: it can't change the rules unseen.
  if (existsSync(file(store))) {
    let edited: Config | null = null
    try { edited = checked({ ...DEFAULTS, ...(JSON.parse(readFileSync(file(store), 'utf8')) as Config) }) } catch (e) { throw new Error(`config.json can’t be used: ${e instanceof Error ? e.message : e}`) }
    if (canon(edited) !== canon(current)) return saveConfig(store, edited, 'config.json was edited by hand')
  }
  return current
}
/** Every setting this store has had, oldest first. */
export const configHistory = (store: string) => ofKind<{ config: Config; why: string }>(readJournal(store), 'config').map(e => ({ at: e.at, n: e.n, why: e.data.why, config: e.data.config }))
