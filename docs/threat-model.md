# Threat model: how this record can be cheated, and what stops it

Oculog is run by the person whose work it describes, on their own computer, over evidence they hold. That person
may want it to say something that isn't so. So may someone attacking them. This page lists every way we found to make
the record lie or to turn the tool against its user, what the first build (0.0.1) did, what the current build does,
and what is still possible. Nothing here is hidden to look stronger: a record that overstates itself is worth less than
one that says where it stops.

Each numbered attack has a test in `test/attacks.test.ts`. `redteam/attacks-on-0.0.1.sh` is the first set, as run
against the first build: 13 of 13 worked.

## The four rules everything else follows from

1. **The tool never says "human".** It says `NO-AI-RECORD`: no record was found that an assistant wrote the line. Only
   a named person can say "I wrote this", as a dated declaration (grade C). Removing evidence can therefore never
   produce a positive claim.
2. **Evidence is sealed, and a broken seal costs the person who broke it.** Each scan records every relevant log's
   size, line count and hash. A sealed log that later goes missing, or no longer begins the way it did, turns every
   line since that log began from `NO-AI-RECORD` into `UNKNOWN`. An entry dated before a seal that didn't contain it is
   set aside. Tampering moves lines to "unknown", never to the answer the tamperer wanted.
3. **Every fact is in one append-only, hash-chained journal.** Marks, declarations, settings, snapshots, reports and
   seals are read back from it. Editing a file in the store changes nothing and shows in `verify`.
4. **A date is only as good as its outside witness.** A hash chain proves order, not time. `anchor` sends the journal's
   hash (nothing else) to a timestamp authority. What came before an anchor existed by then; what came after was
   written after. Without an anchor, `verify` and every report say that all dates rest on one computer's clock.

## Making AI-made work look human-made

| # | What someone does | 0.0.1 | Now | What is left |
|:--|:--|:--|:--|:--|
| 1 | Deletes the session log that shows the assistant writing the code | Lines became `HUMAN` | Alert; the lines become `UNKNOWN` | Deleting before the first seal (2) |
| 2 | Deletes or edits logs **before the first seal** | Same | Can't be detected. The lines read `NO-AI-RECORD`, the report says that is not "written by a person", and says the date sealing began | Real. Seal on day one and anchor. The provider's own records of the requests are the only independent check |
| 3 | Edits the assistant's write out of a sealed log | Lines became `HUMAN` | Alert; the log is set aside; the lines become `UNKNOWN`. Putting the original back doesn't clear it | – |
| 4 | Points the tool at an empty folder, or a tidied copy of the logs | All `HUMAN` | No logs: alert, nothing is `NO-AI-RECORD`. A copy must hold every sealed log, unchanged | – |
| 5 | Backdates a commit to before the assistant's session | Lines became `HUMAN` | Lines older than the logs are `UNKNOWN`; a commit dated before its parent raises an alert; a same-file AI record dated after the commit is reported | A backdated **root** commit has no parent to compare with. The code host's push records are the check |
| 6 | Rewrites history after a scan | Not noticed | Alert: the last scanned commit is no longer in the history | History rewritten before the first scan |
| 7 | Changes each AI-written line a little (a rename, a formatter) | `HUMAN` | `NO-AI-RECORD`, with the caveat printed in every report | Real, and inherent in matching text. Detecting near-matches is planned as its own class |
| 8 | Uses an assistant that leaves no log here (a chat window, another tool, another computer) | `HUMAN` | `NO-AI-RECORD`, caveat printed | Real. The tool can only read what exists |
| 9 | Has the assistant edit through a script that carries no text (sed, a generator) | `HUMAN` | `NO-AI-RECORD`, caveat printed | Real |

## Making human-made work look AI-made (to attack someone's rights)

| # | What someone does | 0.0.1 | Now | What is left |
|:--|:--|:--|:--|:--|
| 10 | Adds a forged log, dated in the past, claiming the assistant wrote hand-written lines | Lines became `AI-DIRECTED`, grade A | Entries dated before a seal that lacked them are set aside, with an alert | A forged log present at the first seal |
| 11 | Appends backdated entries to a real sealed log | Same | Same rule, per line | – |
| 12 | Forges a log dated after the commit, or in the future | Ignored by accident | A write logged after a commit is not that commit's source; future dates are set aside | Forging a log **and** rewriting history to match: caught only by alert 6 |
| 13 | Forges calls that never ran: no result, a rejected edit, a reused id, no id | Counted as AI | Only a call whose result came back without error counts | A forger who also writes the result line. See 10 |
| 14 | Relies on an edit that merely carried a person's lines along | Credited to AI | An edit is credited only with lines not in the text it replaced | A whole-file rewrite still restates old lines; those are blamed to the earlier commit, so they don't count |
| 15 | Uses a log from another project that contains the same text | Matched (grade B) | Only logs that mention this repository are read | A short common line is never matched by text alone (24 characters minimum) |

Measured on 40,168 real tool calls across 100 logs: none was written to its log more than ten minutes after a
later-dated entry, so rule 10/11 does not raise false alarms on honest logs. Entries out of time order do occur in
honest logs (a compaction summary carries an old date), so that is counted but not treated as a sign of editing.

## Bending the rules the count is made under

