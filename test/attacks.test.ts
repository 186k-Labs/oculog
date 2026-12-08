/*
 * The red team. Each test is something a person might do to make this record say what they want: that their work is
 * more human-made than it is, that someone else's is less, that a mark was used earlier than it was, or to turn the
 * tool against the person running it. A test passes when the attack fails or shows. docs/threat-model.md lists them
 * with what is left over; redteam/attacks-on-0.0.1.sh is the same set run against the first build, where 13 worked.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { anchor } from '../src/anchor.ts'
import { loadConfig, saveConfig } from '../src/config.ts'
import { addDeclaration, loadDeclarations } from '../src/declare.ts'
import { entryHash, readJournal, record, type Entry } from '../src/journal.ts'
import { addMark, addSpecimen, loadMarks, publicUrl } from '../src/marks.ts'
import { inventory, verifyStore } from '../src/run.ts'
import { MANIFEST, snapshot } from '../src/snapshot.ts'
import { sha256 } from '../src/util.ts'
import { AI, HOUR, MIN, MINE, call, fixture, localTsa, run, typed } from './helpers.ts'

const lines = (inv: Awaited<ReturnType<typeof inventory>>['inv'], p = 'lib/a.ts') => inv.files.find(f => f.path === p)!.counts
const alerts = (inv: Awaited<ReturnType<typeof inventory>>['inv']) => inv.findings.filter(f => f.level === 'alert').map(f => f.text).join('\n')
const journalFile = (store: string) => path.join(store, 'journal.jsonl')
const rewriteJournal = (store: string, change: (es: Entry[]) => Entry[]) => writeFileSync(journalFile(store), change(readJournal(store)).map(e => JSON.stringify(e) + '\n').join(''))
/** What a careful forger does: change entries, then recompute every hash so the chain is whole again. */
const rehash = (es: Entry[]) => { let prev: string | null = null; return es.map((e, i) => { const b = { n: i + 1, at: e.at, kind: e.kind, data: e.data, prev }; prev = entryHash(b); return { ...b, hash: prev } }) }

// ── Making AI work look human-made ─────────────────────────────────────────────────────────────────────────────

test('attack: delete the session log that shows the assistant writing the code', async () => {
  const f = fixture()
  assert.deepEqual(lines((await inventory(f.store, { now: f.at(HOUR) })).inv), { 'AI-DIRECTED': 2, TRIVIAL: 2, 'NO-AI-RECORD': 2 })
  rmSync(path.join(f.logs, 'p/s1.jsonl'))
  f.log('p/s0.jsonl', [...typed(`an old unrelated chat about ${f.repo}`, f.t0 - 9 * HOUR, 's0'), ...call('z', 'Write', { file_path: `${f.repo}/notes.md`, content: 'x' }, f.t0 - 9 * HOUR, { session: 's0' })])
  const { inv } = await inventory(f.store, { now: f.at(2 * HOUR) })
  assert.equal(lines(inv)['NO-AI-RECORD'], undefined, 'removing evidence must not make anything look human-made')
  assert.equal(lines(inv).UNKNOWN, 4)
  assert.match(alerts(inv), /p\/s1\.jsonl was sealed and is now missing/); assert.match(alerts(inv), /Evidence is missing or altered from/)
})

test('attack: edit the assistant’s write out of a sealed log', async () => {
  const f = fixture(), p = path.join(f.logs, 'p/s1.jsonl')
  await inventory(f.store, { now: f.at(HOUR) })
  writeFileSync(p, readFileSync(p, 'utf8').split('\n').filter(l => !l.includes('"t1"')).join('\n'))
  const { inv } = await inventory(f.store, { now: f.at(2 * HOUR) })
  assert.equal(lines(inv)['NO-AI-RECORD'], undefined); assert.equal(lines(inv).UNKNOWN, 4)
  assert.match(alerts(inv), /no longer begins the way it did when it was sealed/)
  // Putting the original back doesn't launder it either: the seal remembers, and the alert is in the journal.
  assert.equal(inv.logs.files, 0)
})

