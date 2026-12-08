import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { anchor, trust } from '../src/anchor.ts'
import { addDeclaration, loadDeclarations } from '../src/declare.ts'
import { readJournal } from '../src/journal.ts'
import { addClearance, addMark, addSpecimen, gaps, loadMarks } from '../src/marks.ts'
import { inventory, verifyStore } from '../src/run.ts'
import { snapshot } from '../src/snapshot.ts'
import { HOUR, fixture, localTsa, run } from './helpers.ts'

test('a scan tells the assistant’s lines from the rest, and reads assets, agents and lockfiles apart', async () => {
  const { store } = fixture()
  addMark(store, { name: 'Acme', kind: 'logo', made: 'ai', files: ['public/logo.png'], by: 'Ada' })
  addDeclaration(store, { path: 'public/*.jpg', made: 'human', how: 'Photographed by Ada on her own camera', by: 'Ada' })
  addDeclaration(store, { path: 'lib/a.ts', made: 'human', how: 'The tax constant and its comment are mine', by: 'Ada' })
  const { inv, dir } = await inventory(store)
  const f = (p: string) => inv.files.find(x => x.path === p)!
  assert.deepEqual(f('lib/a.ts').counts, { 'AI-DIRECTED': 2, TRIVIAL: 2, 'NO-AI-RECORD': 2 })
  assert.equal(f('lib/a.ts').gradeA, 2)
  assert.deepEqual(f('lib/b.ts').counts, { 'AI-AUTONOMOUS': 1 })
  assert.deepEqual(f('package-lock.json').counts, { GENERATED: 4 })
  assert.deepEqual([f('public/logo.png').kind, f('public/logo.png').counts, f('public/logo.png').gradeB], ['asset', { 'AI-DIRECTED': 1 }, 1])
  assert.deepEqual(f('public/photo.jpg').counts, { UNKNOWN: 1 })
  assert.deepEqual([inv.logs.files, inv.logs.sessions, inv.logs.instructions, inv.logs.edits, inv.logs.rejected, inv.logs.setAside], [1, 1, 1, 1, 0, 0])
  assert.deepEqual(inv.findings, [])
  assert.match(inv.resultDigest, /^[0-9a-f]{64}$/)
  const md = readFileSync(path.join(dir, 'inventory.md'), 'utf8')
  assert.match(md, /\| NO-AI-RECORD \| 2 \| 40\.0% \|/)
  assert.match(md, /\| AI-DIRECTED \| 2 \| 40\.0% \|/)
  assert.match(md, /NO-AI-RECORD is not “written by a person”.*declared 2 of those lines/)
  assert.match(md, /Nothing in the evidence contradicts itself/)
  assert.match(md, /No outside timestamp: every date below rests on this computer’s clock/)
  assert.match(md, /No record, declared by a person \(C\) \| 1 \|/)
  assert.match(md, /No record and no declaration \| 0 \|/)
  assert.match(md, /\*\*Acme\*\*: .*no clearance search recorded/)
  assert.match(md, /agent account \| `\\\[bot\\\]` \| yes \| 1 \|/)
  assert.match(md, /states no legal conclusion/)
  assert.deepEqual(readdirSync(dir).sort(), ['files.csv', 'inventory.json', 'inventory.md'])
  assert.match(readFileSync(path.join(dir, 'files.csv'), 'utf8'), /public\/photo\.jpg,asset,1,0,0,0,0,0,1,0,0,0,human,Ada,/)
  // The same evidence gives the same digest; the store checks out and only its owner can read it.
  const again = await inventory(store)
  assert.equal(again.inv.resultDigest, inv.resultDigest)
  assert.deepEqual((await verifyStore(store)).problems, [])
  assert.equal(statSync(store).mode & 0o077, 0); assert.equal(statSync(path.join(store, 'journal.jsonl')).mode & 0o077, 0)
})

