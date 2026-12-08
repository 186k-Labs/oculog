// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
import path from 'node:path'
import { ofKind, readJournal, record } from './journal.ts'
import { globToRegExp, writePrivate } from './util.ts'

/*
 * Declarations: what a person says about files the logs can't speak for (a photograph, a logo drawn elsewhere, an
 * image an AI tool made in a browser, code typed by hand). A declaration is grade C: someone's word, with their name
 * and the date it was given. It lives in the journal, so it can be followed by a later one but never taken back or
 * redated: a false declaration stays on the record under the name of whoever made it.
 */
export const DECLARED = ['human', 'ai', 'both', 'third-party'] as const
export interface Declaration { path: string; made: (typeof DECLARED)[number] | 'unknown'; how: string; by: string; at: string }
type Stored = Omit<Declaration, 'at'>
export const loadDeclarations = (store: string): Declaration[] => ofKind<Stored>(readJournal(store), 'declare').map(e => ({ ...e.data, at: e.at }))
export const declarationsView = (store: string) => path.join(store, 'declarations.json')

export function addDeclaration(store: string, o: { path: string; made: string; how: string; by: string; now?: Date }): Declaration {
  if (!o.path) throw new Error('Say which files: --path "public/brand/**"')
  if (!(DECLARED as readonly string[]).includes(o.made)) throw new Error(`--made is one of: ${DECLARED.join(', ')}`)
  if (o.how.trim().length < 5) throw new Error('Say how they were made (who, with what tool, what was changed after): --how "…"')
  if (!o.by.trim() || o.by === 'unknown') throw new Error('A declaration carries the name of the person making it: --by "…"')
  globToRegExp(o.path)
  const e = record<Stored>(store, 'declare', { path: o.path, made: o.made as Declaration['made'], how: o.how.trim(), by: o.by.trim() }, o.now)
  writePrivate(declarationsView(store), JSON.stringify(loadDeclarations(store), null, 2) + '\n')
  return { ...e.data, at: e.at }
}
/** The latest declaration that covers a path. */
export function declaredFor(p: string, all: Declaration[]): Declaration | null {
  for (let i = all.length - 1; i >= 0; i--) if (all[i].path === p || globToRegExp(all[i].path).test(p)) return all[i]
  return null
}
