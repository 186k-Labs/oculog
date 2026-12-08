# Oculog

**A provenance record for work made with AI.**

Oculog reads a git repository and the session logs of the AI assistant that
worked on it, and says, for every line and every asset, what the record shows about who wrote it and how strong that
record is. It also keeps a register of your brand assets: how each mark was made, what you searched, and dated
specimens of its use.

It is evidence for a conversation with counsel about copyright, trademark, trade secrets and disclosure. It states no
legal conclusion and certifies nothing.

Status: 0.1.0, used internally at 186k Labs. Reads Claude Code logs; other assistants are
not supported yet.

## What it will and won't say

- It never says a line is human-made. It says `NO-AI-RECORD`, and only a named person can declare authorship.
- It never rewrites git history. A snapshot is a copy.
- It keeps everything on your computer. Two things leave it, only when you ask: the journal's hash (`anchor`) and a
  request for a public page (`marks specimen --url`).
- Its store is private. Session logs hold your prompts and sometimes keys. Never commit or publish the store.

Read [docs/threat-model.md](docs/threat-model.md) before relying on a report: it lists every way we found to cheat
this record and what is still possible. [docs/taxonomy.md](docs/taxonomy.md) defines the classes and grades.

## Use

**New here? Follow the [tutorial](docs/tutorial.md).** It builds a record for a practice project, then yours.

Needs Node 23.6 or later, git, tar and openssl. No dependencies to install.

```sh
git clone https://github.com/186k-Labs/oculog.git && cd oculog
alias oculog="node '$PWD/src/cli.ts'"
```

Claude Code deletes session logs after 30 days by default. Raise `cleanupPeriodDays` before you rely on a record:
those logs are the evidence.

```sh
oculog init --repo ~/code/my-project          # the store goes to ~/.oculog/my-project
oculog scan                                    # seals the logs, writes reports/<time>/inventory.md
oculog snapshot                                # repository bundle + this repository's logs, hashed
oculog anchor --tsa <timestamp authority> --ca <its root certificate>
oculog verify                                  # is the store as it was written?

oculog declare --path "public/photos/**" --made human --how "Shot on my own camera" --by "Your Name"
oculog marks add --name "Acme" --kind name --made human --how "…" --goods "…" --first-use 2026-01-15 --by "Your Name"
oculog marks clearance --name "Acme" --note "Searched the register in classes 9 and 42 on …: nothing live"
oculog marks specimen --name "Acme" --url https://example.com/
```

Do the first scan and the first anchor as early as you can. The record is strongest from the day it is sealed and
witnessed, and can say little about what came before.

## How it holds together

- `journal.jsonl`: every fact, in order, each entry carrying the hash of the one before.
- A seal on the logs at every scan and snapshot: a sealed log that goes missing or changes makes the affected lines
  `UNKNOWN`; an entry dated before a seal that lacked it is set aside.
- Anchors: RFC 3161 timestamps of the journal's hash, so dates don't rest on one computer's clock.
- Reports carry a result digest. Someone else with the same snapshot and the same release gets the same digest.

## Develop

```sh
node --test test/*.test.ts     # the tests; test/attacks.test.ts is the red team
```

## Licence

Apache-2.0. Copyright 2026 186k Labs.