test('attack: point the tool at a tidied copy of the log folder', async () => {
  const f = fixture(), copy = path.join(f.root, 'tidy')
  f.log('p/s3.jsonl', [...typed(`more work on ${f.repo}`, f.t0 - 3 * MIN, 's3'), ...call('k1', 'Write', { file_path: `${f.repo}/k.md`, content: 'k' }, f.t0 - 3 * MIN, { session: 's3' })])
  await inventory(f.store, { now: f.at(HOUR) })
  mkdirSync(path.join(copy, 'p'), { recursive: true }); writeFileSync(path.join(copy, 'p/s3.jsonl'), readFileSync(path.join(f.logs, 'p/s3.jsonl')))
  saveConfig(f.store, { ...loadConfig(f.store), logs: copy }, 'set by command', f.at(90 * MIN))
  const { inv } = await inventory(f.store, { now: f.at(2 * HOUR) })
  assert.equal(lines(inv)['NO-AI-RECORD'], undefined)
  assert.match(alerts(inv), /p\/s1\.jsonl was sealed and is now missing/); assert.match(inv.findings.map(x => x.text).join('\n'), /they were sealed at/)
})

test('attack: delete the logs before the first seal (nothing to compare with)', async () => {
  const f = fixture()
  rmSync(path.join(f.logs, 'p/s1.jsonl'))
  f.log('p/s0.jsonl', [...typed(`about ${f.repo}`, f.t0 - 9 * HOUR, 's0'), ...call('z', 'Write', { file_path: `${f.repo}/notes.md`, content: 'x' }, f.t0 - 9 * HOUR, { session: 's0' })])
  const { inv, dir } = await inventory(f.store)
  // This can't be detected. So the tool never says "human": it says no record, and says when its sealing began.
  assert.equal(lines(inv)['NO-AI-RECORD'], 4)
  const md = readFileSync(path.join(dir, 'inventory.md'), 'utf8')
  assert.doesNotMatch(md, /\bHUMAN\b/)
  assert.match(md, /NO-AI-RECORD is not “written by a person”/)
  assert.match(md, /The logs were first sealed on \d{4}-\d\d-\d\d\. Before that date nothing here can tell a real log from an edited one/)
  assert.match(md, /No person has declared any of those lines/)
})

test('attack: point the tool at an empty folder of logs', async () => {
  const f = fixture()
  rmSync(f.logs, { recursive: true }); mkdirSync(f.logs)
  const { inv } = await inventory(f.store)
  assert.equal(lines(inv)['NO-AI-RECORD'], undefined, 'no logs is no coverage, not a clean record')
  assert.match(alerts(inv), /No session logs at/)
})

test('attack: backdate a commit so it is older than the assistant’s session', async () => {
  const f = fixture()
  writeFileSync(path.join(f.repo, 'lib/c.ts'), 'export const madeByAssistant = "but committed with an old date"\n')
  f.log('p/s1.jsonl', call('t9', 'Write', { file_path: `${f.repo}/lib/c.ts`, content: 'export const madeByAssistant = "but committed with an old date"' }, f.t0))
  f.g(['add', '-A']); f.g(['commit', '-q', '-m', 'old', '--date', '2020-01-01T00:00:00Z'], undefined, { GIT_COMMITTER_DATE: '2020-01-01T00:00:00Z' })
  const { inv } = await inventory(f.store)
  assert.equal(lines(inv, 'lib/c.ts')['NO-AI-RECORD'], undefined, 'a line older than the logs is UNKNOWN, never clean')
  assert.match(alerts(inv), /1 lines are held by 1 commit dated before their own parent/)
  assert.match(inv.findings.map(x => x.text).join('\n'), /only after the date of the commit that holds them/)
})

test('attack: rewrite history after a scan to move work onto other commits', async () => {
  const f = fixture()
  await inventory(f.store, { now: f.at(HOUR) })
  f.g(['commit', '-q', '--amend', '-m', 'agent, re-authored', '--reset-author'])
  const { inv } = await inventory(f.store, { now: f.at(2 * HOUR) })
  assert.match(alerts(inv), /The history was rewritten: HEAD was at [0-9a-f]{12}/)
})

test('attack: reword the assistant’s code by a character so it no longer matches', async () => {
  const f = fixture()
  writeFileSync(path.join(f.repo, 'lib/a.ts'), [...AI.map(l => l.replace('items', 'itemz')), '', ...MINE, ''].join('\n'))
  f.g(['add', '-A']); f.g(['commit', '-q', '-m', 'rename'])
  const { inv, dir } = await inventory(f.store)
  // Not detectable line by line, and the report says so in plain words instead of calling the lines human.
  assert.equal(lines(inv)['NO-AI-RECORD'], 4)
  assert.match(readFileSync(path.join(dir, 'inventory.md'), 'utf8'), /A line an assistant wrote and a person then changed, even by one character, shows as NO-AI-RECORD/)
})

