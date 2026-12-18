# Architecture

The platform is a set of packages that depend on one config package.

- `packages/config` — compiled defaults and the policy resolver.
- `packages/core` — retry wrapper, HTTP helper, pipeline runner.
- `packages/plugins` — auth, cache and retry stages registered by name.
- `packages/legacy` — billing client kept on the compatibility alias.
- `packages/jobs` — queue worker and scheduler.
- `packages/api` — order and payment endpoints.
- `packages/cli` — operator commands.

The pipeline resolves stages by name from the plugin registry, so `packages/core`
does not import plugin code directly. That indirection is intentional: it keeps
the compile-time graph small, but it also means a change in a default can reach
code that never names it.
