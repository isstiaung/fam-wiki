# Contributing

Pull requests are welcome: bug fixes, kinship terms for a language or region the wiki gets wrong, translations of the interface, and improvements to anything in [docs/spec.md](docs/spec.md).

## Running it

See [Local development](README.md#local-development). In short: Node 24, pnpm, `pnpm payload migrate`, `pnpm seed`, `pnpm dev`. The seed is a made-up family; the tests use it.

## What a pull request needs

- `pnpm typecheck`, `pnpm lint` and `pnpm test:unit` pass. GitHub runs these three on every pull request.
- `pnpm test:e2e` passes for anything that changes a page, a form or the sample family (see [Tests](README.md#tests)).
- A test for a bug fix that fails without the fix.
- Interface text goes in `src/messages/en/`, not in the components (a lint rule checks this).
- Schema changes come with a migration that only adds things. D1 can't rebuild a table without losing its relationships; see [Schema changes](README.md#schema-changes--read-this).

## Ground rules

- **No real people.** Sample data, tests, screenshots and issue reports use made-up families only. Never attach a backup zip, a database or a real family's spreadsheet.
- Keep a pull request to one change, and say what you tested.
- Don't deploy, or run remote `wrangler` commands, as part of a change.
- For a security problem, don't open an issue: see [SECURITY.md](SECURITY.md).

By contributing, you agree your work is released under the MIT licence, like the rest of the project.