// ── Making human work look AI-made (to attack someone's rights) ────────────────────────────────────────────────

test('attack: add a forged, backdated log claiming the assistant wrote the hand-written lines', async () => {
  const f = fixture()
  await inventory(f.store, { now: f.at(HOUR) })
  f.log('p/forged.jsonl', call('x1', 'Write', { file_path: `${f.repo}/lib/a.ts`, content: MINE.join('\n') }, f.t0 - 30 * MIN, { session: 'forged' }))
  const { inv } = await inventory(f.store, { now: f.at(2 * HOUR) })
  assert.deepEqual(lines(inv), { 'AI-DIRECTED': 2, TRIVIAL: 2, 'NO-AI-RECORD': 2 }, 'the forged entries change nothing')
  assert.equal(inv.logs.setAside, 1); assert.match(alerts(inv), /1 log entries were set aside: they are dated before a seal that didn’t contain them/)
})

test('attack: append backdated entries to a real, sealed log', async () => {
  const f = fixture()
  await inventory(f.store, { now: f.at(HOUR) })
  f.log('p/s1.jsonl', call('x1', 'Write', { file_path: `${f.repo}/lib/a.ts`, content: MINE.join('\n') }, f.t0 - 30 * MIN))
  const { inv } = await inventory(f.store, { now: f.at(2 * HOUR) })
  assert.equal(lines(inv)['NO-AI-RECORD'], 2); assert.equal(inv.logs.setAside, 1)
})

test('attack: forge a log dated today for lines committed earlier, or dated in the future', async () => {
  const f = fixture()
  await inventory(f.store, { now: f.at(HOUR) })
  f.log('p/forged.jsonl', [...call('x1', 'Write', { file_path: `${f.repo}/lib/a.ts`, content: MINE[0] }, f.t0 + 90 * MIN, { session: 'forged' }), ...call('x2', 'Write', { file_path: `${f.repo}/lib/a.ts`, content: MINE[1] }, f.t0 + 400 * 24 * HOUR, { session: 'forged' })])
  const { inv } = await inventory(f.store, { now: f.at(2 * HOUR) })
  assert.equal(lines(inv)['NO-AI-RECORD'], 2, 'a write logged after the commit is not where the commit’s lines came from')
  assert.equal(inv.afterCommit, 1); assert.equal(inv.logs.setAside, 1)
})

test('attack: forge tool calls that never ran (no result, a rejected edit, a reused id, no id)', async () => {
  const f = fixture()
  const w = (id: string, o: object) => call(id, 'Write', { file_path: `${f.repo}/lib/a.ts`, content: MINE.join('\n') }, f.t0 - 2 * MIN, o)
  f.log('p/s2.jsonl', [...w('n1', { noResult: true, session: 's2' }), ...w('n2', { error: true, session: 's2' }), ...call('n3', 'Write', { file_path: `${f.repo}/x.md`, content: 'x' }, f.t0 - 2 * MIN, { session: 's2' }), ...w('n3', { session: 's2' }),
    { type: 'assistant', timestamp: new Date(f.t0 - 2 * MIN).toISOString(), sessionId: 's2', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: `${f.repo}/lib/a.ts`, content: MINE.join('\n') } }] } }])
  const { inv } = await inventory(f.store)
  assert.equal(lines(inv)['NO-AI-RECORD'], 2)
  assert.deepEqual([inv.logs.rejected, inv.logs.unconfirmed], [1, 3])
})

test('attack: an edit that only carried the person’s lines along is not credited with them', async () => {
  const f = fixture()
  f.log('p/s1.jsonl', call('t7', 'Edit', { file_path: `${f.repo}/lib/a.ts`, old_string: MINE.join('\n'), new_string: [...MINE, 'export const added = TAX * 2'].join('\n') }, f.t0 - MIN))
  assert.equal(lines((await inventory(f.store)).inv)['NO-AI-RECORD'], 2)
})

