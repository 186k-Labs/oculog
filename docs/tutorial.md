# Tutorial: your first record of IP evidence

In about twenty minutes you will build a record for a small practice project, read it, try to cheat it, and then set
one up for your own repository.

Oculog is for people whose code and brand assets were made with help from an AI assistant, and who may one day be
asked what was made how: by a lawyer, a client, a buyer, an investor or a registry. It is evidence for that
conversation. It states no legal conclusion.

## Before you start

You need:

- Node 23.6 or later (`node --version`), git, tar and openssl.
- macOS or Linux. Windows has not been tried.
- For your own project: [Claude Code](https://code.claude.com). It is the only assistant whose logs Oculog reads today.

**If you already use Claude Code, do this first.** It deletes session transcripts after 30 days by default
([data usage](https://code.claude.com/docs/en/data-usage)). Those transcripts are your evidence. Add a longer period
to `~/.claude/settings.json`:

```json
{ "cleanupPeriodDays": 3650 }
```

If the file already has settings, add the one line inside the existing braces. A longer period also means your
prompts stay on your disk for longer, in plain text; protect the computer accordingly.

Get Oculog. There is nothing to install:

```sh
git clone https://github.com/186k-Labs/oculog.git
cd oculog
alias oculog="node '$PWD/src/cli.ts'"
```

The alias lasts until you close the terminal. Put it in your shell's startup file to keep it.

## 1. Make the practice project

```sh
node examples/make-demo.mjs ~/oculog-demo
export OCULOG_STORE=~/oculog-demo/store
```

You now have a repository with three files, and a made-up session log. In the log a person asked for a greeting
function, the assistant wrote `src/greet.js`, then tried to write `src/hours.js` and was turned down.

## 2. Create a store

The **store** is where the record lives. It is always outside the repository, because it holds session logs.

```sh
oculog init --repo ~/oculog-demo/repo --logs ~/oculog-demo/logs
```

```text
Store ready at /Users/you/oculog-demo/store
Next: oculog scan (it seals the logs), then oculog anchor, so the dates here don’t rest on this computer alone.
```

`OCULOG_STORE` told Oculog where to put it. Without that, or `--store`, the store goes to
`~/.oculog/<repository name>`.

## 3. Scan

```sh
oculog scan
```

```text
3 files at 6718fdd7; 2 blamed, 5 distinct lines to look for
1 session logs read; 1 sessions touched files

Of 6 lines and files with an author:
  NO-AI-RECORD          2  33.3%
  AI-DIRECTED           3  50.0%
  AI-AUTONOMOUS         0  0.0%
  UNKNOWN               1  16.7%

Report: /Users/you/oculog-demo/store/reports/2026-12-08T17-17-01Z/inventory.md
```

Your commit id and times will differ.

- **AI-DIRECTED, 3**: the three lines of `greet.js` with content. The log shows the assistant writing them, before the
  commit, and the write going through. (The closing brace is counted apart as `TRIVIAL`.)
- **NO-AI-RECORD, 2**: `hours.js`. The assistant's attempt was rejected, so it doesn't count. Note what the class
  does *not* say: it does not say a person wrote these lines, only that no record shows an assistant did.
- **UNKNOWN, 1**: the logo. It isn't text, and nobody has said how it was made.

The scan also **sealed** the log: its size and fingerprint are now in the journal.

## 4. Read the report

Open the `inventory.md` the scan named. Start at the top:

| Section | What it tells you |
| :-- | :-- |
| What a reader should question first | Missing or altered evidence, odd dates, no outside timestamp |
| The evidence that was read | Which logs, how many writes counted, how many did not |
| Lines of text, by what the record shows | The classes, with counts |
| How strong the record is | Grade A (a log shows it), B (inferred), C (a person declared it) |
| The rules this was made under | What was treated as generated or third-party, and which accounts are agents |
| By folder; files that aren't text; brand register | The detail |
| What this record can't see | Read this before relying on anything |

Beside it are `files.csv` (one row per file, for a spreadsheet) and `inventory.json`. The classes and grades are
defined in [taxonomy.md](taxonomy.md).

## 5. Say what you know

Logs can't show who drew a logo or took a photograph. You can, as a **declaration**:

```sh
oculog declare --path brand/logo.png --made human --how "Drawn by me in a vector editor" --by "Demo Person"
```

```text
Declared by Demo Person on 2026-12-08: brand/logo.png was made by human. It is in the journal and can’t be withdrawn, only followed by another.
```

`--made` is `human`, `ai`, `both` or `third-party`. `--path` can be a pattern such as `"public/photos/**"`.

**On a real project, only declare what you know first-hand.** A declaration is your statement, with your name and the
date, and it stays.

Scan again and the logo is still counted `UNKNOWN`: a declaration doesn't turn into evidence. The report lists it
under "No record, declared by a person (C)", so a reader can see which is which.

## 6. Record a brand

Names and logos have their own register, because trademark questions turn on use, not on who typed what.

```sh
oculog marks add --name "Harbour" --kind logo --made human --how "Sketched on paper, then redrawn" \
  --goods "A neighbourhood coffee shop" --files brand/logo.png --by "Demo Person"
```

```text
Added “Harbour”. Still missing: no clearance search recorded; no date of first use; no dated specimen of use.
```

Fill the gaps. Write down what you searched before adopting the name, and keep a **specimen**: a photo of a sign, a
package, or a public page showing the mark in use.

```sh
oculog marks clearance --name "Harbour" --note "Searched the national register for HARBOUR in class 43: two unrelated marks"
echo "a photo of the shop sign" > ~/oculog-demo/sign.txt
oculog marks specimen --name "Harbour" --file ~/oculog-demo/sign.txt --note "The shop sign"
oculog marks list
```

```text
Harbour  [logo, made by human]  clearance 1, specimens 1
    missing: no date of first use
```

For a live web page use `--url https://…` instead of `--file`. A date of first use is something you declare, with
`--first-use YYYY-MM-DD` on `marks add`. A clearance note is not a clearance opinion; ask a trademark lawyer.

## 7. Keep a snapshot

```sh
oculog snapshot
```

```text
Snapshot kept: /Users/you/oculog-demo/store/snapshots/2026-12-08T17-17-02Z
6 files hashed. 1 session logs about this repository archived; 0 about other work left out.
Copy it somewhere else too: one disk is one accident.
```

A snapshot holds a copy of the repository's history and the session logs about it, each fingerprinted. Nothing in
your repository changes. Logs about your other projects are left out.

## 8. Get an outside date

So far every date rests on your computer's clock. A **timestamp authority** fixes that: it signs "this fingerprint
existed at this moment". Only the fingerprint is sent.

```sh
oculog anchor --tsa http://timestamp.digicert.com
```

```text
Anchored: journal entries 1 to 9 existed by 2026-12-08T17:18:59.000Z, by http://timestamp.digicert.com.
The authority’s signature was not checked (give its root certificate with --ca to check it). Only the hash 4275fa2a5f682925… was sent.
```

To check the signature you need the authority's root certificate. Take it from your own system, not from the
authority's reply. On macOS:

```sh
security find-certificate -c "DigiCert Assured ID Root CA" -p \
  /System/Library/Keychains/SystemRootCertificates.keychain > ~/oculog-demo/root.pem
```

On Debian or Ubuntu it is usually `/etc/ssl/certs/DigiCert_Assured_ID_Root_CA.pem`. Then check the anchor you just
made, using the entry number from the "Anchored" line (the last entry it names):

```sh
oculog trust --anchor 9 --ca ~/oculog-demo/root.pem
oculog verify
```

```text
note     Outside timestamps: 1. Entries 1 to 9 existed by 2026-12-08T17:18:59.000Z. The 2 since then rest on this computer’s clock until the next anchor.
note     Signatures checked against a root certificate: 1 of 1 anchors.
```

If you pass `--ca` to `anchor`, both happen in one step. Check the authority's terms of use before you rely on it,
and consider anchoring with two. `oculog head` prints the journal's latest fingerprint; emailing it to someone else
is another, simpler witness.

## 9. Try to cheat it

Suppose you wanted the greeting to look hand-written. Delete the log:

```sh
mv ~/oculog-demo/logs/demo-project/session.jsonl ~/oculog-demo/session.bak
oculog scan
```

```text
Of 6 lines and files with an author:
  NO-AI-RECORD          0  0.0%
  AI-DIRECTED           0  0.0%
  AI-AUTONOMOUS         0  0.0%
  UNKNOWN               6  100.0%
ALERT    Evidence is missing or altered from 2026-12-08 on. Lines written since then with no AI record are counted UNKNOWN: their record can’t be relied on.
ALERT    The session log demo-project/session.jsonl was sealed and is now missing.
ALERT    No session logs at /Users/you/oculog-demo/logs. Nothing here can show that an assistant wrote anything.
```

Removing evidence doesn't make work look human-made. It makes it unknown, and says so. Put the log back and the
next scan is as before:

```sh
mv ~/oculog-demo/session.bak ~/oculog-demo/logs/demo-project/session.jsonl
```

Now improve a report by hand:

```sh
echo "Written entirely by people." >> "$(ls -d ~/oculog-demo/store/reports/* | head -1)/inventory.md"
oculog verify
```

```text
PROBLEM  report reports/2026-12-08T17-17-01Z: inventory.md was changed after it was written
…
1 problem. This store is not as it was written.
```

This does not make the record unforgeable. [threat-model.md](threat-model.md) lists every way we found to cheat it,
what stops each one, and what is still possible.

When you are done: `unset OCULOG_STORE` and delete `~/oculog-demo`.

## 10. Your own project

**First day.** Do these together: the record can say little about what came before the first seal.

```sh
unset OCULOG_STORE
cd ~/code/my-project
oculog init --repo .
oculog scan
oculog snapshot
oculog anchor --tsa http://timestamp.digicert.com --ca digicert-root.pem
```

Run these from inside the repository, or give `--repo <path>`, and Oculog finds the store for it. `digicert-root.pem`
is the certificate from step 8, saved somewhere you will keep it.

**Check the settings.** Agent accounts, generated files and third-party folders change the numbers, so set them to
match your project. Each option replaces its whole list. `config.json` in the store shows what is set now.

```sh
oculog config --bots "\[bot\],dependabot,github-actions,my-agent"
oculog config --third-party "**/vendor/**,vendor/**,**/third_party/**,**/node_modules/**,**/LICENSE*,LICENSE*,**/fonts/**,assets/stock/**"
```

Every change is written to the journal and printed in later reports.

**Then, regularly** (each week, and before and after anything that matters, such as a release, a contract or a
departure):

```sh
oculog scan && oculog snapshot && oculog anchor --tsa http://timestamp.digicert.com --ca digicert-root.pem
oculog verify
```

**Keep the store private.** It holds your prompts, and often keys and tokens that passed through a session.
Never commit it, never attach it to an issue, and change any key it contains before anyone else gets a copy. Back
it up to somewhere only you control.

**Giving it to a lawyer.** Send the latest report folder and the output of `oculog verify`. Ask before sending a
snapshot: it contains the session logs.

## When something looks wrong

**"No session logs", or everything is `NO-AI-RECORD`.** Oculog reads `~/.claude/projects` unless told otherwise
(`oculog config --logs <folder>`). It reads only logs that mention the repository's path or its remote name. If you
moved or renamed the repository, add the old path: `oculog config --scope "/old/path/to/project"`.

**"was sealed and is now missing".** Usually the 30-day clean-up above. If you took a snapshot, restore only the
missing file from it. Extracting the whole archive would overwrite newer logs with older ones.

```sh
tar -tzf <store>/snapshots/<time>/session-logs.tar.gz        # find the file's name in the archive
tar -xzf <store>/snapshots/<time>/session-logs.tar.gz -C ~/.claude/projects ./<folder>/<file>.jsonl
```

**Lots of `UNKNOWN`.** The work is older than your logs, or it is images and other files nobody has declared.

**"There is already a store".** `init` runs once. Change settings with `oculog config`.

**A problem from `verify`.** Something in the store changed after it was written. Don't try to repair it by hand:
copy the whole store aside first, and keep both.
