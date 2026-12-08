# Contributing

Thank you for helping. This tool is only worth using if its record can't be bent, so the rules below are stricter than most projects'.

## Before you start

- Needs Node 23.6 or later, git, tar and openssl. `npm install` brings in the type checker; nothing else is installed.
- `npm run check` type-checks, `npm test` runs every test. Both must pass.
- Read [docs/threat-model.md](docs/threat-model.md) and [docs/taxonomy.md](docs/taxonomy.md) first.

## The rules

1. **Every change that touches evidence gets an attack test.** If a feature reads, stores, counts or reports anything, write the test that tries to make it lie, in `test/attacks.test.ts`, and add its row to `docs/threat-model.md` with what is still possible. A test that has never failed proves nothing: switch your defence off and confirm the suite catches it.
2. **The tool never says "human".** It reports what the record shows. Only a named person can declare authorship, and that declaration is dated and can't be withdrawn. Don't add a class, a label or a sentence that claims more than the evidence does.
3. **No legal conclusions.** Reports state facts and how strong they are. Never "you own this" or "this is protected".
4. **Nothing leaves the computer except what the README lists** (the journal's hash to a timestamp authority, and a public page a person asks for). No telemetry, ever.
5. **Never rewrite a user's git history**, and never write inside their repository. The store lives elsewhere.
6. **No real personal data in tests, docs or fixtures:** no real names, emails, keys, session logs or paths. Build fake keys at run time (`'x'.repeat(30)`) so secret scanners stay quiet.
7. **No new dependencies without a reason in the pull request.** Today there are none at run time.

## Pull requests

Describe what changed and which attack you tried against it. Small and focused beats large.

By contributing you agree your work is licensed under Apache-2.0, as in section 5 of the [licence](LICENSE). There is no separate agreement to sign.

## Security problems

Don't open a public issue. See [SECURITY.md](SECURITY.md).