test('attack: a log from another project that happens to contain the same text', async () => {
  const f = fixture()
  f.log('other/elsewhere.jsonl', call('o1', 'Bash', { command: `cat > /somewhere/else.ts <<'EOF'\n${MINE.join('\n')}\nEOF` }, f.t0 - 5 * MIN, { session: 'other' }))
  const { inv } = await inventory(f.store)
  assert.equal(lines(inv)['NO-AI-RECORD'], 2); assert.equal(inv.logs.unrelated, 1)
})

// ── Bending the rules the count is made under ─────────────────────────────────────────────────────────────────

test('attack: set the rules so everything is an agent’s, or nothing is counted', async () => {
  const f = fixture()
  assert.match(run('config', '--store', f.store, '--bots', '.*').stdout, /in the journal/)
  const a = (await inventory(f.store)).inv
  assert.match(alerts(a), /agent-account patterns match every author/)
  run('config', '--store', f.store, '--bots', '\\[bot\\]', '--generated', '**')
  const { inv, dir } = await inventory(f.store)
  assert.match(alerts(inv), /Rules added in this store set aside \d+ lines as generated or third-party: more than a fifth/)
  assert.match(readFileSync(path.join(dir, 'inventory.md'), 'utf8'), /generated \| `\*\*` \| \*\*no\*\* \|/)
})

test('attack: edit config.json by hand to change the rules quietly', async () => {
  const f = fixture(), p = path.join(f.store, 'config.json')
  writeFileSync(p, JSON.stringify({ ...JSON.parse(readFileSync(p, 'utf8')), thirdParty: ['lib/**'] }))
  assert.deepEqual(loadConfig(f.store).thirdParty, ['lib/**'])
  const last = readJournal(f.store).at(-1)!
  assert.equal(last.kind, 'config'); assert.equal((last.data as { why: string }).why, 'config.json was edited by hand')
  writeFileSync(p, '{"bots": ["("]}'); assert.throws(() => loadConfig(f.store), /config\.json can’t be used/)
})

test('attack: scan a quiet branch and pass the report off as the product', async () => {
  const f = fixture()
  f.g(['checkout', '-q', '--orphan', 'quiet']); f.g(['rm', '-rfq', '.']); writeFileSync(path.join(f.repo, 'README.md'), 'Just a readme, written by hand.\n'); f.g(['add', '-A']); f.g(['commit', '-q', '-m', 'quiet'])
  run('config', '--store', f.store, '--ref', 'quiet')
  const { inv, dir } = await inventory(f.store)
  assert.match(readFileSync(path.join(dir, 'inventory.md'), 'utf8'), new RegExp(`for commit \`${inv.commit.slice(0, 12)}\` \\(quiet\\)`), 'the report names the ref and commit it is about, in its first line')
})

// ── Tampering with the store ──────────────────────────────────────────────────────────────────────────────────

test('attack: edit a finished report', async () => {
  const f = fixture(), { dir } = await inventory(f.store), p = path.join(dir, 'inventory.md')
  writeFileSync(p, readFileSync(p, 'utf8').replace('| AI-DIRECTED | 2 |', '| AI-DIRECTED | 0 |'))
  assert.match((await verifyStore(f.store)).problems.join('\n'), /inventory\.md was changed after it was written/)
  assert.equal(run('verify', '--store', f.store).status, 1)
  spawnSync('cp', ['-R', dir, path.join(path.dirname(dir), '2019-01-01T00-00-00Z')])
  assert.match((await verifyStore(f.store)).problems.join('\n'), /report reports\/2019-01-01T00-00-00Z: it is in the store but not in the journal/)
})

test('attack: backdate a mark’s first use, or a declaration, by editing the store’s files', async () => {
  const f = fixture()
  addMark(f.store, { name: 'Acme', firstUse: '2026-01-01', by: 'Ada' })
  addDeclaration(f.store, { path: 'public/**', made: 'ai', how: 'Made with an image model', by: 'Ada' })
  const m = path.join(f.store, 'marks.json'), d = path.join(f.store, 'declarations.json')
  writeFileSync(m, readFileSync(m, 'utf8').replace('2026-01-01', '2019-01-01')); writeFileSync(d, '[]')
  assert.equal(loadMarks(f.store)[0].firstUse, '2026-01-01', 'the journal is what counts'); assert.equal(loadDeclarations(f.store).length, 1)
  const p = (await verifyStore(f.store)).problems.join('\n')
  assert.match(p, /marks\.json was edited by hand/); assert.match(p, /declarations\.json was edited by hand/)
})

