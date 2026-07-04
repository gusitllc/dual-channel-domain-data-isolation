# Dual-Channel Domain Data-Isolation

*An application-layer schema-isolation contract for a multi-domain monolith: the
**write/general channel** lexically denies any foreign-schema reference in
facade-emitted SQL, while the **read channel** re-admits controlled cross-domain
reads only through a mutation-free query compiler that resolves names via an
indirection table, caps result rows, and structurally injects the
authenticated-tenant predicate into every emitted query.*

---

> ## 📌 Defensive Publication / Prior Art Notice
>
> **This repository is a defensive publication.** It is published to establish
> dated, citable **prior art** so that the techniques described herein remain
> **free to practice by anyone** and **cannot be monopolized by a later patent**.
>
> - **Publication date:** 2026-06-26
> - **Publisher:** Gus IT LLC (Florida, USA)
> - **Author:** Gustavo Assuncao, PhD
> - **Version:** 1.0
> - **Document type:** Technical Defensive Publication (public prior art)
> - **Classification:** Public
> - **License:** AGPL-3.0-or-later (copyleft) + a commercial license available from Gus IT LLC

![status](https://img.shields.io/badge/status-published-success)
![type](https://img.shields.io/badge/type-defensive--publication-blue)
![license](https://img.shields.io/badge/license-AGPL--3.0-blue)
![prior-art](https://img.shields.io/badge/prior--art-established%202026--06--26-orange)

---

## Abstract

A multi-domain application monolith partitions its data into one database schema
per business domain (`crm.leads`, `comms.emails`, `finance.invoices`). Classical
isolation enforces those boundaries inside the database — `GRANT`/`REVOKE`,
per-schema connection roles, or row-level security (RLS) policies. When a platform
must run **many domains over one shared connection pool** (so per-schema roles are
impractical) yet still permit **deliberate, audited cross-domain reads**, a purely
in-database scheme is awkward: a single role either sees everything or the
application must juggle many connections.

This publication describes a **dual-channel application-layer isolation contract**
that does not rely solely on database RLS. The two channels are deliberately
asymmetric:

1. **Deny-direct channel (the data facade).** Every outbound SQL string emitted
   by the per-domain data facade is **statically analyzed before execution**: string
   literals and positional parameters are stripped (to avoid false positives on
   data that merely looks like a `schema.table` reference), every `schema.table`
   reference is regex-extracted, a small fixed allowlist of PostgreSQL
   pseudo-relations (`pg_catalog`, `information_schema`, `excluded`) is exempted, and
   **any reference to a schema other than the caller's own declared schema is
   hard-denied** — with a single explicit bypass token reserved for operating-system
   modules. The facade therefore *cannot* be used to reach across a domain boundary.

2. **Allow-through-a-constrained-compiler channel (the read pipe).** Cross-domain
   reads are re-admitted **only** through a separate, read-only query language. A
   pipe-operator query (`crm.leads | where status == 'qualified' | join … | take 20`)
   is parsed by a grammar that **rejects every mutation keyword at parse time**,
   resolves each `domain.resource` name through an **indirection table** (not raw
   string interpolation), **caps the row count**, parameterizes all literals, and —
   the defining property — **unconditionally compiles the authenticated user
   identifier into a mandatory tenant predicate** on the emitted SQL.

The result is a single, coherent isolation contract — *deny direct foreign-schema
access; allow cross-domain reads only through a mutation-free compiler that injects
the tenant predicate* — spanning two cooperating modules, achieved at the
application layer without depending exclusively on per-row database security.

## Why this is published

This is a **defensive disclosure**, not a patent application. An independent
screening review rated the subject matter **US ~48/100, DE/EPO ~35/100**, finding
that **each half is individually anticipated** — schema whitelisting
(e.g. US 10,674,438), multi-tenant application-schema isolation (e.g. US 10,387,387),
and tenant filter/block predicates (Azure RLS) are all established art — so that the
**specific dual-channel pairing** is the only candidate-novel delta and is too narrow
to anchor a flagship filing. The recommended posture was therefore **defensive
publication now**, revisiting a *narrow* patent only after the implementation makes
the headline structural guarantee literally true (see *Known limitations* below).
Publishing a complete, enabling, timestamped description as prior art makes the
combination unavailable as novel subject matter to a later filer — independent of
the code license.

The accompanying source code is offered **open by default under the AGPL-3.0
copyleft** (anyone who modifies it and offers it as a network service must release
their corresponding source), **with a commercial license available from Gus IT LLC**
for proprietary or closed-source use. AGPL-3.0 (via GPLv3 section 11) also carries
an express patent license.

## Known limitations (disclosed in full)

This disclosure is honest about two implementation gaps that the screening review
flagged. They do **not** detract from the prior-art effect (the *mechanism* is fully
disclosed), but a reader building on this must address them for the structural
guarantee to be sound:

- **Join-path tenant-predicate gap.** In the reference and source mechanism the
  injected tenant predicate is applied to the **source relation only**; a joined
  foreign relation is filtered by the join condition but not by its own tenant
  predicate. A complete implementation must inject the tenant predicate for **every**
  relation introduced by a `join`, not just the source.
- **Bulk-insert deny-channel gap.** The single-row write path runs the foreign-schema
  check; a naive **bulk/batch insert** path can construct and execute SQL without
  routing it through the same static check. A complete implementation must subject the
  bulk path to the identical lexical deny.

Both are addressed in the clean-room reference code in [src/](src/), which closes the
join-path and bulk-insert gaps so the disclosed contract holds.

## Table of Contents

| Document | What it contains |
|----------|------------------|
| **[DEFENSIVE-PUBLICATION.md](DEFENSIVE-PUBLICATION.md)** | The full technical whitepaper: motivation, architecture, the two channels in detail, the data/indirection model, a worked example, threat model, framework mapping, evaluation methodology, and the enumerated inventive aspects. |
| [docs/PRIOR-ART.md](docs/PRIOR-ART.md) | Prior-art landscape, delta table, and honesty attestation. |
| [docs/FIGURES.md](docs/FIGURES.md) | All Mermaid figures with captions (Figure 1..N). |
| [docs/OPEN-SOURCE-APP.md](docs/OPEN-SOURCE-APP.md) | The planned open-source reference app and its deployment sketch. |
| [src/](src/) | Clean-room, illustrative reference implementation (Node.js). |
| [src/README.md](src/README.md) | How to run the reference implementation and self-check. |

## Planned open-source app

This repository is intended to grow into **one open-source reference application
per article**. The planned app — a self-contained "Dual-Channel Isolation Sandbox"
with a facade that denies foreign-schema writes, a read-only pipe-query compiler, a
tenant-predicate injector, and a leak-probe test panel — is described in
[docs/OPEN-SOURCE-APP.md](docs/OPEN-SOURCE-APP.md).

## License & Citation

Dual-licensed: **open by default under the GNU Affero General Public License v3.0
(AGPL-3.0-or-later)** — a copyleft license that requires anyone who modifies this
software and offers it as a network service to release their corresponding source —
**with a commercial license available from Gus IT LLC** for proprietary or
closed-source use. See `LICENSE`, `COMMERCIAL-LICENSE.md`, and `NOTICE`. AGPL-3.0
(via GPLv3 section 11) also includes an **express patent license**, consistent with a
defensive open-source release.

Suggested citation:

> Assuncao, Gustavo. *Dual-Channel Domain Data-Isolation (Facade Foreign-Schema Deny
> + Read-Only Tenant-Predicate Compiler).* Technical Defensive Publication,
> Version 1.0. Gus IT LLC, 2026-06-26.

---

*Gus IT LLC, Florida, USA — Technical Defensive Publication — 2026-06-26.*
