# What the classes and grades mean

Oculog describes a record. It does not decide a legal question. Whether a part of a work is protected, and who
owns it, depends on the law where you are and on facts a tool can't see. Take the inventory to counsel.

## Classes

Every line of text, and every file that isn't text, gets one.

| Class | What the record shows |
|:--|:--|
| `AI-DIRECTED` | A session log shows an assistant writing this text before the commit that holds it, in a session a person was directing, and the write went through. |
| `AI-AUTONOMOUS` | The commit was made by an agent's own account (the patterns under "agent account" in the report). |
| `NO-AI-RECORD` | The logs cover the time this was committed and hold no record of an assistant writing it. **This is not "written by a person".** It includes work typed by hand, work an assistant wrote and a person then changed, and work from tools that left no log. |
| `UNKNOWN` | There is no basis to say: the commit is older than the logs, the logs for that period are missing or altered, or it is a file nobody has declared. |
| `GENERATED` | Lockfiles and build output: nobody authored them. Set by rule. |
| `THIRD-PARTY` | Other people's work kept in the repository under its own licence. Set by rule. |
| `TRIVIAL` | Blank lines and lone brackets. Counted apart; they carry no authorship. |

Two classes from the design are not detected yet: a person revising an assistant's line (it shows as
`NO-AI-RECORD`), and a person's line revised by an assistant (it shows as `AI-DIRECTED`).

## Grades

| Grade | Meaning |
|:--|:--|
| A, direct | The log names the file and carries the text, the call's result came back clean, and it predates the commit. |
| B, inferred | The text matches but the log names no file (it went through a shell command); or the class comes from the committing account; or, for `NO-AI-RECORD`, from the absence of a record. |
| C, declared | A named person said so, on a date, in the journal. It can be followed by a later declaration and never removed. |

## Brand register

Trademark rights generally come from using a mark in trade, not from having authored it, so a name or logo made with AI
can still be a mark. Copyright in a logo is a separate question, and one made by AI alone may have none. The register
keeps what a filing or a dispute tends to ask for: how the mark was made, what was searched before adopting it, what it
is used for, when use began (a declaration), and dated specimens of it in use (files kept by hash).