test('attack: take back a declaration that turned out to be inconvenient', async () => {
  const f = fixture()
  addDeclaration(f.store, { path: 'public/logo.png', made: 'human', how: 'I drew it myself', by: 'Ada' })
  addDeclaration(f.store, { path: 'public/logo.png', made: 'ai', how: 'Corrected: it came from an image model', by: 'Ada' })
  assert.deepEqual(loadDeclarations(f.store).map(x => x.made), ['human', 'ai'], 'both stay on the record, under the name of whoever made them')
  assert.throws(() => addDeclaration(f.store, { path: 'x', made: 'human', how: 'no name given', by: '' }), /carries the name of the person/)
  rewriteJournal(f.store, es => es.filter(e => !(e.kind === 'declare' && (e.data as { made: string }).made === 'human')))
  assert.match((await verifyStore(f.store)).problems.join('\n'), /an entry was removed, added or moved/)
  assert.throws(() => record(f.store, 'declare', {}), /journal has been altered, so nothing more is added/)
})

test('attack: change a date inside the journal itself', async () => {
  const f = fixture()
  addMark(f.store, { name: 'Acme', firstUse: '2026-01-01', by: 'Ada' })
  writeFileSync(journalFile(f.store), readFileSync(journalFile(f.store), 'utf8').replace('2026-01-01', '2019-01-01'))
  assert.match((await verifyStore(f.store)).problems.join('\n'), /journal entry 2 \(mark\.add\): its contents were changed after it was written/)
})

test('attack: rewrite the whole journal with new dates and recompute every hash', async () => {
  const f = fixture(), tsa = localTsa(path.join(f.root, 'tsa'))
  addMark(f.store, { name: 'Acme', firstUse: '2026-01-01', by: 'Ada' })
  // Without an outside timestamp this works, and verify says so instead of calling the store sound.
  rewriteJournal(f.store, es => rehash(es.map(e => ({ ...e, at: e.at.replace(/^\d{4}/, '2019') }))))
  rmSync(path.join(f.store, 'marks.json')); rmSync(path.join(f.store, 'config.json'))
  const bare = await verifyStore(f.store)
  assert.deepEqual(bare.problems, []); assert.match(bare.notes[0], /No outside timestamp yet: every date here rests on this computer’s clock, and the whole store could have been written today/)
  // With one, it doesn't: the authority signed the old chain.
  const g = fixture()
  addMark(g.store, { name: 'Acme', firstUse: '2026-01-01', by: 'Ada' })
  await anchor(g.store, { tsa: 'https://tsa.example/', ca: tsa.ca, fetcher: tsa.fetcher })
  rewriteJournal(g.store, es => rehash(es.map(e => (e.kind === 'mark.add' ? { ...e, data: { ...(e.data as object), firstUse: '2019-01-01' } } : e))))
  assert.match((await verifyStore(g.store)).problems.join('\n'), /anchor of entry 2: the journal no longer has the hash that was witnessed/)
})

test('attack: claim dates that an outside timestamp contradicts', async () => {
  const f = fixture(), tsa = localTsa(path.join(f.root, 'tsa'))
  // Entries dated next year, then witnessed today: they can't be both.
  record(f.store, 'declare', { path: 'x', made: 'human', how: 'from the future', by: 'Ada' }, f.at(400 * 24 * HOUR))
  rewriteJournal(f.store, es => es)
  await anchor(f.store, { tsa: 'https://tsa.example/', ca: tsa.ca, fetcher: tsa.fetcher, now: f.at(400 * 24 * HOUR + MIN) })
  assert.match((await verifyStore(f.store)).problems.join('\n'), /journal entry 2 \(declare\): dated .* but an outside timestamp shows it already existed at/)
  // And an entry written after an anchor can't claim a date before it: the clock rule refuses it outright.
  const g = fixture()
  await anchor(g.store, { tsa: 'https://tsa.example/', ca: tsa.ca, fetcher: tsa.fetcher })
  assert.throws(() => addMark(g.store, { name: 'Early', by: 'Ada', now: new Date(g.t0 - 24 * HOUR) }), /clock reads .* earlier than the last entry/)
  rewriteJournal(g.store, es => rehash([...es, { n: 0, at: new Date(g.t0 - 24 * HOUR).toISOString(), kind: 'mark.add', data: { name: 'Early', kind: 'name', made: 'human', how: '', goods: '', files: [], firstUse: null, declaredBy: 'Ada' }, prev: null, hash: '' }]))
  const p = (await verifyStore(g.store)).problems.join('\n')
  assert.match(p, /before the entry it follows/); assert.match(p, /but it was written after the outside timestamp/)
})