test('a snapshot holds the repository and only this repository’s logs, and is in the journal', async () => {
  const { store, config, log, t0, repo } = fixture()
  log('other-client/x.jsonl', [{ type: 'user', timestamp: new Date(t0).toISOString(), message: { content: 'another project entirely' } }])
  const a = await snapshot(store, config), b = await snapshot(store, config, { now: new Date(t0 + HOUR) })
  assert.deepEqual([a.logs, a.unrelated, a.secrets], [1, 1, 0])
  assert.ok(readdirSync(a.dir).includes('repo.bundle'))
  assert.equal(spawnSync('tar', ['-tzf', path.join(a.dir, 'session-logs.tar.gz')], { encoding: 'utf8' }).stdout.trim(), './p/s1.jsonl')
  assert.equal(spawnSync('git', ['bundle', 'verify', path.join(b.dir, 'repo.bundle')], { cwd: repo }).status, 0)
  const v = await verifyStore(store)
  assert.deepEqual(v.problems, []); assert.equal(v.snapshots, 2)
  assert.match(v.notes[0], /No outside timestamp yet/)
})

test('the brand register keeps how a mark was made, clearance and dated specimens', async () => {
  const { store, root } = fixture()
  const m = addMark(store, { name: 'Acme', kind: 'name', by: 'Ada' })
  assert.deepEqual(gaps(m), ['how it was made isn’t recorded', 'no clearance search recorded', 'no goods or services named', 'no date of first use', 'no dated specimen of use'])
  assert.throws(() => addMark(store, { name: 'acme', by: 'Ada' }), /already in the register/)
  assert.throws(() => addMark(store, { name: 'B', kind: 'jingle', by: 'Ada' }), /--kind is one of/)
  assert.throws(() => addMark(store, { name: 'B', by: ' ' }), /carries the name of the person/)
  assert.throws(() => addClearance(store, 'Nope', 'searched the register'), /No mark named/)
  addClearance(store, 'ACME', 'Searched the national register for ACME in class 9: nothing live')
  writeFileSync(path.join(root, 'shot.png'), 'pretend screenshot')
  const s1 = await addSpecimen(store, 'Acme', { file: path.join(root, 'shot.png'), note: 'home page' })
  const lookup = async () => ['93.184.216.34']
  const s2 = await addSpecimen(store, 'Acme', { url: 'https://example.com/', lookup, fetcher: (async () => new Response('<html>Acme</html>', { headers: { 'content-type': 'text/html', date: 'Tue, 08 Dec 2026 10:00:00 GMT' } })) as typeof fetch })
  assert.equal(readFileSync(path.join(store, s1.file), 'utf8'), 'pretend screenshot')
  assert.equal(readFileSync(path.join(store, s2.file), 'utf8'), '<html>Acme</html>'); assert.ok(s2.file.endsWith('.html'))
  assert.deepEqual(s2.served, { finalUrl: 'https://example.com/', address: '93.184.216.34', status: 200, date: 'Tue, 08 Dec 2026 10:00:00 GMT' })
  await assert.rejects(addSpecimen(store, 'Acme', { url: 'https://example.com/', lookup, fetcher: (async () => new Response('', { status: 404 })) as typeof fetch }), /answered 404/)
  const got = loadMarks(store)[0]
  assert.equal(got.clearance.length, 1); assert.equal(got.specimens.length, 2)
  const ai = addMark(store, { name: 'Robo', kind: 'character', made: 'ai', how: 'Image model, one prompt', goods: 'films', firstUse: '2020-01-01', by: 'Ada' })
  assert.ok(gaps(ai).some(x => /may have no copyright/.test(x)))
  await addSpecimen(store, 'Robo', { file: path.join(root, 'shot.png') })
  assert.ok(gaps(loadMarks(store)[1]).some(x => /first use is claimed for 2020-01-01, but the earliest specimen was kept on/.test(x)))
  assert.equal(loadDeclarations(store).length, 0)
  assert.deepEqual((await verifyStore(store)).problems, [])
})

test('an outside timestamp bounds the journal’s dates, and its signature is checked', async () => {
  const { store, root } = fixture(), tsa = localTsa(path.join(root, 'tsa'))
  await inventory(store)
  const a = await anchor(store, { tsa: 'https://tsa.example/', ca: tsa.ca, fetcher: tsa.fetcher })
  assert.equal(a.signature, 'checked'); assert.equal(a.of, readJournal(store).length - 1)
  assert.ok(Math.abs(Date.parse(a.time) - Date.now()) < 120_000)
  addMark(store, { name: 'Later', by: 'Ada' })
  const v = await verifyStore(store)
  assert.deepEqual(v.problems, []); assert.equal(v.anchors, 1)
  assert.match(v.notes[0], /Entries 1 to \d+ existed by .* The 2 since then rest on this computer’s clock/)
  assert.match(readFileSync(path.join((await inventory(store)).dir, 'inventory.md'), 'utf8'), /An outside timestamp shows the record up to journal entry \d+ existed by/)
})