| # | What someone does | 0.0.1 | Now | What is left |
|:--|:--|:--|:--|:--|
| 16 | Sets the agent pattern to match everyone, or marks everything "generated" | Silent | Every rule is printed with the lines it decided; non-standard rules are marked; alerts when a pattern matches every author or added rules set aside over a fifth of the repository | A narrower abusive rule is listed but not alerted: the reader must look |
| 17 | Edits `config.json` by hand | Silent | Taken up, validated and journaled as "edited by hand" | – |
| 18 | Scans a quiet branch and presents the report as the product | Possible | The report's first line names the ref and commit | A reader who doesn't check which commit shipped |
| 19 | Runs a modified copy of the tool | Possible | Reports carry the tool's source digest and a result digest; the same commit, logs and rules give the same result digest from the released tool | Someone must actually re-run it. That is what the snapshot is for |

## Tampering with the store

| # | What someone does | 0.0.1 | Now | What is left |
|:--|:--|:--|:--|:--|
| 20 | Edits a finished report | Not noticed | `verify` fails: the report's hash is in the journal. A planted report is flagged too | A report shown without its store can say anything. Check the digest |
| 21 | Backdates a mark's first use or edits a declaration in the store's files | Worked | The files are copies; the journal is read. `verify` flags the edit | First-use dates are declarations. See 27 |
| 22 | Withdraws an inconvenient declaration | Deleted from a JSON file | A declaration can be followed, never removed; both stay, with the declarer's name | – |
| 23 | Changes an entry inside the journal | n/a | `verify` fails, and nothing more can be recorded | – |
| 24 | Rewrites the whole journal and recomputes every hash | n/a | With an anchor: fails, the authority signed the old chain. Without: succeeds, and `verify` says the store could have been written today | Real until the first anchor |
| 25 | Cuts entries off the journal's end | n/a | Caught by anchors and snapshots that recorded a later head | Entries recorded since the last anchor or snapshot, if the head was given to no one |
| 26 | Plants a backdated snapshot, or alters one and fixes its manifest | `verify` passed | Not in the journal: flagged. Manifest hash is in the journal: flagged | – |
| 27 | Sets the clock back and records something | Worked | Refused when earlier than the last entry | Setting the clock back before creating a store. Only an anchor bounds it, and only from above: an anchor proves "existed by", never "existed since" |
| 28 | Claims dates an outside timestamp contradicts | n/a | `verify` compares every entry's date with the anchors either side | – |
| 29 | Uses a timestamp authority that signs something else, or swaps replies | n/a | The reply must be for the journal's hash; the signature is checked when the authority's root certificate is given | An authority that lies about the time. Use a public one, or two |

## Faking proof that a mark was used

| # | What someone does | 0.0.1 | Now | What is left |
|:--|:--|:--|:--|:--|
| 30 | Keeps a "public" specimen from their own computer or private network | Worked | Refused: loopback, private, link-local, metadata and mixed-answer addresses, at every redirect | A public server they control. A specimen shows what one computer was sent at one time; the report says so. An independent archive's copy is stronger |
| 31 | Swaps a kept specimen for a better one | Not noticed | `verify` fails on its hash | – |
| 32 | Declares an early first use with nothing behind it | Shown as fact | Shown as "declared", beside the date the earliest specimen was kept, with the gap named | It is still a person's word. That is all a tool can hold |

## Turning the tool on the person running it

| # | What someone does | 0.0.1 | Now | What is left |
|:--|:--|:--|:--|:--|
| 33 | A ref that git reads as an option (`--output=…` wrote a file) | Worked | Refs are validated and resolved to a commit id first | – |
| 34 | A repository whose git settings run programs (text conversion, file monitor, hooks, external diff) | Would run | Git runs with those switched off | A flaw in git itself |
| 35 | A file name that is a spreadsheet formula or report markup | Worked | Formula cells are neutralised; names are escaped in the report | – |
| 36 | Links in the log folder; a folder named like an option; a manifest or journal that points outside the store | Followed / untested | Links are skipped; names go to `tar` through a list; outside paths are refused and flagged | – |
| 37 | A specimen URL aimed at an internal service | Fetched | See 30; also a 25 MB cap, a 20 s limit, five redirects | An address that answers differently between the check and the fetch (DNS rebinding) |
| 38 | Getting another client's work, or keys, out through the archive | The archive held every project's logs, no warning | Only logs about this repository are archived or read; likely keys are counted and the owner is warned, without printing them | Keys are counted, not removed. The archive stays private; a redacted export for counsel is planned |

## Misuse that no code prevents

- **Calling the report a certificate.** It isn't one, and says so in its opening paragraph. Nobody should describe a
  Oculog report as proof of authorship or of ownership.
- **Scanning other people.** The tool reads session logs on the computer it runs on. Pointing it at an employee's or a
  contractor's logs without their agreement is surveillance of their prompts and their other work.
- **False declarations.** A person can declare AI-made work to be their own. The tool can't know. What it does is keep
  the declaration, the name and the date for good.
- **Showing only the good report.** Every scan is in the journal. Ask for `verify` output and the list of reports, not
  one file.

## What would change this picture

- Session logs signed by the assistant at the time of writing, or a provider endpoint that confirms a request id.
  Either would close 2, 10 and 13.
- Code hosts exposing push times in a verifiable form. That would close 5 and 6.
- Until then: seal on the first day, anchor after every snapshot, and give the head (`oculog head`) to someone
  else to hold.