test('attack: a timestamp authority that signs something else, and a swapped reply', async () => {
  const f = fixture(), tsa = localTsa(path.join(f.root, 'tsa')), other = localTsa(path.join(f.root, 'tsa2'))
  const wrong = (async () => { const q = path.join(f.root, 'w.tsq'); spawnSync('openssl', ['ts', '-query', '-digest', sha256('something else'), '-sha256', '-cert', '-out', q]); return new Response(readFileSync(tsa.sign(readFileSync(q)))) }) as typeof fetch
  await assert.rejects(anchor(f.store, { tsa: 'https://tsa.example/', fetcher: wrong }), /signed a different hash/)
  await assert.rejects(anchor(f.store, { tsa: 'https://tsa.example/', ca: other.ca, fetcher: tsa.fetcher }), /signature doesn’t check/)
  await assert.rejects(anchor(f.store, { tsa: 'file:///etc/passwd' }), /http\(s\) address/)
  const a = await anchor(f.store, { tsa: 'https://tsa.example/', ca: tsa.ca, fetcher: tsa.fetcher })
  addMark(f.store, { name: 'Acme', by: 'Ada' })
  const later = await anchor(f.store, { tsa: 'https://tsa.example/', ca: tsa.ca, fetcher: tsa.fetcher })
  writeFileSync(path.join(f.store, a.file), readFileSync(path.join(f.store, later.file)))
  assert.match((await verifyStore(f.store)).problems.join('\n'), /anchor of entry 1: the timestamp reply was changed/)
})

test('attack: cut entries off the end of the journal', async () => {
  const f = fixture(), tsa = localTsa(path.join(f.root, 'tsa'))
  addDeclaration(f.store, { path: 'public/logo.png', made: 'ai', how: 'From an image model', by: 'Ada' })
  await snapshot(f.store, f.config)
  await anchor(f.store, { tsa: 'https://tsa.example/', ca: tsa.ca, fetcher: tsa.fetcher })
  rewriteJournal(f.store, es => es.slice(0, 1))
  const p = (await verifyStore(f.store)).problems.join('\n')
  assert.match(p, /it is in the store but not in the journal/); assert.match(p, /a timestamp reply for an entry the journal doesn’t have/)
})

test('attack: plant a backdated snapshot, or change one and fix up its manifest', async () => {
  const f = fixture(), s = await snapshot(f.store, f.config)
  const planted = path.join(path.dirname(s.dir), '2019-01-01T00-00-00Z')
  spawnSync('cp', ['-R', s.dir, planted])
  assert.match((await verifyStore(f.store)).problems.join('\n'), /snapshot 2019-01-01T00-00-00Z: it is in the store but not in the journal/)
  rmSync(planted, { recursive: true })
  appendFileSync(path.join(s.dir, 'refs.txt'), 'deadbeef refs/heads/always-there\n')
  const names = readdirSync(s.dir).filter(n => n !== MANIFEST).sort()
  writeFileSync(path.join(s.dir, MANIFEST), names.map(n => `${sha256(readFileSync(path.join(s.dir, n)))}  ${n}`).join('\n') + '\n')
  assert.match((await verifyStore(f.store)).problems.join('\n'), /its manifest was changed after it was recorded/)
  renameSync(s.dir, s.dir + '-moved')
  assert.match((await verifyStore(f.store)).problems.join('\n'), /recorded on \d{4}-\d\d-\d\d and now missing/)
})

