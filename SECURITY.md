# Security

## What counts

This tool's job is to produce a record that is hard to bend. So the following are security problems, not just bugs:

- A way to make a report say something the evidence doesn't (for example, AI-written work reported as unrecorded, or the reverse).
- A way to change, remove or backdate anything in a store without `verify` noticing.
- A way to make the tool run code, read or write outside its store, or send data anywhere other than what the README lists, by feeding it a repository, a log, a ref or a URL.
- A way to leak a session log, or a key inside one.

The known limits are listed in [docs/threat-model.md](docs/threat-model.md) under "What is left". Something listed there is known, but a better defence is welcome.

## Reporting

Please use GitHub's private reporting: the **Security** tab of this repository, then **Report a vulnerability**. Don't open a public issue or pull request for it.

Include the steps, the version (`oculog --version`) and, if you can, a test in the style of `test/attacks.test.ts`.

This is a small project. We'll acknowledge a report within a week and tell you what we decide.

## Supported versions

Only the latest release.