test('a root certificate can be given for an anchor afterwards; the wrong one is refused', async () => {
  const { store, root } = fixture(), tsa = localTsa(path.join(root, 'tsa')), other = localTsa(path.join(root, 'other'))
  const a = await anchor(store, { tsa: 'https://tsa.example/', fetcher: tsa.fetcher })
  assert.equal(a.signature, 'not checked')
  assert.match((await verifyStore(store)).notes.join('\n'), /Signatures checked against a root certificate: 0 of 1/)
  assert.throws(() => trust(store, a.of, other.ca), /signature doesn’t check/)
  assert.throws(() => trust(store, 99, tsa.ca), /no anchor of entry 99/)
  const r = trust(store, a.of, tsa.ca)
  const v = await verifyStore(store)
  assert.deepEqual(v.problems, []); assert.match(v.notes.join('\n'), /Signatures checked against a root certificate: 1 of 1/)
  writeFileSync(path.join(store, r.ca), readFileSync(other.ca))
  assert.match((await verifyStore(store)).problems.join('\n'), /its root certificate was changed/)
})

test('the command line: init refuses a store inside the repository, then scan, snapshot and verify run', () => {
  const { repo, logs, store } = fixture({ init: false })
  const bad = run('init', '--repo', repo, '--store', path.join(repo, '.oculog'))
  assert.equal(bad.status, 1); assert.match(bad.stderr, /outside the repository/)
  assert.equal(run('init', '--repo', repo, '--store', store, '--logs', logs).status, 0)
  assert.match(run('init', '--repo', repo, '--store', store).stderr, /already a store/)
  const s = run('scan', '--store', store)
  assert.equal(s.status, 0, s.stderr); assert.match(s.stdout, /AI-DIRECTED\s+3\s+42\.9%/); assert.match(s.stdout, /NO-AI-RECORD\s+2/); assert.match(s.stdout, /inventory\.md/)
  assert.equal(run('snapshot', '--store', store).status, 0)
  const v = run('verify', '--store', store)
  assert.equal(v.status, 0, v.stderr); assert.match(v.stdout, /1 snapshots, 1 reports, 0 anchors: everything matches the journal/)
  assert.match(run('head', '--store', store).stdout, /^[0-9a-f]{64}\n$/)
  assert.match(run('marks', 'add', '--store', store, '--name', 'Acme', '--made', 'human', '--by', 'Ada').stdout, /Added “Acme”/)
  assert.match(run('config', '--store', store, '--scope', 'my-repo-slug').stdout, /the change is in the journal/)
  assert.match(run('nope', '--store', store).stderr, /Unknown command/)
})

test('init puts the store where OCULOG_STORE says, like every other command', () => {
  const { root, repo, logs } = fixture({ init: false }), named = path.join(root, 'named-store')
  const before = { HOME: process.env.HOME, OCULOG_STORE: process.env.OCULOG_STORE }
  // A throwaway home, so that a regression can't write into the real ~/.oculog.
  process.env.HOME = root; process.env.OCULOG_STORE = named
  try {
    const made = run('init', '--repo', repo, '--logs', logs)
    assert.equal(made.status, 0, made.stderr)
    assert.ok(made.stdout.includes(`Store ready at ${named}`), made.stdout)
    assert.equal(run('scan').status, 0)
    assert.equal(existsSync(path.join(root, '.oculog')), false)
  } finally {
    for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v
  }
})

test('the tutorial’s practice project gives the result the tutorial shows', () => {
  const { root } = fixture({ init: false }), demo = path.join(root, 'demo'), store = path.join(demo, 'store')
  const made = spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'examples', 'make-demo.mjs'), demo], { encoding: 'utf8' })
  assert.equal(made.status, 0, made.stderr)
  assert.equal(run('init', '--repo', path.join(demo, 'repo'), '--logs', path.join(demo, 'logs'), '--store', store).status, 0)
  const scan = run('scan', '--store', store).stdout
  assert.match(scan, /NO-AI-RECORD\s+2 /); assert.match(scan, /AI-DIRECTED\s+3 /); assert.match(scan, /UNKNOWN\s+1 /)
})
