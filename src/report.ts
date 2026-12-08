// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
import { existsSync } from 'node:fs'
import path from 'node:path'
import { CLASSES, type Class, type FileResult, type Inventory } from './attribute.ts'
import { declaredFor, type Declaration } from './declare.ts'
import { gaps, type Mark } from './marks.ts'
import type { Witness } from './run.ts'
import { privateDir, writePrivate } from './util.ts'

/*
 * The inventory as files: inventory.json (everything), files.csv (a row a file) and inventory.md (what a person or
 * their counsel reads). The report states what the record shows and how strong it is. It draws no legal conclusion.
 * It opens with what a reader should doubt, and it prints the rules it was made under.
 */
const AUTHORED: Class[] = ['NO-AI-RECORD', 'AI-DIRECTED', 'AI-AUTONOMOUS', 'UNKNOWN']
const num = (n: number) => n.toLocaleString('en-US')
const pct = (n: number, of: number) => (of ? `${((100 * n) / of).toFixed(1)}%` : '–')
/** Text from a repository or a person, made safe to sit in a Markdown table or sentence. */
export const md = (s: string) => s.replace(/[\r\n\t]+/g, ' ').replace(/[\\`*_[\]<>|#!~]/g, c => `\\${c}`).slice(0, 300)
const table = (head: string[], rows: (string | number)[][], left = false) => [`| ${head.join(' | ')} |`, `| ${head.map((_, i) => (i && !left ? '--:' : ':--')).join(' | ')} |`, ...rows.map(r => `| ${r.map(c => (typeof c === 'number' ? num(c) : c)).join(' | ')} |`)].join('\n')
const sum = (files: FileResult[], k: Class) => files.reduce((n, f) => n + (f.counts[k] ?? 0), 0)
export interface Sealing { journal: { n: number; hash: string }; witness: Witness }

/** Marks name their own files; those count as declarations too. */
export function allDeclarations(decls: Declaration[], marks: Mark[]): Declaration[] {
  return [...marks.flatMap(m => m.files.map(f => ({ path: f, made: m.made, how: m.how || `the mark “${m.name}”`, by: m.declaredBy, at: m.declaredAt }))), ...decls]
}

export function markdown(inv: Inventory, marks: Mark[], decls: Declaration[], seal?: Sealing): string {
  const text = inv.files.filter(f => f.kind === 'text'), assets = inv.files.filter(f => f.kind === 'asset')
  const authored = AUTHORED.reduce((n, k) => n + sum(text, k), 0), all = allDeclarations(decls, marks)
  const folders = new Map<string, FileResult[]>()
  for (const f of text) { const top = f.path.includes('/') ? f.path.split('/')[0] : '(top level)'; folders.set(top, [...(folders.get(top) ?? []), f]) }
  const folderRows = [...folders].map(([top, fs]) => ({ top, fs, n: AUTHORED.reduce((s, k) => s + sum(fs, k), 0) })).filter(r => r.n).sort((a, b) => b.n - a.n).slice(0, 25)
  const own = assets.filter(a => !a.counts['GENERATED'] && !a.counts['THIRD-PARTY'])
  const undeclared = own.filter(a => a.counts['UNKNOWN'] && !declaredFor(a.path, all))
  const humanDeclared = text.filter(f => declaredFor(f.path, all)?.made === 'human').reduce((n, f) => n + (f.counts['NO-AI-RECORD'] ?? 0), 0)
  const alerts = inv.findings.filter(f => f.level === 'alert'), notes = inv.findings.filter(f => f.level === 'note'), w = seal?.witness
  const out: string[] = [
    `# Provenance inventory: ${md(path.basename(inv.repo))}`,
    '',
    `Made ${inv.made.slice(0, 10)} by ${inv.tool}, for commit \`${inv.commit.slice(0, 12)}\` (${md(inv.ref)}).`,
    '',
    'This is a record of facts and of how strong the record is. It states no legal conclusion: whether a part is protected, and who owns it, is a question for counsel. It certifies nothing, and a copy of it is only as good as the store it can be checked against.',
    '',
    '## What a reader should question first',
    '',
    ...(alerts.length ? alerts.map(f => `- **${md(f.text)}**`) : ['- Nothing in the evidence contradicts itself: no sealed log is missing or altered, no entry is dated before a seal that lacked it, and no commit is dated before its parent.']),
    ...notes.map(f => `- ${md(f.text)}`),
    `- ${w?.anchors ? `An outside timestamp shows the record up to journal entry ${w.covered} existed by ${w.last?.slice(0, 10)}. The first was on ${w.first?.slice(0, 10)}: dates claimed before that rest on this computer’s clock.` : 'No outside timestamp: every date below rests on this computer’s clock.'}`,
    `- The logs were first sealed on ${inv.logs.firstSealed?.slice(0, 10) ?? inv.made.slice(0, 10)}. Before that date nothing here can tell a real log from an edited one.`,
    '',
    '## The evidence that was read',
    '',
    `- The repository’s history at that commit: ${num(inv.files.length)} files.`,
    `- ${num(inv.logs.files)} assistant session logs about this repository (digest \`${inv.logs.digest.slice(0, 16)}…\`), the earliest entry from ${inv.logs.earliest?.slice(0, 10) ?? 'no date'}. ${num(inv.logs.unrelated)} logs about other work were left unread.`,
    `- In them: ${num(inv.logs.sessions)} sessions that touched files, ${num(inv.logs.instructions)} instructions typed by a person, ${num(inv.logs.edits)} writes by an assistant that went through.`,
    `- Not counted: ${num(inv.logs.rejected)} writes that failed or were rejected, ${num(inv.logs.unconfirmed)} with no result in the log, ${num(inv.logs.setAside)} set aside for their dates.`,
    '',
    '## Lines of text, by what the record shows',
    '',
    `${num(authored)} lines carry authorship (blank and bracket-only lines, generated files and third-party files are counted apart).`,
    '',
    table(['Class', 'Lines', 'Share'], AUTHORED.map(k => [k, sum(text, k), pct(sum(text, k), authored)])),
    '',
    `NO-AI-RECORD is not “written by a person”. It means the logs that were read hold no record of an assistant writing the line. ${humanDeclared ? `A person has declared ${num(humanDeclared)} of those lines to be their own work (grade C).` : 'No person has declared any of those lines to be their own work.'}`,
    '',
    table(['Counted apart', 'Lines'], (['TRIVIAL', 'GENERATED', 'THIRD-PARTY'] as Class[]).map(k => [k, sum(text, k)])),
    '',
    '## How strong the record is',
    '',
    `- Grade A, direct: ${num(inv.gradeA)} lines or files where a log shows the assistant writing that text to that file before the commit, and the write going through.`,
    `- Grade B, inferred: ${num(inv.gradeB)} AI lines or files matched by text alone or by the committing account; and every NO-AI-RECORD line, which is inferred from the absence of a record.`,
    `- Grade C, declared: ${num(all.length)} declarations by a named person (in the journal, dated, never removed).`,
    '',
    '## The rules this was made under',
    '',
    'Rules decide what is counted, so they are listed. One that isn’t standard was added in this store, and the journal says when.',
    '',
    table(['Rule', 'Pattern', 'Standard', 'Lines it decided'], inv.rules.filter(r => r.lines || !r.standard).map(r => [r.kind === 'bot' ? 'agent account' : r.kind, `\`${r.pattern.replace(/`/g, '')}\``, r.standard ? 'yes' : '**no**', num(r.lines)]), true),
    '',
    '## By folder',
    '',
    table(['Folder', 'Authored lines', ...AUTHORED], folderRows.map(r => [md(r.top), r.n, ...AUTHORED.map(k => sum(r.fs, k))])),
    '',
    '## Images, audio, fonts and other files that aren’t text',
    '',
    `${num(own.length)} files. Each is one unit: copyright in a picture doesn’t divide by line.`,
    '',
    table(['Record', 'Files'], [
      ['An assistant wrote the file in a session (A)', own.filter(a => a.counts['AI-DIRECTED'] && a.gradeA).length],
      ['Named in a command an assistant ran before it was committed (B)', own.filter(a => a.counts['AI-DIRECTED'] && !a.gradeA).length],
      ['First committed by an agent account (B)', own.filter(a => a.counts['AI-AUTONOMOUS']).length],
      ['No record, declared by a person (C)', own.filter(a => a.counts['UNKNOWN'] && declaredFor(a.path, all)).length],
      ['No record and no declaration', undeclared.length],
    ]),
    '',
  ]
  if (undeclared.length) out.push('Still to declare (`oculog declare --path … --made … --how …`):', '', ...undeclared.slice(0, 60).map(a => `- ${md(a.path)}`), ...(undeclared.length > 60 ? [`- and ${num(undeclared.length - 60)} more, in files.csv`] : []), '')
  out.push('## Brand register', '')
  if (!marks.length) out.push('No marks recorded yet. Add each name, logo, tagline and character: `oculog marks add --name …`', '')
  else out.push(
    'Trademark rights come from use, not from authorship: a mark made with AI can still be a mark. What a filing or a dispute asks for is below. Dates of first use are what a person declared; a specimen’s date is when this tool kept it.',
    '',
    table(['Mark', 'Kind', 'Made by', 'First use (declared)', 'Clearance notes', 'Specimens', 'Earliest specimen kept'], marks.map(m => [md(m.name), m.kind, m.made, m.firstUse ?? '–', String(m.clearance.length), String(m.specimens.length), m.specimens[0]?.at.slice(0, 10) ?? '–']), true),
    '',
    ...marks.filter(m => gaps(m).length).map(m => `- **${md(m.name)}**: ${gaps(m).map(md).join('; ')}.`),
    '',
  )
  out.push('## What this record can’t see', '', ...inv.caveats.map(c => `- ${c}`), '')
  out.push('## How to check this report', '', `- Result digest \`${inv.resultDigest}\`: anyone with the same commit, logs and rules gets the same digest from the same tool.`, `- Tool source digest \`${inv.toolDigest}\` (${inv.tool}).`, ...(seal ? [`- It follows journal entry ${seal.journal.n} (\`${seal.journal.hash}\`). \`oculog verify\` checks this file against the journal.`] : []), '')
  return out.join('\n')
}

