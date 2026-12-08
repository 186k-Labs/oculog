// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
import { copyFileSync, existsSync, statSync } from 'node:fs'
import { lookup as dnsLookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import path from 'node:path'
import { ofKind, readJournal, record, type Entry } from './journal.ts'
import { privateDir, sha256, sha256File, writePrivate } from './util.ts'

/*
 * The brand register. Trademark rights come from use in commerce, not from authorship, so a name or logo made with AI
 * can still be a mark; what a filing and a priority dispute ask for is how it was made, what was searched before it
 * was adopted, and dated proof of use. Each specimen is a file kept in the store, named by its hash.
 * The register records what a person declares (grade C) and what was captured; it does not say a mark is valid.
 */
export const KINDS = ['name', 'logo', 'tagline', 'character', 'other'] as const
export const MADE = ['human', 'ai', 'both', 'unknown'] as const
/** `at` is when this tool kept the file, by this computer's clock. `served` is what the page's own server said. */
export interface Specimen { at: string; source: string; sha256: string; file: string; note: string; served?: { finalUrl: string; address: string; status: number; date: string | null } }
export interface Mark {
  name: string; kind: (typeof KINDS)[number]; made: (typeof MADE)[number]
  /** How it was made, in the declarer's words: tools, prompts, who chose and changed what. */
  how: string
  /** The goods or services it is used for. */
  goods: string
  /** Files in the repository that are this mark (a logo's files). */
  files: string[]
  firstUse: string | null
  clearance: { at: string; note: string }[]
  specimens: Specimen[]
  declaredBy: string; declaredAt: string
}
export const marksView = (store: string) => path.join(store, 'marks.json')
type Base = Omit<Mark, 'clearance' | 'specimens' | 'declaredAt'>
/** The register, read back from the journal: what was recorded, in order, and nothing else. */
export function loadMarks(store: string): Mark[] {
  const marks: Mark[] = [], get = (n: string) => marks.find(k => k.name.toLowerCase() === n.toLowerCase())
  for (const e of readJournal(store)) {
    if (e.kind === 'mark.add') { const d = (e as Entry<Base>).data; if (!get(d.name)) marks.push({ ...d, clearance: [], specimens: [], declaredAt: e.at }) }
    else if (e.kind === 'mark.clearance') { const d = (e as Entry<{ name: string; note: string }>).data; get(d.name)?.clearance.push({ at: e.at, note: d.note }) }
    else if (e.kind === 'mark.specimen') { const d = (e as Entry<{ name: string; specimen: Omit<Specimen, 'at'> }>).data; get(d.name)?.specimens.push({ ...d.specimen, at: e.at }) }
  }
  return marks
}
const view = (store: string) => writePrivate(marksView(store), JSON.stringify(loadMarks(store), null, 2) + '\n')
const find = (m: Mark[], name: string) => { const x = m.find(k => k.name.toLowerCase() === name.toLowerCase()); if (!x) throw new Error(`No mark named “${name}”. Add it first: oculog marks add --name "${name}"`); return x }
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s))

export function addMark(store: string, o: { name: string; kind?: string; made?: string; how?: string; goods?: string; files?: string[]; firstUse?: string; by: string; now?: Date }): Mark {
  const marks = loadMarks(store), name = o.name.trim().replace(/\s+/g, ' ')
  if (!name) throw new Error('Give the mark a name: --name "…"')
  if (marks.some(k => k.name.toLowerCase() === name.toLowerCase())) throw new Error(`“${name}” is already in the register.`)
  const kind = (o.kind ?? 'name') as Mark['kind'], made = (o.made ?? 'unknown') as Mark['made']
  if (!KINDS.includes(kind)) throw new Error(`--kind is one of: ${KINDS.join(', ')}`)
  if (!MADE.includes(made)) throw new Error(`--made is one of: ${MADE.join(', ')}`)
  if (o.firstUse && !isDate(o.firstUse)) throw new Error('--first-use is a date: YYYY-MM-DD')
  if (!o.by.trim() || o.by === 'unknown') throw new Error('An entry in the register carries the name of the person making it: --by "…"')
  record<Base>(store, 'mark.add', { name, kind, made, how: o.how ?? '', goods: o.goods ?? '', files: o.files ?? [], firstUse: o.firstUse ?? null, declaredBy: o.by.trim() }, o.now)
  view(store)
  return find(loadMarks(store), name)
}
export function addClearance(store: string, name: string, note: string, at?: Date) {
  if (note.trim().length < 5) throw new Error('Say what was searched and what was found: --note "…"')
  const m = find(loadMarks(store), name)
  record(store, 'mark.clearance', { name: m.name, note: note.trim() }, at); view(store)
}
/** The largest page or file kept as a specimen. */
export const MAX_SPECIMEN = 25 * 1024 * 1024
const PRIVATE_V4 = [/^0\./, /^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^(22[4-9]|2[3-5]\d)\./]
export const privateAddress = (a: string): boolean => (isIP(a) === 4 ? PRIVATE_V4.some(r => r.test(a)) : /^(::1?$|f[cd]|fe[89ab]|ff)/i.test(a) || (/^::ffff:/i.test(a) && privateAddress(a.replace(/^::ffff:/i, ''))))
type Lookup = (host: string) => Promise<string[]>
const resolveAll: Lookup = async host => (await dnsLookup(host, { all: true })).map(r => r.address)
/** A specimen is proof of public use: an address on this computer or a private network is neither public nor safe to fetch. */
export async function publicUrl(raw: string, lookup: Lookup = resolveAll): Promise<{ url: URL; address: string }> {
  let url: URL
  try { url = new URL(raw) } catch { throw new Error('--url is a public http(s) address.') }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('--url is a public http(s) address.')
  if (url.username || url.password) throw new Error('An address with a name or password in it isn’t kept.')
  const host = url.hostname.replace(/^\[|\]$/g, ''), found = isIP(host) ? [host] : await lookup(host).catch(() => [] as string[])
  if (!found.length) throw new Error(`${host} can’t be found.`)
  const bad = found.find(privateAddress)
  if (bad || /^localhost$|\.local$|\.internal$/i.test(host)) throw new Error(`${host} is on this computer or a private network${bad ? ` (${bad})` : ''}. A specimen shows use in public.`)
  return { url, address: found[0] }
}

