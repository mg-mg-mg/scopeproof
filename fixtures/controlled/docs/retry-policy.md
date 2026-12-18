# Retry policy

Every outbound call in the platform goes through one policy layer. The retry budget is three attempts per operation, with exponential backoff starting at 250 ms. Callers can override the budget for a single call, but the default is what most services use.

## Where the default comes from

The compiled default lives in `packages/config/src/defaults.ts`. Services either
import it, read it through the config resolver, or reach it through a plugin.
The compatibility alias in `packages/config/src/aliases.ts` is kept for the
billing client and the retry plugin only.

## Changing the default

A default of zero disables retries for every caller that does not pass its own
budget. Before changing it, list the call sites that inherit the default: the
queue worker, the order and payment services, the sync command and the retry
stage of the pipeline.
