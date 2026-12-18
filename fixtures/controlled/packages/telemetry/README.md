# telemetry

metrics and tracing for the platform. This package owns its own defaults and does not
read the policy retry count. See `docs/architecture.md`.

- `create*` factories return a small stateful object.
- Limits are per process and reset on restart.
- Nothing here performs network retries.