/** A cell a spreadsheet won't run: one that begins like a formula is given a leading apostrophe. */
export const cell = (s: string | number) => { let t = String(s); if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`; return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t }
export function csv(inv: Inventory, all: Declaration[]): string {
  const rows = [['path', 'kind', 'lines', ...CLASSES, 'grade_a', 'grade_b', 'declared', 'declared_by', 'note']]
  for (const f of inv.files) { const d = declaredFor(f.path, all); rows.push([f.path, f.kind, String(f.lines), ...CLASSES.map(k => String(f.counts[k] ?? 0)), String(f.gradeA), String(f.gradeB), d?.made ?? '', d?.by ?? '', f.note ?? '']) }
  return rows.map(r => r.map(cell).join(',')).join('\n') + '\n'
}

export function writeReport(store: string, inv: Inventory, marks: Mark[], decls: Declaration[], seal?: Sealing): string {
  // A report is never written over: a second one in the same second gets its own folder.
  const base = path.join(store, 'reports', inv.made.replace(/[:.]/g, '-').replace(/-\d{3}Z$/, 'Z'))
  let dir = base
  for (let n = 2; existsSync(dir); n++) dir = `${base}-${n}`
  privateDir(path.join(store, 'reports')); privateDir(dir)
  writePrivate(path.join(dir, 'inventory.json'), JSON.stringify({ ...inv, marks, declarations: decls, follows: seal?.journal ?? null }, null, 2) + '\n')
  writePrivate(path.join(dir, 'files.csv'), csv(inv, allDeclarations(decls, marks)))
  writePrivate(path.join(dir, 'inventory.md'), markdown(inv, marks, decls, seal))
  return dir
}