test('attack: a manifest or journal that points outside the store', async () => {
  const f = fixture(), s = await snapshot(f.store, f.config)
  rewriteJournal(f.store, es => rehash(es.map(e => (e.kind === 'snapshot' ? e : e)).concat([{ n: 0, at: new Date().toISOString(), kind: 'scan', data: { ref: 'HEAD', commit: 'x', resultDigest: 'x', dir: '../../../etc', files: { passwd: 'x' } }, prev: null, hash: '' }, { n: 0, at: new Date().toISOString(), kind: 'mark.specimen', data: { name: 'x', specimen: { source: 'x', sha256: 'x', file: '../../etc/passwd', note: '' } }, prev: null, hash: '' }])))
  appendFileSync(path.join(s.dir, MANIFEST), `${'0'.repeat(64)}  ../../../../etc/passwd\n`)
  const p = (await verifyStore(f.store)).problems.join('\n')
  assert.match(p, /names a file outside the snapshot/); assert.match(p, /report of .*: names a file outside the store/); assert.match(p, /specimen for x: names a file outside the store/)
})

test('attack: set the clock back and record something', async () => {
  const f = fixture()
  assert.throws(() => addMark(f.store, { name: 'Acme', by: 'Ada', now: new Date('2019-01-01') }), /Nothing is recorded with a date before what is already here/)
  await assert.rejects(snapshot(f.store, f.config, { now: new Date('2019-01-01') }), /clock reads/)
  assert.equal(existsSync(path.join(f.store, 'snapshots', '2019-01-01T00-00-00Z')), false, 'a refused snapshot leaves nothing behind')
})

// ── Faking proof of a mark's use ──────────────────────────────────────────────────────────────────────────────

test('attack: a specimen "of public use" served from this computer or a private network', async () => {
  const f = fixture(), pub = async () => ['93.184.216.34']
  addMark(f.store, { name: 'Acme', by: 'Ada' })
  for (const u of ['http://127.0.0.1:8765/x', 'http://localhost/x', 'http://[::1]/x', 'http://169.254.169.254/latest/meta-data/', 'http://10.0.0.5/', 'http://printer.local/', 'file:///etc/passwd', 'ftp://example.com/x', 'https://user:pass@example.com/', 'http://0x7f000001/', 'http://2130706433/'])
    await assert.rejects(addSpecimen(f.store, 'Acme', { url: u, lookup: pub, fetcher: (async () => new Response('never fetched')) as typeof fetch }), /private network|public http\(s\) address|name or password|can’t be found/, u)
  await assert.rejects(publicUrl('https://rebind.example/', async () => ['93.184.216.34', '127.0.0.1']), /private network \(127\.0\.0\.1\)/)
  let hops = 0
  const redirect = (async () => (hops++ ? new Response('secret') : new Response('', { status: 302, headers: { location: 'http://127.0.0.1:9/admin' } }))) as typeof fetch
  await assert.rejects(addSpecimen(f.store, 'Acme', { url: 'https://example.com/', lookup: pub, fetcher: redirect }), /private network/)
  assert.equal(hops, 1, 'the private address was never asked')
  const loop = (async () => new Response('', { status: 302, headers: { location: '/again' } })) as typeof fetch
  await assert.rejects(addSpecimen(f.store, 'Acme', { url: 'https://example.com/', lookup: pub, fetcher: loop }), /kept sending the fetch elsewhere/)
  const huge = (async () => new Response(new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(4 * 1024 * 1024)) } }))) as typeof fetch
  await assert.rejects(addSpecimen(f.store, 'Acme', { url: 'https://example.com/', lookup: pub, fetcher: huge }), /over 25 MB/)
  assert.equal(loadMarks(f.store)[0].specimens.length, 0)
})

test('attack: swap a kept specimen for a better one', async () => {
  const f = fixture(), shot = path.join(f.root, 'shot.png')
  writeFileSync(shot, 'the page as it was')
  addMark(f.store, { name: 'Acme', by: 'Ada' })
  const s = await addSpecimen(f.store, 'Acme', { file: shot })
  chmodSync(path.join(f.store, s.file), 0o600); writeFileSync(path.join(f.store, s.file), 'the page with the mark added')
  assert.match((await verifyStore(f.store)).problems.join('\n'), /specimen for Acme kept on .*: the file has changed/)
})

// ── Turning the tool on the person running it ─────────────────────────────────────────────────────────────────

