import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DEFAULTS, saveConfig, type Config } from '../src/config.ts'

export const CLI = path.join(import.meta.dirname, '..', 'src', 'cli.ts')
export const MIN = 60_000, HOUR = 60 * MIN
export const AI = ['export function total(items: number[]) {', '  return items.reduce((a, b) => a + b, 0)', '}']
export const MINE = ['// I wrote this one by hand on the train', 'export const TAX = 0.2']
const iso = (t: number) => new Date(t).toISOString()

/** Lines of a session log, as the assistant's app writes them. */
export const typed = (text: string, at: number, session = 's1') => [{ type: 'user', timestamp: iso(at), sessionId: session, message: { content: text } }]
export const call = (id: string, name: string, input: object, at: number, o: { session?: string; error?: boolean; noResult?: boolean } = {}) => [
  { type: 'assistant', timestamp: iso(at), sessionId: o.session ?? 's1', requestId: `req_${id}`, message: { content: [{ type: 'tool_use', id, name, input }] } },
  ...(o.noResult ? [] : [{ type: 'user', timestamp: iso(at + 1000), sessionId: o.session ?? 's1', message: { content: [{ type: 'tool_result', tool_use_id: id, ...(o.error ? { is_error: true } : {}), content: o.error ? 'The user doesn’t want to proceed with this tool use.' : 'ok' }] } }]),
]

export function fixture(o: { init?: boolean } = {}) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'oculog-'))), repo = path.join(root, 'repo'), logs = path.join(root, 'logs'), store = path.join(root, 'store')
  mkdirSync(path.join(repo, 'lib'), { recursive: true }); mkdirSync(path.join(repo, 'public')); mkdirSync(path.join(logs, 'p'), { recursive: true })
  const g = (args: string[], who = 'Ada <ada@example.com>', env: Record<string, string> = {}) => {
    const [name, mail] = who.replace('>', '').split(' <')
    const r = spawnSync('git', ['-C', repo, '-c', `user.name=${name}`, '-c', `user.email=${mail}`, '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', env: { ...process.env, ...env } })
    assert.equal(r.status, 0, r.stderr); return r.stdout
  }
  const log = (file: string, lines: object[]) => { mkdirSync(path.dirname(path.join(logs, file)), { recursive: true }); appendFileSync(path.join(logs, file), lines.map(l => JSON.stringify(l) + '\n').join('')) }
  const t0 = Date.now()
  g(['init', '-q', '-b', 'main'])
  writeFileSync(path.join(repo, 'lib/a.ts'), [...AI, '', ...MINE, ''].join('\n'))
  writeFileSync(path.join(repo, 'package-lock.json'), '{\n  "lockfileVersion": 3\n}\n')
  writeFileSync(path.join(repo, 'public/logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 1, 2, 3]))
  writeFileSync(path.join(repo, 'public/photo.jpg'), Buffer.from([0xff, 0xd8, 0, 0, 9, 9]))
  // The session, a minute ago: a person asks, the assistant writes the function and makes the logo with a command.
  log('p/s1.jsonl', [...typed('write a total function', t0 - MIN), ...call('t1', 'Write', { file_path: `${repo}/lib/a.ts`, content: AI.join('\n') }, t0 - MIN), ...call('t2', 'Bash', { command: 'python3 draw.py --out public/logo.png' }, t0 - MIN)])
  g(['add', '-A']); g(['commit', '-q', '-m', 'first'])
  writeFileSync(path.join(repo, 'lib/b.ts'), 'export const fromTheAgent = "made without a person at the keyboard"\n')
  g(['add', '-A']); g(['commit', '-q', '-m', 'agent'], 'forge[bot] <forge@example.com>')
  const config: Config = { ...DEFAULTS, repo, logs, ref: 'HEAD' }
  if (o.init !== false) saveConfig(store, config, 'store created')
  return { root, repo, logs, store, config, g, log, t0, at: (ms: number) => new Date(t0 + ms) }
}
export const run = (...a: string[]) => spawnSync(process.execPath, [CLI, ...a], { encoding: 'utf8' })

/** A timestamp authority on this machine, made with openssl: it signs what it is asked to, like a real one. */
export function localTsa(dir: string) {
  mkdirSync(dir, { recursive: true })
  const ssl = (args: string[], input?: Buffer) => { const r = spawnSync('openssl', args, { cwd: dir, input }); assert.equal(r.status, 0, r.stderr?.toString()); return r.stdout }
  ssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.pem', '-subj', '/CN=Test Root', '-days', '2'])
  ssl(['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'tsa.key', '-out', 'tsa.csr', '-subj', '/CN=Test TSA'])
  writeFileSync(path.join(dir, 'ext.cnf'), 'extendedKeyUsage=critical,timeStamping\nkeyUsage=critical,digitalSignature\n')
  ssl(['x509', '-req', '-in', 'tsa.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'tsa.pem', '-days', '2', '-extfile', 'ext.cnf'])
  writeFileSync(path.join(dir, 'serial'), '01\n')
  writeFileSync(path.join(dir, 'tsa.cnf'), `[tsa]\ndefault_tsa = t\n[t]\ndir = ${dir}\nserial = ${dir}/serial\ncrypto_device = builtin\nsigner_cert = ${dir}/tsa.pem\ncerts = ${dir}/ca.pem\nsigner_key = ${dir}/tsa.key\nsigner_digest = sha256\ndefault_policy = 1.2.3.4.1\ndigests = sha256\naccuracy = secs:1\nordering = no\ntsa_name = no\ness_cert_id_chain = no\ness_cert_id_alg = sha256\n`)
  let n = 0
  const sign = (query: Buffer) => { const q = path.join(dir, `q${++n}.tsq`), r = path.join(dir, `r${n}.tsr`); writeFileSync(q, query); ssl(['ts', '-reply', '-config', 'tsa.cnf', '-queryfile', q, '-out', r]); return r }
  const fetcher = (async (_u: unknown, init?: RequestInit) => { const { readFileSync } = await import('node:fs'); return new Response(readFileSync(sign(Buffer.from(init!.body as Uint8Array))), { headers: { 'content-type': 'application/timestamp-reply' } }) }) as typeof fetch
  return { ca: path.join(dir, 'ca.pem'), fetcher, sign }
}