/** Keep a specimen of the mark in use: a file, or a public page fetched now. Only the page's own bytes are kept. */
export async function addSpecimen(store: string, name: string, o: { file?: string; url?: string; note?: string; now?: Date; fetcher?: typeof fetch; lookup?: Lookup }): Promise<Specimen> {
  const m = find(loadMarks(store), name), dir = path.join(store, 'specimens')
  privateDir(dir)
  let hash: string, ext: string, source: string, put: (to: string) => void, served: Specimen['served']
  if (o.file) {
    if (!existsSync(o.file) || !statSync(o.file).isFile()) throw new Error(`No such file: ${o.file}`)
    if (statSync(o.file).size > MAX_SPECIMEN) throw new Error('A specimen is at most 25 MB.')
    hash = await sha256File(o.file); ext = (path.extname(o.file).match(/^\.[A-Za-z0-9]{1,8}$/)?.[0] ?? '.bin').toLowerCase(); source = `file:${path.resolve(o.file)}`; put = to => copyFileSync(o.file!, to)
  } else if (o.url) {
    // Each hop is checked before it is followed, so a public page can't send the fetch to a private address.
    let next = o.url, res: Response | null = null, address = ''
    for (let hop = 0; hop < 6; hop++) {
      const ok = await publicUrl(next, o.lookup); address = ok.address
      res = await (o.fetcher ?? fetch)(ok.url, { redirect: 'manual', signal: AbortSignal.timeout(20_000), headers: { 'user-agent': 'oculog-specimen' } })
      const to = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null
      if (!to) { next = ok.url.href; break }
      next = new URL(to, ok.url).href; res = null
    }
    if (!res) throw new Error('The page kept sending the fetch elsewhere, so nothing was kept.')
    if (!res.ok) throw new Error(`The page answered ${res.status}, so nothing was kept.`)
    const chunks: Uint8Array[] = []; let size = 0
    if (res.body) for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) { size += c.length; if (size > MAX_SPECIMEN) throw new Error('The page is over 25 MB, so nothing was kept.'); chunks.push(c) }
    const bytes = Buffer.concat(chunks), type = res.headers.get('content-type') ?? ''
    hash = sha256(bytes); ext = /html/.test(type) ? '.html' : /png/.test(type) ? '.png' : /jpe?g/.test(type) ? '.jpg' : /pdf/.test(type) ? '.pdf' : '.bin'; source = o.url; put = to => writePrivate(to, bytes)
    served = { finalUrl: next, address, status: res.status, date: res.headers.get('date') }
  } else throw new Error('Give the specimen: --file <path> or --url <address>')
  const kept = `${hash}${ext}`
  if (!existsSync(path.join(dir, kept))) put(path.join(dir, kept))
  const e = record(store, 'mark.specimen', { name: m.name, specimen: { source, sha256: hash, file: `specimens/${kept}`, note: o.note ?? '', served } }, o.now)
  view(store)
  return { at: e.at, source, sha256: hash, file: `specimens/${kept}`, note: o.note ?? '', served }
}
/** What each mark still lacks for a filing or a dispute. */
export function gaps(m: Mark): string[] {
  return [
    ...(m.made === 'unknown' || !m.how ? ['how it was made isn’t recorded'] : []),
    ...(m.clearance.length ? [] : ['no clearance search recorded']),
    ...(m.goods ? [] : ['no goods or services named']),
    ...(m.firstUse ? [] : ['no date of first use']),
    ...(m.specimens.length ? [] : ['no dated specimen of use']),
    ...(m.specimens.length && m.firstUse && !m.specimens.some(s => s.at.slice(0, 10) <= m.firstUse!) ? [`first use is claimed for ${m.firstUse}, but the earliest specimen was kept on ${m.specimens[0].at.slice(0, 10)}: the earlier date rests on the declaration alone`] : []),
    ...(m.made === 'ai' && (m.kind === 'logo' || m.kind === 'character') ? ['made by AI alone: it may have no copyright, so the mark may be its only protection (ask counsel)'] : []),
  ]
}
