# platform

A small service monorepo used by the retry policy work.

```sh
bun test
bun run packages/cli/src/index.ts sync --dry-run
```

Packages: config, core, plugins, legacy, jobs, api, cli. See `docs/architecture.md`
for how they fit together and `docs/retry-policy.md` for the retry budget.
