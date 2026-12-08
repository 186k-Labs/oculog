// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { checkSignature, readReply, type Anchor, type AnchorRoot } from './anchor.ts'
import { scan, type Inventory } from './attribute.ts'
import { loadConfig, type Config } from './config.ts'
import { declarationsView, loadDeclarations } from './declare.ts'
import { isAncestor, resolve } from './gitread.ts'
import { CLOCK_SLACK_MS, checkJournal, entryHash, head, ofKind, readJournal, record, type Entry } from './journal.ts'
import { loadMarks, marksView, type Specimen } from './marks.ts'
import { writeReport } from './report.ts'
import { recordSeal, sealLogs } from './seal.ts'
import { MANIFEST, snapshotsDir, type SnapshotEntry } from './snapshot.ts'
import { canon, sha256, sha256File } from './util.ts'

export interface ScanEntry { ref: string; commit: string; resultDigest: string; dir: string; files: Record<string, string> }
/** When the store's dates stop resting on this computer's clock alone. */
export interface Witness { anchors: number; first: string | null; last: string | null; covered: number; entries: number }
export function witness(store: string): Witness {
  const es = readJournal(store), as = ofKind<Anchor>(es, 'anchor')
  return { anchors: as.length, first: as[0]?.data.time ?? null, last: as.at(-1)?.data.time ?? null, covered: as.at(-1)?.data.of ?? 0, entries: es.length }
}

/** Seal the logs, read them, write the report, and put all three in the journal. */
export async function inventory(store: string, o: { say?: (s: string) => void; now?: Date; allLogs?: boolean } = {}): Promise<{ inv: Inventory; dir: string }> {
  const c: Config = loadConfig(store), now = o.now ?? new Date()
  const seal = await sealLogs(store, c, { all: o.allLogs }), findings = [...seal.findings]
  const commit = resolve(c.repo, c.ref), before = ofKind<ScanEntry>(readJournal(store), 'scan').filter(e => e.data.ref === c.ref).at(-1)
  if (before && before.data.commit !== commit && !isAncestor(c.repo, before.data.commit, commit)) findings.push({ level: 'alert', text: `The history was rewritten: ${c.ref} was at ${before.data.commit.slice(0, 12)} on ${before.at.slice(0, 10)}, and that commit is no longer part of it.` })
  const inv = await scan(c, { say: o.say, now, logs: seal.use, unrelated: seal.unrelated, notBefore: seal.notBefore, brokenSince: seal.brokenSince, firstSealed: seal.firstSealedAt ?? now.toISOString(), findings })
  const sealed = recordSeal(store, seal, now)
  const dir = writeReport(store, inv, loadMarks(store), loadDeclarations(store), { journal: { n: sealed.n, hash: sealed.hash }, witness: witness(store) })
  const files: Record<string, string> = {}
  for (const n of readdirSync(dir).sort()) files[n] = await sha256File(path.join(dir, n))
  record<ScanEntry>(store, 'scan', { ref: c.ref, commit: inv.commit, resultDigest: inv.resultDigest, dir: path.relative(store, dir), files }, now)
  return { inv, dir }
}