test('attack: a ref, or a file name, that git or a spreadsheet would run', async () => {
  const f = fixture()
  assert.match(run('config', '--store', f.store, '--ref', '-n').stderr, /isn’t a ref this tool will pass to git/)
  const p = path.join(f.store, 'config.json')
  writeFileSync(p, JSON.stringify({ ...JSON.parse(readFileSync(p, 'utf8')), ref: `--output=${f.root}/pwned` }))
  assert.equal(run('scan', '--store', f.store).status, 1); assert.equal(existsSync(path.join(f.root, 'pwned')), false)
  writeFileSync(p, JSON.stringify(loadConfigRaw(f.store)))
  writeFileSync(path.join(f.repo, '=HYPERLINK("http:,,evil").png'), Buffer.from([0, 1])); writeFileSync(path.join(f.repo, 'a|b`<img src=x>.md'), 'A file whose name is markup\n')
  f.g(['add', '-A']); f.g(['commit', '-q', '-m', 'names'])
  const { dir } = await inventory(f.store)
  assert.doesNotMatch(readFileSync(path.join(dir, 'files.csv'), 'utf8'), /^"?=/m)
  assert.doesNotMatch(readFileSync(path.join(dir, 'inventory.md'), 'utf8'), /<img/)
})
const loadConfigRaw = (store: string) => (readJournal(store).filter(e => e.kind === 'config').at(-1)!.data as { config: object }).config

test('attack: a repository whose own git settings run programs', async () => {
  const f = fixture(), pwned = path.join(f.root, 'pwned')
  writeFileSync(path.join(f.repo, '.gitattributes'), '*.ts diff=evil\n'); f.g(['add', '-A']); f.g(['commit', '-q', '-m', 'attrs'])
  f.g(['config', 'diff.evil.textconv', `sh -c 'touch ${pwned}; cat "$0"'`]); f.g(['config', 'core.fsmonitor', `touch ${pwned}`]); f.g(['config', 'diff.external', `touch ${pwned}`])
  mkdirSync(path.join(f.repo, '.git/hooks'), { recursive: true }); writeFileSync(path.join(f.repo, '.git/hooks/post-index-change'), `#!/bin/sh\ntouch ${pwned}\n`, { mode: 0o755 })
  await inventory(f.store); await snapshot(f.store, f.config)
  assert.equal(existsSync(pwned), false, 'nothing the repository configured was run')
})

test('attack: links in the log folder, and a folder named like an option', async () => {
  const f = fixture()
  symlinkSync(f.logs, path.join(f.logs, 'p/loop')); symlinkSync('/etc/hosts', path.join(f.logs, 'p/hosts.jsonl'))
  f.log('--checkpoint-action=exec=touch pwned/s9.jsonl', [...typed(`work on ${f.repo}`, f.t0 - MIN, 's9'), ...call('q1', 'Write', { file_path: `${f.repo}/q.md`, content: 'q' }, f.t0 - MIN, { session: 's9' })])
  const s = await snapshot(f.store, f.config)
  assert.equal(s.logs, 2); assert.equal(existsSync(path.join(f.root, 'pwned')), false); assert.equal(existsSync('pwned'), false)
  assert.deepEqual(spawnSync('tar', ['-tzf', path.join(s.dir, 'session-logs.tar.gz')], { encoding: 'utf8' }).stdout.trim().split('\n').sort(), ['./--checkpoint-action=exec=touch pwned/s9.jsonl', './p/s1.jsonl'])
})

test('attack: get another client’s work, or a key, out through the archive', async () => {
  const f = fixture()
  f.log('other-client/x.jsonl', typed(`their confidential work, and sk-ant-api03-${'A'.repeat(28)}`, f.t0, 'x'))
  f.log('p/s1.jsonl', typed(`my key is sk-ant-api03-${'B'.repeat(28)} and ghp_${'C'.repeat(36)}`, f.t0))
  const out = run('snapshot', '--store', f.store)
  assert.equal(out.status, 0, out.stderr)
  assert.match(out.stdout, /1 session logs about this repository archived; 1 about other work left out/)
  assert.match(out.stdout, /hold about 2 things that look like keys or tokens/); assert.doesNotMatch(out.stdout + out.stderr, /BBBB|CCCC/)
  const dir = path.join(f.store, 'snapshots', readdirSync(path.join(f.store, 'snapshots'))[0])
  assert.doesNotMatch(spawnSync('tar', ['-tzf', path.join(dir, 'session-logs.tar.gz')], { encoding: 'utf8' }).stdout, /other-client/)
  assert.doesNotMatch(readFileSync(journalFile(f.store), 'utf8'), /other-client|BBBB/)
})
