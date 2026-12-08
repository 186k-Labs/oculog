#!/usr/bin/env node
// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
import { existsSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { anchor, trust } from './anchor.ts'
import { DEFAULTS, defaultStore, loadConfig, saveConfig, type Config } from './config.ts'
import { addDeclaration } from './declare.ts'
import { head, readJournal } from './journal.ts'
import { addClearance, addMark, addSpecimen, gaps, loadMarks } from './marks.ts'
import { inventory, verifyStore } from './run.ts'
import { snapshot } from './snapshot.ts'
import { VERSION, flags, git } from './util.ts'

const HELP = `oculog ${VERSION}: a provenance record for work made with AI

  oculog init      --repo <path> [--store <path>] [--logs <path>] [--ref <ref>]
  oculog config    [--ref <ref>] [--logs <path>] [--bots "a,b"] [--generated "a,b"] [--third-party "a,b"] [--scope "a,b"]
  oculog snapshot  [--no-logs]      keep the repository and its session logs as they are now
  oculog scan      [--all-logs]     seal the logs, then say what the record shows for each line and file
  oculog anchor    --tsa <address> [--ca <root.pem>]    have an outside authority timestamp the journal's hash
  oculog trust     --anchor <entry> --ca <root.pem>     check an anchor's signature against its root, and keep the root
  oculog verify                     check everything in the store against the journal
  oculog head                       the journal's latest hash: give it to someone else to hold
  oculog declare   --path <glob> --made human|ai|both|third-party --how "…" --by "…"
  oculog marks add --name "…" [--kind name|logo|tagline|character] [--made human|ai|both] [--how "…"]
                       [--goods "…"] [--files a,b] [--first-use YYYY-MM-DD] --by "…"
  oculog marks clearance --name "…" --note "what was searched, what was found"
  oculog marks specimen  --name "…" (--url <address> | --file <path>) [--note "…"]
  oculog marks list

Every command takes --store <path>, or --repo <path> to use that repository's default store (~/.oculog/<name>).
The store is private: it holds session logs. Two things ever leave this computer, and only when asked: the journal's
hash (anchor), and the request for a public page (marks specimen --url).`

const str = (v: unknown) => (typeof v === 'string' ? v : '')
const list = (v: unknown) => str(v).split(',').map(s => s.trim()).filter(Boolean)
/** A path with links resolved, even when its last parts don't exist yet. */
function real(p: string): string {
  let cur = path.resolve(p), tail = ''
  while (!existsSync(cur) && path.dirname(cur) !== cur) { tail = path.join(path.basename(cur), tail); cur = path.dirname(cur) }
  return path.join(realpathSync(cur), tail)
}
function storeOf(f: ReturnType<typeof flags>): string {
  if (str(f.store)) return path.resolve(str(f.store))
  if (process.env.OCULOG_STORE) return path.resolve(process.env.OCULOG_STORE)
  const repo = str(f.repo) || git(process.cwd(), ['rev-parse', '--show-toplevel'], { allowFail: true }).trim()
  if (!repo) throw new Error('Which store? Give --store <path> or --repo <path>, or run this inside the repository.')
  return defaultStore(repo)
}
const who = (c: Config, f: ReturnType<typeof flags>) => str(f.by) || git(c.repo, ['config', 'user.name'], { allowFail: true }).trim()

async function main(argv: string[]) {
  const [cmd, ...rest] = argv, f = flags(rest), say = (s: string) => console.log(s)
  if (!cmd || cmd === 'help' || cmd === '--help') return say(HELP)
  if (cmd === '--version') return say(VERSION)
  if (cmd === 'init') {
    const repo = path.resolve(str(f.repo) || '.')
    const top = git(repo, ['rev-parse', '--show-toplevel'], { allowFail: true }).trim()
    if (!top) throw new Error(`${repo} isn’t a git repository.`)
    const named = str(f.store) || process.env.OCULOG_STORE
    const store = named ? path.resolve(named) : defaultStore(top)
    if ((real(store) + path.sep).startsWith(real(top) + path.sep)) throw new Error('Keep the store outside the repository: it holds private session logs that must never be committed.')
    if (readJournal(store).length) throw new Error(`There is already a store at ${store}. Change its settings with: oculog config`)
    const c = saveConfig(store, { ...DEFAULTS, repo: top, ...(str(f.logs) ? { logs: path.resolve(str(f.logs)) } : {}), ...(str(f.ref) ? { ref: str(f.ref) } : {}) }, 'store created')
    git(top, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${c.ref}^{commit}`])
    say(`Store ready at ${store}`)
    if (!existsSync(c.logs)) say(`No session logs at ${c.logs}: a scan will find no AI record until --logs points at them.`)
    return say('Next: oculog scan (it seals the logs), then oculog anchor, so the dates here don’t rest on this computer alone.')
  }
  const store = storeOf(f)
  if (cmd === 'verify') {
    const v = await verifyStore(store)
    for (const p of v.problems) console.error(`PROBLEM  ${p}`)
    for (const n of v.notes) say(`note     ${n}`)
    if (v.problems.length) { process.exitCode = 1; return say(`\n${v.problems.length} problem${v.problems.length === 1 ? '' : 's'}. This store is not as it was written.`) }
    return say(`\n${v.entries} journal entries, ${v.snapshots} snapshots, ${v.reports} reports, ${v.anchors} anchors: everything matches the journal.\nHead ${v.head}`)
  }
  if (cmd === 'head') return say(head(readJournal(store)) ?? 'The journal is empty.')
  const c = loadConfig(store)
  if (cmd === 'config') {
    const next: Config = { ...c, ...(str(f.ref) ? { ref: str(f.ref) } : {}), ...(str(f.logs) ? { logs: path.resolve(str(f.logs)) } : {}), ...(f.bots !== undefined ? { bots: list(f.bots) } : {}), ...(f.generated !== undefined ? { generated: list(f.generated) } : {}), ...(f['third-party'] !== undefined ? { thirdParty: list(f['third-party']) } : {}), ...(f.scope !== undefined ? { scope: list(f.scope) } : {}) }
    if (JSON.stringify(next) !== JSON.stringify(c)) { saveConfig(store, next); say('Settings changed, and the change is in the journal.') }
    return say(JSON.stringify(loadConfig(store), null, 2))
  }
  if (cmd === 'snapshot') {
    const s = await snapshot(store, c, { logs: f['no-logs'] !== true })
    say(`Snapshot kept: ${s.dir}\n${s.files} files hashed. ${s.logs} session logs about this repository archived; ${s.unrelated} about other work left out.`)
    for (const x of s.findings) say(`ALERT    ${x}`)
    if (s.secrets) say(`\nThe archived logs hold about ${s.secrets} things that look like keys or tokens. Keep this folder private, and change those keys before anyone else is given the archive.`)
    return say('Copy it somewhere else too: one disk is one accident.')
  }
  if (cmd === 'scan' || cmd === 'inventory') {
    const { inv, dir } = await inventory(store, { say, allLogs: f['all-logs'] === true })
    const t = inv.totals, authored = t['NO-AI-RECORD'] + t['AI-DIRECTED'] + t['AI-AUTONOMOUS'] + t.UNKNOWN
    say(`\nOf ${authored.toLocaleString('en-US')} lines and files with an author:`)
    for (const k of ['NO-AI-RECORD', 'AI-DIRECTED', 'AI-AUTONOMOUS', 'UNKNOWN'] as const) say(`  ${k.padEnd(14)} ${String(t[k]).padStart(8)}  ${(authored ? (100 * t[k]) / authored : 0).toFixed(1)}%`)
    for (const x of inv.findings) say(`${x.level === 'alert' ? 'ALERT   ' : 'note    '} ${x.text}`)
    return say(`\nReport: ${path.join(dir, 'inventory.md')}`)
  }
  if (cmd === 'anchor') {
    const a = await anchor(store, { tsa: str(f.tsa), ca: str(f.ca) || undefined })
    return say(`Anchored: journal entries 1 to ${a.of} existed by ${a.time}, by ${a.tsa}.\nThe authority’s signature was ${a.signature}${a.signature === 'checked' ? '' : ' (give its root certificate with --ca to check it)'}. Only the hash ${a.head.slice(0, 16)}… was sent.`)
  }
  if (cmd === 'trust') {
    const r = trust(store, Number(str(f.anchor)), str(f.ca))
    return say(`The signature on the anchor of entry ${r.of} checks against that root (sha256 ${r.sha256.slice(0, 16)}…). The root is kept, and verify checks it from now on.`)
  }
  if (cmd === 'declare') {
    const d = addDeclaration(store, { path: str(f.path), made: str(f.made), how: str(f.how), by: who(c, f) })
    return say(`Declared by ${d.by} on ${d.at.slice(0, 10)}: ${d.path} was made by ${d.made}. It is in the journal and can’t be withdrawn, only followed by another.`)
  }
  if (cmd === 'marks') {
    const sub = f._[0], name = str(f.name)
    if (sub === 'add') { const m = addMark(store, { name, kind: str(f.kind) || undefined, made: str(f.made) || undefined, how: str(f.how), goods: str(f.goods), files: list(f.files), firstUse: str(f['first-use']) || undefined, by: who(c, f) }); return say(`Added “${m.name}”. Still missing: ${gaps(m).join('; ') || 'nothing'}.`) }
    if (sub === 'clearance') { addClearance(store, name, str(f.note)); return say(`Clearance note kept for “${name}”.`) }
    if (sub === 'specimen') { const s = await addSpecimen(store, name, { file: str(f.file) || undefined, url: str(f.url) || undefined, note: str(f.note) }); return say(`Specimen kept for “${name}”: ${s.file} (sha256 ${s.sha256.slice(0, 16)}…), kept ${s.at}.\nThis shows what this computer was given at that time. A copy held by an independent archive is stronger.`) }
    if (sub === 'list' || !sub) { const ms = loadMarks(store); if (!ms.length) return say('No marks yet.'); for (const m of ms) say(`${m.name}  [${m.kind}, made by ${m.made}]  clearance ${m.clearance.length}, specimens ${m.specimens.length}${gaps(m).length ? `\n    missing: ${gaps(m).join('; ')}` : ''}`); return }
    throw new Error('marks takes: add, clearance, specimen or list')
  }
  throw new Error(`Unknown command “${cmd}”. Run: oculog help`)
}
main(process.argv.slice(2)).catch(e => { console.error(e instanceof Error ? e.message : String(e)); process.exitCode = 1 })
