// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { head, readJournal, record } from './journal.ts'
import { privateDir, sha256, writePrivate } from './util.ts'

/*
 * An anchor: an outside witness to when. The journal's latest hash, and nothing else, is sent to a timestamp
 * authority (RFC 3161), which signs "this hash existed at this time". From then on:
 *   everything before the anchor existed by that time (it can't have been written later and dated earlier);
 *   everything after it was written after that time (its hash chain contains the anchor).
 * A hash says nothing about what it is a hash of. Nothing in the store leaves the machine.
 */
export interface Anchor { of: number; head: string; tsa: string; tsr: string; file: string; time: string; ca: string | null }
const ssl = (args: string[], input?: Buffer) => spawnSync('openssl', args, { input, maxBuffer: 1 << 24 })
const anchorsDir = (store: string) => path.join(store, 'anchors')

/** What a timestamp reply says it signed, and when. Read from the reply itself; the signature is checked separately. */
export function readReply(tsr: string): { imprint: string; time: string } {
  const r = ssl(['ts', '-reply', '-in', tsr, '-text'])
  const text = r.stdout?.toString() ?? ''
  if (r.status !== 0 || !/Time stamp:/.test(text)) throw new Error('That isn’t a timestamp reply this tool can read.')
  const data = text.slice(text.indexOf('Message data:'), text.indexOf('Serial number:'))
  const imprint = [...data.matchAll(/^\s*[0-9a-f]{4} - ((?:[0-9a-f]{2}[ -])+)/gm)].map(m => m[1].replace(/[^0-9a-f]/g, '')).join('')
  const when = /Time stamp: (.+)/.exec(text)?.[1].trim() ?? '', t = Date.parse(when.replace(/ GMT$/, ' UTC'))
  if (Number.isNaN(t) || imprint.length !== 64) throw new Error('The timestamp reply has no time or no hash in it.')
  return { imprint, time: new Date(t).toISOString() }
}
/** Check the authority's signature over the hash. Needs the authority's root certificate. */
export function checkSignature(tsr: string, digest: string, ca: string): string | null {
  const r = ssl(['ts', '-verify', '-digest', digest, '-in', tsr, '-CAfile', ca])
  return r.status === 0 ? null : (r.stderr?.toString().trim().split('\n').at(-1) || 'the signature didn’t verify')
}

export async function anchor(store: string, o: { tsa: string; ca?: string; fetcher?: typeof fetch; now?: Date }): Promise<Anchor & { signature: 'checked' | 'not checked' }> {
  const es = readJournal(store), h = head(es)
  if (!h) throw new Error('There is nothing to anchor yet.')
  if (!/^https?:\/\//.test(o.tsa)) throw new Error('--tsa is the http(s) address of a timestamp authority.')
  if (o.ca && !existsSync(o.ca)) throw new Error(`No such file: ${o.ca}`)
  const tmp = mkdtempSync(path.join(tmpdir(), 'oculog-ts-'))
  try {
    const q = path.join(tmp, 'q.tsq')
    const made = ssl(['ts', '-query', '-digest', h, '-sha256', '-cert', '-out', q])
    if (made.status !== 0) throw new Error(`openssl couldn’t make the request: ${made.stderr?.toString().trim().split('\n').at(-1)}`)
    // The request holds the hash and a random number. That is all that is sent.
    const res = await (o.fetcher ?? fetch)(o.tsa, { method: 'POST', headers: { 'content-type': 'application/timestamp-query' }, body: readFileSync(q), signal: AbortSignal.timeout(30_000) })
    if (!res.ok) throw new Error(`The timestamp authority answered ${res.status}.`)
    const bytes = Buffer.from(await res.arrayBuffer()), got = path.join(tmp, 'r.tsr')
    writePrivate(got, bytes)
    const said = readReply(got)
    if (said.imprint !== h) throw new Error('The authority signed a different hash from the one sent, so its reply isn’t kept.')
    if (o.ca) { const bad = checkSignature(got, h, o.ca); if (bad) throw new Error(`The authority’s signature doesn’t check against ${o.ca}: ${bad}`) }
    privateDir(anchorsDir(store))
    const name = `${String(es.length).padStart(6, '0')}-${h.slice(0, 12)}`, file = `anchors/${name}.tsr`
    writePrivate(path.join(store, file), bytes)
    let ca: string | null = null
    if (o.ca) { ca = `anchors/${name}.ca.pem`; copyFileSync(o.ca, path.join(store, ca)) }
    const a: Anchor = { of: es.length, head: h, tsa: o.tsa, tsr: sha256(bytes), file, time: said.time, ca }
    record(store, 'anchor', a, o.now)
    return { ...a, signature: o.ca ? 'checked' : 'not checked' }
  } finally { rmSync(tmp, { recursive: true, force: true }) }
}

/** A root certificate given for an anchor after it was taken. Kept beside the reply, by hash, once the signature checks. */
export interface AnchorRoot { of: number; ca: string; sha256: string }
export function trust(store: string, of: number, caFile: string, now?: Date): AnchorRoot {
  const a = (readJournal(store).filter(e => e.kind === 'anchor').map(e => e.data as Anchor)).find(x => x.of === of)
  if (!a) throw new Error(`There is no anchor of entry ${of}. Run: oculog verify`)
  if (!existsSync(caFile)) throw new Error(`No such file: ${caFile}`)
  const bad = checkSignature(path.join(store, a.file), a.head, caFile)
  if (bad) throw new Error(`The authority’s signature doesn’t check against ${caFile}: ${bad}. Give the one root the reply chains to, not a bundle of many.`)
  const bytes = readFileSync(caFile), ca = a.file.replace(/\.tsr$/, `.root-${sha256(bytes).slice(0, 8)}.pem`)
  writePrivate(path.join(store, ca), bytes)
  return record<AnchorRoot>(store, 'anchor.root', { of, ca, sha256: sha256(bytes) }, now).data
}
