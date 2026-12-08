// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
// A practice project for the tutorial: a tiny repository and a made-up assistant session log.
//   node examples/make-demo.mjs <empty folder>
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const target = process.argv[2]
if (!target) { console.error('Say where: node examples/make-demo.mjs <empty folder>'); process.exit(1) }
if (existsSync(target) && readdirSync(target).length) { console.error(`${target} isn't empty, so nothing was written.`); process.exit(1) }
mkdirSync(target, { recursive: true })
const root = realpathSync(target), repo = path.join(root, 'repo'), logs = path.join(root, 'logs')
for (const d of [path.join(repo, 'src'), path.join(repo, 'brand'), path.join(logs, 'demo-project')]) mkdirSync(d, { recursive: true })

const greet = ['export function greet(name) {', '  const clean = String(name).trim() || "friend"', '  return `Hello, ${clean}. Welcome aboard.`', '}']
const byHand = ['// Written by hand: the shop opens at nine', 'export const OPENING_HOUR = 9']
writeFileSync(path.join(repo, 'src/greet.js'), greet.join('\n') + '\n')
writeFileSync(path.join(repo, 'src/hours.js'), byHand.join('\n') + '\n')
writeFileSync(path.join(repo, 'brand/logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 1, 2, 3]))

// The session, a minute ago: a person asks, the assistant writes one file, and one of its edits is turned down.
const at = ms => new Date(Date.now() - 60_000 + ms).toISOString()
const call = (id, name, input, ms, error) => [
  { type: 'assistant', timestamp: at(ms), sessionId: 'demo', message: { content: [{ type: 'tool_use', id, name, input }] } },
  { type: 'user', timestamp: at(ms + 1), sessionId: 'demo', message: { content: [{ type: 'tool_result', tool_use_id: id, ...(error ? { is_error: true } : {}), content: error ? 'The user rejected this edit.' : 'ok' }] } },
]
const lines = [
  { type: 'user', timestamp: at(0), sessionId: 'demo', message: { content: 'Write a greeting function' } },
  ...call('t1', 'Write', { file_path: path.join(repo, 'src/greet.js'), content: greet.join('\n') }, 10),
  ...call('t2', 'Write', { file_path: path.join(repo, 'src/hours.js'), content: byHand.join('\n') }, 20, true),
]
writeFileSync(path.join(logs, 'demo-project', 'session.jsonl'), lines.map(l => JSON.stringify(l)).join('\n') + '\n')

const git = (...a) => { const r = spawnSync('git', ['-C', repo, '-c', 'user.name=Demo Person', '-c', 'user.email=demo@example.com', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8' }); if (r.status !== 0) throw new Error(r.stderr) }
git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-q', '-m', 'A greeting, opening hours and a logo')
console.log(`Practice project ready.\n  repository   ${repo}\n  session logs ${logs}`)
