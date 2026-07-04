# Reference Implementation

*Clean-room, illustrative code for the method described in
[../DEFENSIVE-PUBLICATION.md](../DEFENSIVE-PUBLICATION.md).*

> **This is illustrative, not production, code.** It is original clean-room work
> written to demonstrate the disclosed mechanism and to **reduce the invention to
> practice** for the defensive publication. It has no real database driver, no
> authentication, and copies no proprietary source. It is dependency-free and runs on
> plain Node.js. Dual-licensed AGPL-3.0-or-later (copyleft) or a commercial license from
> Gus IT LLC; (c) 2026 Gus IT LLC.

## Files

| File | What it is |
|------|-----------|
| `isolation.js` | The **deny-direct channel**: `validateSchemaAccess(ownSchema, sql)` strips literals/params, extracts every `schema.table` reference, exempts a fixed pseudo-relation allowlist, and hard-denies any foreign schema (single OS system-scope bypass). `createFacade()` runs the check on **every** path including the **bulk-insert** path (the disclosed bulk gap is closed). |
| `readpipe.js` | The **read channel**: a read-only pipe-query parser that **rejects mutation keywords at parse time**, plus a SQL builder that resolves names via an indirection map, parameterizes literals, **clamps the row count**, and injects the authenticated-tenant predicate (`user_id = $1`) on the **source AND every joined relation** (the disclosed join-path gap is closed). |
| `example.js` | A runnable worked example / self-check mirroring §10 of the whitepaper. |
| `schema.sql` | The supporting indirection + audit model (PostgreSQL). |

## Requirements

- Node.js 16+ (no npm dependencies).

## Run the self-check

```bash
node src/example.js
```

Expected: a list of `PASS` lines and a final `N passed, 0 failed`. Exit code `0`
indicates every assertion held; non-zero indicates a regression.

## What the self-check demonstrates (mapped to requirements)

| Demonstration | Requirement |
|---------------|-------------|
| Own-schema query allowed; foreign-schema query denied and audited. | R1, R2, R13 |
| Dotted string literal (`a@acme.com`) does **not** trigger a false deny. | R1 |
| `EXCLUDED` upsert pseudo-relation is exempt. | R2 |
| Single OS system-scope bypass. | R3 |
| Bulk-insert path is guarded with the identical check. | R4 |
| Mutation keyword rejected at parse time. | R6, R12 |
| Tenant predicate `user_id = $1` injected on source **and** every joined relation. | R10, R11 |
| Row count clamped to `maxRows`. | R8 |
| No raw literal interpolation (everything parameterized). | R9 |

## Embedding in an app

`isolation.js` exports `createFacade({ schema, execute, audit })` and the raw
`validateSchemaAccess`. `readpipe.js` exports `compile(query, authUserId, opts)`
(`opts = { maxRows, tableMap, tenantColumn }`). Wrap both in any HTTP layer to build the
reference app described in [../docs/OPEN-SOURCE-APP.md](../docs/OPEN-SOURCE-APP.md).

Empirically-tuned constants (the production row cap, corpus thresholds) are **withheld as
trade secret**; the mechanism does not depend on their specific values.
