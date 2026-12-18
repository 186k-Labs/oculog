<p align="center">
  <img src="docs/assets/banner.png" alt="Oculog's mark, a violet one-eyed monster, beside the wordmark OCULOG and four sample report lines: AI-DIRECTED grade A, NO-AI-RECORD grade B, UNKNOWN, and a file declared by a person, grade C" width="100%">
</p>

<h1 align="center">Oculog</h1>

<p align="center"><strong>IP evidence for work made with AI.</strong></p>

<p align="center">
  <img src="https://img.shields.io/badge/status-0.1.0-8a5cf0?style=for-the-badge" alt="Status 0.1.0">
  <img src="https://img.shields.io/badge/node-23.6%2B-3db5c8?style=for-the-badge" alt="Node 23.6 or later">
  <img src="https://img.shields.io/badge/dependencies-none-3db5c8?style=for-the-badge" alt="No dependencies">
  <img src="https://img.shields.io/badge/licence-Apache--2.0-blue?style=for-the-badge" alt="Apache-2.0 licence">
</p>

<p align="center">
  <a href="#why">Why</a> ·
  <a href="#use">Use</a> ·
  <a href="docs/tutorial.md">Tutorial</a> ·
  <a href="docs/taxonomy.md">Classes and grades</a> ·
  <a href="docs/threat-model.md">Threat model</a> ·
  <a href="#related-tools">Related tools</a> ·
  <a href="SECURITY.md">Security</a>
</p>

**How it works, in 3 steps:**

1. **Scan.** Point it at a git repository. It reads the history and the AI session logs already on your disk.
2. **Seal and anchor.** It hashes those logs into a chained journal, and a timestamp authority witnesses the date.
3. **Read the inventory.** Every line and asset gets a class (`AI-DIRECTED`, `NO-AI-RECORD`, `UNKNOWN`…) and a grade
   for how strong the record is. Only a named person can declare what they made.

<p align="center">
  <img src="docs/assets/how-it-works.png" alt="How the record is built: 01 Scan, 02 Seal, 03 Anchor, 04 Declare, 05 Report" width="100%">
</p>

---

## Why

<img align="right" width="150" src="docs/assets/oculog-mark.png" alt="Oculog's mark, a violet one-eyed monster">

Someday a lawyer, client, buyer or registry may ask what in your work was made by AI, what a person made, and how you
know. Oculog is for keeping that answer from today.

It reads a git repository and the session logs of the AI assistant that
worked on it, and says, for every line and every asset, what the record shows about who wrote it and how strong that
record is. It also keeps a register of your brand assets: how each mark was made, what you searched, and dated
specimens of its use.

It is evidence for a conversation with counsel about copyright, trademark, trade secrets and disclosure. It states no
legal conclusion and certifies nothing.

Status: 0.1.0, used internally at 186k Labs. Reads Claude Code logs; other assistants are
not supported yet.

## What makes it different

- **It starts from logs you already have.** Session logs still on your disk count, including work done before you
  found Oculog. (Before the first seal it can't tell a real log from an edited one, and the report says so.)
- **Removing evidence doesn't help you.** A sealed log that goes missing or changes turns the affected lines
  `UNKNOWN`, never "no AI record".
- **It never calls anything human-made.** Only a named person can say that, as a dated declaration.
- **One record for code, assets and brands,** with dates an outside authority can witness.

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

## Related tools

These do neighbouring jobs, several of them better than Oculog does. Descriptions are from each project's own page,
read on 8 December 2026; check there for what is true now.

| Project | What it does | Choose it when |
| :-- | :-- | :-- |
| [git-ai](https://github.com/git-ai-project/git-ai) (Apache-2.0) | Line-by-line AI attribution in git notes, across many coding agents | You want to track AI code day to day, with more than one assistant |
| [agentdiff](https://github.com/codeprakhar25/agentdiff) (MIT or Apache-2.0) | Line-by-line attribution across agents, with signed entries | You want signed attribution that travels with the repository |
| [Entire CLI](https://github.com/entireio/cli) (MIT) | Captures agent sessions and links them to commits | You want to know how and why code was written |
| [OpenTimestamps](https://opentimestamps.org/) | Timestamps anchored in the Bitcoin blockchain | You only need to show that a file existed by a date |

Oculog's job is narrower: evidence for an intellectual-property question, weighed conservatively. It does not read
these tools' records yet. If you want it to, open an issue.

## Develop

```sh
node --test test/*.test.ts     # the tests; test/attacks.test.ts is the red team
```

## Licence

Apache-2.0. Copyright 2026 186k Labs.
