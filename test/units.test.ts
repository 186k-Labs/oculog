import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Evidence, classifyLine, norm, trivial } from '../src/attribute.ts'
import { declaredFor } from '../src/declare.ts'
import { parseBlame } from '../src/gitread.ts'
import { checkJournal, entryHash, type Entry } from '../src/journal.ts'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { added, heredocs, inspect, newState, readLogs, visitLine, type AiText } from '../src/logs.ts'
import { privateAddress } from '../src/marks.ts'
import { cell, md } from '../src/report.ts'
import { canon, flags, globToRegExp, safeRef } from '../src/util.ts'
import { call, typed } from './helpers.ts'

test('globs match repository paths', () => {
  assert.ok(globToRegExp('**/package-lock.json').test('a/b/package-lock.json'))
  assert.ok(globToRegExp('**/dist/**').test('x/dist/y/z.js'))
  assert.ok(!globToRegExp('*.png').test('a/b.png'))
  assert.ok(globToRegExp('public/brand/**').test('public/brand/logo.svg'))
  assert.ok(!globToRegExp('a.b').test('aXb'))
})
test('flags', () => {
  assert.deepEqual(flags(['add', '--name', 'A B', '--no-logs', '--x', 'y']), { _: ['add'], name: 'A B', 'no-logs': true, x: 'y' })
})
test('the same facts always hash the same, whatever order their keys came in', () => {
  assert.equal(canon({ b: 1, a: [{ d: 2, c: null }], e: undefined }), '{"a":[{"c":null,"d":2}],"b":1}')
})
test('a ref is never something git would read as an option', () => {
  for (const r of ['HEAD', 'origin/main', 'v1.0', 'main~2', 'HEAD^{commit}', 'feature/x-y']) assert.equal(safeRef(r), r)
  for (const r of ['--output=x', '-n', '', 'a b', 'a;b', '$(x)', 'a..b', '`x`']) assert.throws(() => safeRef(r), /isn’t a ref/, r)
})
test('here-documents give the text a command wrote', () => {
  assert.deepEqual(heredocs("cat > a.ts <<'EOF'\nconst a = 1\nconst b = 2\nEOF\necho ok"), ['const a = 1\nconst b = 2'])
  assert.deepEqual(heredocs('python3 - <<PY\nprint(1)\nPY\ncat <<-END > x\n\thello\n\tEND'), ['print(1)', '\thello'])
  assert.deepEqual(heredocs('echo "a << b"'), [])
})
test('an edit is credited with the lines it added, not the ones it carried over', () => {
  assert.equal(added('const mine = 1\nreturn x', 'const mine = 1\nconst theirs = 2\nreturn x'), 'const theirs = 2')
  assert.equal(added('', 'a\nb'), 'a\nb')
})
test('a log gives edits, commands and typed instructions, and only calls whose result came back clean', () => {
  const got: AiText[] = [], cmds: string[] = []
  let said = 0
  const v = { text: (t: AiText) => got.push(t), shell: (c: { command: string }) => cmds.push(c.command), instruction: () => said++ }
  const st = newState('/logs/s1.jsonl'), at = Date.parse('2026-01-02T03:04:05.000Z'), feed = (ls: object[]) => { for (const l of ls) visitLine(JSON.stringify(l), st, v) }
  feed(call('a', 'Edit', { file_path: '/w/lib/a.ts', old_string: 'x', new_string: 'const y = 2' }, at))
  feed(call('b', 'Write', { file_path: '/w/b.md', content: 'hello there' }, at))
  feed(call('c', 'MultiEdit', { file_path: '/w/c.ts', edits: [{ old_string: '', new_string: 'one' }, { old_string: 'one', new_string: 'one\ntwo' }] }, at))
  feed(call('d', 'Bash', { command: "cat > d.ts <<'EOF'\nexport const d = 4\nEOF" }, at))
  feed(call('e', 'Write', { file_path: '/w/rejected.ts', content: 'never reached the file' }, at, { error: true }))
  feed(call('f', 'Write', { file_path: '/w/unanswered.ts', content: 'no result in the log' }, at, { noResult: true }))
  feed(call('a', 'Write', { file_path: '/w/replay.ts', content: 'an id used twice' }, at))
  feed([{ type: 'assistant', timestamp: new Date(at).toISOString(), message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: '/w/noid.ts', content: 'no id' } }] } }])
  feed(typed('please add a thing', at))
  feed([{ type: 'user', timestamp: new Date(at).toISOString(), isMeta: true, message: { content: 'meta' } }, { type: 'user', timestamp: new Date(at).toISOString(), message: { content: '<system-reminder>x</system-reminder>' } }])
  feed(typed('earlier than everything', at - 3_600_000))
  visitLine('{"type":"user", broken', st, v)
  assert.deepEqual(got.map(g => [g.file, g.text, g.via]), [['/w/lib/a.ts', 'const y = 2', 'edit'], ['/w/b.md', 'hello there', 'edit'], ['/w/c.ts', 'one', 'edit'], ['/w/c.ts', 'two', 'edit'], ['', 'export const d = 4', 'shell']])
  assert.equal(got[0].line, 1); assert.equal(got[0].log, '/logs/s1.jsonl')
  assert.equal(cmds.length, 1); assert.equal(said, 2)
  assert.deepEqual([st.health.rejected, st.health.unconfirmed, st.pending.size, st.health.backwards, st.health.unreadable], [1, 2, 1, 1, 1])
})
test('a log line holding a Unicode line separator is still one line', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'oculog-')), f = path.join(dir, 's.jsonl'), got: AiText[] = []
  writeFileSync(f, call('u', 'Write', { file_path: '/w/a.md', content: 'first half\u2028second half\u2029third' }, Date.now()).map(l => JSON.stringify(l)).join('\r\n') + '\n')
  const [h] = await readLogs([f], { text: t => got.push(t) })
  assert.deepEqual([h.lines, h.unreadable, got.length], [2, 0, 1])
  assert.deepEqual((await inspect(f, ['/w/a.md'], null)).lines, 2)
})
test('blame output is read line by line', () => {
  const h = 'a'.repeat(40)
  const out = `${h} 1 1 2\nauthor Ada\nauthor-mail <ada@example.com>\nauthor-time 1\ncommitter-time 1700000000\nfilename x\n\tfirst line\n${h} 2 2\nauthor Ada\nauthor-mail <ada@example.com>\ncommitter-time 1700000000\n\t\tindented\n`
  const l = parseBlame(out)
  assert.equal(l.length, 2)
  assert.deepEqual(l[0], { n: 1, commit: h, author: 'Ada', mail: 'ada@example.com', time: 1700000000000, text: 'first line' })
  assert.equal(l[1].text, '\tindented')
})
test('trivial lines carry no authorship', () => {
  for (const s of ['', '  }', '});', '*/', 'x']) assert.ok(trivial(s), s)
  for (const s of ['return x', 'const a = 1', '# Title']) assert.ok(!trivial(s), s)
  assert.equal(norm('  a   b\t c '), 'a b c')
})
test('evidence: same file is direct, text alone is inferred, later than the commit is nothing', () => {
  const long = 'export const answer = computeTheAnswer(input)', short = 'return total'
  const ev = new Evidence(new Set([long, short]))
  ev.add('s1', 1_000_000, '/tmp/worktree/lib/a.ts', `${long}\n${short}`)
  ev.add('s2', 2_000_000, '', long)
  assert.deepEqual(ev.find('lib/a.ts', `  ${long}`, 1_500_000), { grade: 'A', session: 's1' })
  assert.deepEqual(ev.find('lib/other.ts', long, 1_500_000), { grade: 'B', session: 's1' })
  assert.equal(ev.find('lib/other.ts', short, 1_500_000), null, 'a short line in another file could be anyone’s')
  assert.equal(ev.find('b/a.ts', short, 1_500_000), null, 'lib/a.ts is not b/a.ts')
  assert.equal(ev.find('lib/a.ts', long, 100_000), null, 'written after the commit: not its source')
  assert.ok(ev.after('lib/a.ts', long, 100_000)); assert.ok(!ev.after('lib/a.ts', long, 1_500_000))
  const bot = (a: string) => /\[bot\]/.test(a)
  const line = (text: string, time: number, author = 'Ada') => ({ n: 1, commit: 'c', author, mail: 'a@b', time, text })
  assert.deepEqual(classifyLine(line(long, 1_500_000), 'lib/a.ts', ev, bot), { cls: 'AI-DIRECTED', grade: 'A' })
  assert.deepEqual(classifyLine(line('const mine = 1', 1_500_000), 'lib/a.ts', ev, bot), { cls: 'NO-AI-RECORD', grade: 'B', after: undefined })
  assert.deepEqual(classifyLine(line('const mine = 1', 1_500_000), 'lib/a.ts', ev, bot, 1_200_000), { cls: 'UNKNOWN', grade: '-', after: undefined }, 'after the evidence broke, absence proves nothing')
  assert.deepEqual(classifyLine(line('const old = 1', 5), 'lib/a.ts', ev, bot), { cls: 'UNKNOWN', grade: '-', after: undefined })
  assert.deepEqual(classifyLine(line('const auto = 1', 1_500_000, 'forge[bot]'), 'lib/a.ts', ev, bot), { cls: 'AI-AUTONOMOUS', grade: 'B' })
  assert.deepEqual(classifyLine(line('}', 1_500_000), 'lib/a.ts', ev, bot), { cls: 'TRIVIAL', grade: '-' })
})
test('the latest declaration that covers a path wins', () => {
  const d = (path: string, made: 'human' | 'ai') => ({ path, made, how: 'x', by: 'a', at: 't' })
  const all = [d('public/**', 'human'), d('public/brand/logo.png', 'ai')]
  assert.equal(declaredFor('public/brand/logo.png', all)?.made, 'ai')
  assert.equal(declaredFor('public/photo.jpg', all)?.made, 'human')
  assert.equal(declaredFor('src/a.ts', all), null)
})
test('a journal shows a changed entry, a removed one, a reordered one and a date that runs backwards', () => {
  const mk = (n: number, at: string, data: unknown, prev: string | null): Entry => { const b = { n, at, kind: 'x', data, prev }; return { ...b, hash: entryHash(b) } }
  const a = mk(1, '2026-01-01T00:00:00.000Z', { v: 1 }, null), b = mk(2, '2026-01-02T00:00:00.000Z', { v: 2 }, a.hash), c = mk(3, '2026-01-03T00:00:00.000Z', { v: 3 }, b.hash)
  assert.deepEqual(checkJournal([a, b, c]), [])
  assert.match(checkJournal([a, { ...b, data: { v: 9 } }, c])[0], /entry 2 .*changed after it was written/)
  assert.ok(checkJournal([a, c]).some(p => /removed, added or moved/.test(p)))
  assert.ok(checkJournal([b, a, c]).length >= 2)
  const late = mk(2, '2025-01-01T00:00:00.000Z', {}, a.hash)
  assert.match(checkJournal([a, late])[0], /before the entry it follows/)
})
test('addresses on this computer or a private network are not public', () => {
  for (const a of ['127.0.0.1', '10.1.2.3', '192.168.0.9', '172.16.0.1', '172.31.255.255', '169.254.169.254', '0.0.0.0', '100.64.0.1', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '224.0.0.1']) assert.ok(privateAddress(a), a)
  for (const a of ['93.184.216.34', '172.32.0.1', '8.8.8.8', '2606:2800:220:1::1']) assert.ok(!privateAddress(a), a)
})
test('text from a repository can’t become a formula in a spreadsheet or markup in a report', () => {
  assert.equal(cell('=HYPERLINK("http://evil","x")'), `"'=HYPERLINK(""http://evil"",""x"")"`)
  for (const s of ['+1', '-1', '@SUM(A1)', '\tx']) assert.ok(cell(s).replace(/^"/, '').startsWith("'"), s)
  assert.equal(cell('lib/a.ts'), 'lib/a.ts'); assert.equal(cell(12), '12')
  assert.equal(md('a|b\n# [x](javascript:1) <img>'), 'a\\|b \\# \\[x\\](javascript:1) \\<img\\>')
})