const safeName = (n: string) => !!n && !n.includes('/') && !n.includes('\\') && n !== '.' && n !== '..' && !n.includes('\0')
/** Everything the store holds, checked against the journal. Empty problems: it is as it was written. */
export async function verifyStore(store: string): Promise<{ entries: number; snapshots: number; reports: number; anchors: number; problems: string[]; notes: string[]; head: string | null }> {
  const es = readJournal(store), problems = checkJournal(es), notes: string[] = []
  // Snapshots: each one the journal names is there, unchanged; none is there that the journal doesn't name.
  const snaps = ofKind<SnapshotEntry>(es, 'snapshot'), named = new Set(snaps.map(e => e.data.name))
  for (const e of snaps) {
    const dir = path.join(snapshotsDir(store), e.data.name), m = path.join(dir, MANIFEST)
    if (!safeName(e.data.name) || !existsSync(m)) { problems.push(`snapshot ${e.data.name}: recorded on ${e.at.slice(0, 10)} and now missing`); continue }
    if (sha256(readFileSync(m)) !== e.data.manifest) problems.push(`snapshot ${e.data.name}: its manifest was changed after it was recorded`)
    const listed = new Map(readFileSync(m, 'utf8').split('\n').filter(Boolean).map(l => [l.slice(66), l.slice(0, 64)] as const))
    for (const [file, hash] of listed) {
      if (!safeName(file)) { problems.push(`snapshot ${e.data.name}: its manifest names a file outside the snapshot`); continue }
      const p = path.join(dir, file)
      if (!existsSync(p)) problems.push(`snapshot ${e.data.name}: ${file} is missing`)
      else if ((await sha256File(p)) !== hash) problems.push(`snapshot ${e.data.name}: ${file} has changed`)
    }
    for (const n of readdirSync(dir)) if (n !== MANIFEST && !listed.has(n)) problems.push(`snapshot ${e.data.name}: ${n} was added after the manifest`)
  }
  if (existsSync(snapshotsDir(store))) for (const n of readdirSync(snapshotsDir(store))) if (!named.has(n) && statSync(path.join(snapshotsDir(store), n)).isDirectory()) problems.push(`snapshot ${n}: it is in the store but not in the journal, so this tool didn’t make it here`)
  // Reports.
  const scans = ofKind<ScanEntry>(es, 'scan')
  for (const e of scans) for (const [n, hash] of Object.entries(e.data.files)) {
    const p = path.join(store, e.data.dir, n)
    if (!safeName(n) || e.data.dir.includes('..')) problems.push(`report of ${e.at.slice(0, 10)}: names a file outside the store`)
    else if (!existsSync(p)) problems.push(`report ${e.data.dir}: ${n} is missing`)
    else if ((await sha256File(p)) !== hash) problems.push(`report ${e.data.dir}: ${n} was changed after it was written`)
  }
  const reportDirs = new Set(scans.map(e => path.basename(e.data.dir)))
  if (existsSync(path.join(store, 'reports'))) for (const n of readdirSync(path.join(store, 'reports'))) if (!reportDirs.has(n)) problems.push(`report reports/${n}: it is in the store but not in the journal, so this tool didn’t write it here`)
  // The readable copies say what the journal says.
  const copy = (file: string, want: unknown, what: string) => { if (!existsSync(file)) return; let got: unknown = null; try { got = JSON.parse(readFileSync(file, 'utf8')) } catch { /* unreadable is different */ } if (canon(got) !== canon(want)) problems.push(`${what} was edited by hand: it no longer says what the journal says (the journal is what counts)`) }
  copy(marksView(store), loadMarks(store), 'marks.json'); copy(declarationsView(store), loadDeclarations(store), 'declarations.json')
  const cfg = ofKind<{ config: Config }>(es, 'config').at(-1)
  if (cfg) copy(path.join(store, 'config.json'), cfg.data.config, 'config.json')
  // Specimens are the files they were.
  for (const e of ofKind<{ name: string; specimen: Omit<Specimen, 'at'> }>(es, 'mark.specimen')) {
    const s = e.data.specimen, p = path.join(store, s.file)
    if (s.file.includes('..') || !s.file.startsWith('specimens/')) problems.push(`specimen for ${e.data.name}: names a file outside the store`)
    else if (!existsSync(p)) problems.push(`specimen for ${e.data.name} kept on ${e.at.slice(0, 10)}: the file is missing`)
    else if ((await sha256File(p)) !== s.sha256) problems.push(`specimen for ${e.data.name} kept on ${e.at.slice(0, 10)}: the file has changed`)
  }
  // Anchors: the reply is the one recorded, it signed the hash the journal had, and the dates either side agree with it.
  const anchors = ofKind<Anchor>(es, 'anchor') as Entry<Anchor>[]
  const roots = ofKind<AnchorRoot>(es, 'anchor.root').map(e => e.data)
  let signed = 0
  for (const r of roots) { const p = path.join(store, r.ca); if (r.ca.includes('..') || !r.ca.startsWith('anchors/') || !existsSync(p)) problems.push(`anchor of entry ${r.of}: its root certificate is missing`); else if (sha256(readFileSync(p)) !== r.sha256) problems.push(`anchor of entry ${r.of}: its root certificate was changed`) }
  for (const e of anchors) {
    const a = e.data, p = path.join(store, a.file), t = Date.parse(a.time)
    if (a.file.includes('..') || !a.file.startsWith('anchors/') || !existsSync(p)) { problems.push(`anchor of entry ${a.of}: the timestamp reply is missing`); continue }
    if (sha256(readFileSync(p)) !== a.tsr) { problems.push(`anchor of entry ${a.of}: the timestamp reply was changed`); continue }
    const at = es[a.of - 1]
    if (!at || at.hash !== a.head || entryHash(at) !== a.head) problems.push(`anchor of entry ${a.of}: the journal no longer has the hash that was witnessed`)
    try {
      const said = readReply(p)
      if (said.imprint !== a.head) problems.push(`anchor of entry ${a.of}: the reply is for a different hash`)
      if (said.time !== a.time) problems.push(`anchor of entry ${a.of}: the journal says ${a.time}, the reply says ${said.time}`)
      const root = a.ca ?? roots.findLast(r => r.of === a.of)?.ca ?? null
      if (root && !root.includes('..') && root.startsWith('anchors/') && existsSync(path.join(store, root))) { const bad = checkSignature(p, a.head, path.join(store, root)); if (bad) problems.push(`anchor of entry ${a.of}: the authority’s signature doesn’t check (${bad})`); else signed++ }
      else notes.push(`anchor of entry ${a.of}: the authority’s signature wasn’t checked (no root certificate was given with --ca)`)
    } catch (err) { problems.push(`anchor of entry ${a.of}: ${err instanceof Error ? err.message : err}`) }
    for (const x of es) {
      if (x.n <= a.of && Date.parse(x.at) > t + CLOCK_SLACK_MS) problems.push(`journal entry ${x.n} (${x.kind}): dated ${x.at}, but an outside timestamp shows it already existed at ${a.time}`)
      if (x.n > e.n && Date.parse(x.at) + CLOCK_SLACK_MS < t) problems.push(`journal entry ${x.n} (${x.kind}): dated ${x.at}, but it was written after the outside timestamp of ${a.time}`)
    }
  }
  if (existsSync(path.join(store, 'anchors'))) { const known = new Set([...anchors.flatMap(e => [path.basename(e.data.file), e.data.ca ? path.basename(e.data.ca) : '']), ...roots.map(r => path.basename(r.ca))]); for (const n of readdirSync(path.join(store, 'anchors'))) if (!known.has(n)) problems.push(`anchors/${n}: a timestamp reply for an entry the journal doesn’t have. Entries may have been removed from its end.`) }
  // Heads written into snapshots when they were made must still be in the journal: cutting off its end shows here.
  const hashes = new Set(es.map(e => e.hash))
  for (const e of snaps) { const p = path.join(snapshotsDir(store), e.data.name, 'snapshot.json'); if (!existsSync(p)) continue; try { const j = (JSON.parse(readFileSync(p, 'utf8')) as { journal?: string }).journal; if (j && !hashes.has(j)) problems.push(`snapshot ${e.data.name}: it was made when the journal held an entry that is no longer there`) } catch { /* reported above as changed */ } }
  const w = witness(store)
  if (anchors.length) notes.unshift(`Signatures checked against a root certificate: ${signed} of ${anchors.length} anchors.`)
  notes.unshift(w.anchors ? `Outside timestamps: ${w.anchors}. Entries 1 to ${w.covered} existed by ${w.last}. ${w.entries - w.covered ? `The ${w.entries - w.covered} since then rest on this computer’s clock until the next anchor.` : ''}`.trim() : 'No outside timestamp yet: every date here rests on this computer’s clock, and the whole store could have been written today. Run: oculog anchor --tsa <address>')
  return { entries: es.length, snapshots: snaps.length, reports: scans.length, anchors: anchors.length, problems, notes, head: head(es) }
}
