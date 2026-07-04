# Dual-Channel Domain Data-Isolation

### A facade-side lexical foreign-schema deny paired with a read-only, mutation-free query compiler that structurally injects an authenticated-tenant predicate

**Technical Defensive Publication — Version 1.0 — 2026-06-26**
**Author:** Gustavo Assuncao, PhD · **Publisher:** Gus IT LLC (Florida, USA)
**License:** AGPL-3.0-or-later + commercial license available from Gus IT LLC
**Document type:** Public prior art. **No patent is sought.**

---

## Abstract

In a multi-domain application monolith, data is partitioned one database schema per
business domain. Strong isolation is normally pushed into the database
(`GRANT`/`REVOKE`, per-schema connection roles, row-level security). When all domains
share one connection pool, an *application-layer* contract is needed that (a) denies
accidental or malicious cross-schema access on the general read/write path, while
(b) still permitting **deliberate, controlled cross-domain reads**. This publication
discloses a **dual-channel** contract: a **deny-direct** channel that statically
analyzes every facade-emitted SQL string and hard-denies foreign-schema references,
and an **allow-through-a-constrained-compiler** channel that re-admits cross-domain
reads only via a read-only, mutation-free pipe-query language whose compiler resolves
relation names through an indirection table, caps rows, parameterizes literals, and
**unconditionally injects the authenticated-tenant predicate** into every emitted
query. The two channels form one coherent isolation policy without relying solely on
database RLS. The disclosure includes architecture and data-flow diagrams, the
indirection/data model, a worked example, a STRIDE-style threat table, framework
mappings, an evaluation methodology, and an enumerated list of inventive aspects.

---

## 1. Executive Summary

### 1.1 Thesis

Schema-per-domain isolation can be enforced **at the application layer** by making
the two access directions structurally different rather than merely policy-different:
the general path *cannot express* a foreign-schema reference (it is lexically
denied), and the only path that *can* cross a domain boundary is a narrow, read-only
compiler that bakes a mandatory tenant filter into the SQL it emits. Isolation then
follows from the **shape of the code paths**, not from a database role configuration
that an operator might mis-set.

### 1.2 Contributions

1. A **per-domain data facade** that, before executing any SQL, strips literals and
   positional parameters, extracts every `schema.table` reference, exempts a fixed
   pseudo-relation allowlist, and **hard-denies any foreign-schema reference**, with a
   single bypass reserved for OS-layer modules.
2. A **read-only cross-domain query channel** whose parser **rejects mutation
   keywords at parse time**, so the channel is structurally incapable of writing.
3. A **tenant-predicate injector** in that channel's SQL builder that makes the
   authenticated user identifier parameter `$1` and emits `… user_id = $1` as a
   **mandatory, non-optional** predicate on every compiled query.
4. **Name indirection**: cross-domain relation names are resolved through a table/map,
   never by interpolating caller-supplied strings into SQL.
5. A **row cap** clamped into every compiled query, bounding blast radius and
   exfiltration.
6. The **composition** of (1)+(2)+(3): *deny direct foreign-schema access; allow
   cross-domain reads only through a mutation-free compiler that injects the tenant
   predicate* — a single isolation contract spanning two cooperating modules.

### 1.3 Headline claim

A method for application-layer schema isolation comprising lexically analyzing
facade-emitted SQL to deny foreign-schema references, and admitting cross-domain
reads only through a mutation-free query compiler that structurally injects an
authenticated-tenant predicate into every emitted query.

### 1.4 Scope — what this is and is NOT

- **It IS** an application-layer isolation contract for a shared-pool, schema-per-domain
  monolith, complementary to (not a replacement for) database RLS.
- **It is NOT** a claim that lexical SQL analysis is novel, that schema whitelisting is
  novel, or that tenant-predicate injection is novel — each is known art (see §4–§5).
  The disclosed subject matter is their **specific asymmetric pairing**.

---

## 2. Introduction & Motivation

### 2.1 The concrete problem

A platform hosts dozens of independently-developed domains over **one** PostgreSQL
connection pool. Per-schema database roles would require one connection (and one role)
per domain — operationally heavy and at odds with transaction-mode connection
pooling. So every domain's queries run as the **same** database principal, which by
default can read every schema. Two requirements collide:

- **R-isolate:** a domain's ordinary code must not be able to read or write another
  domain's schema.
- **R-bridge:** some features legitimately need to read across domains (e.g. a report
  that joins CRM leads with finance invoices for the *same authenticated user*).

A single all-or-nothing database role cannot satisfy both at once.

### 2.2 The "tax" of the status quo

- **Per-schema roles + connection juggling:** many pools, fragile, hard to audit.
- **RLS everywhere:** every table in every schema needs a policy; a single missing
  policy silently leaks; policies are easy to forget on new tables.
- **Trust the developer:** rely on code review to never write `other_schema.table` —
  unenforceable and drift-prone.

### 2.3 Why existing approaches fall short

Database-only schemes assume the database principal is *already* scoped. With a shared
pool and one principal, the scoping must be re-established **above** the database — and
must distinguish "ordinary access" (deny cross-schema) from "the sanctioned bridge"
(allow cross-schema read, but only safely).

### 2.4 Why now

Multi-domain monoliths with AI-agent-issued queries and natural-language-to-query
surfaces make an *application-layer*, *structurally enforced* isolation contract
attractive: the agent or the report generator emits a query string, and the contract
must hold regardless of what string arrives.

---

## 3. Problem Statement

### 3.1 Formal framing

Let `S` be the set of domain schemas. A caller `c` declares an owned schema
`own(c) ∈ S`. Let `q` be an SQL string. Define `refs(q) ⊆ S` as the set of schemas
referenced by `q` after literals/parameters are removed. The **deny-direct** channel
must enforce:

> For every facade-emitted `q` by caller `c`: `refs(q) ⊆ {own(c)} ∪ P`, where `P` is a
> fixed set of pseudo-relations; otherwise reject. (A system bypass exempts OS callers.)

Let `u` be the authenticated principal and `T(r)` the tenant column of relation `r`.
The **read channel** compiler `C` must enforce, for every compiled query `Q = C(query, u)`:

> `Q` contains no mutation; for **every** relation `r` in `Q`, `Q` constrains `T(r) = u`;
> `Q`'s row count ≤ `MAXROWS`; every literal in `Q` is a bound parameter; every relation
> name in `Q` is resolved from an indirection map.

### 3.2 Requirements

- **R1** Deny any foreign-schema reference in facade-emitted SQL (literals/params first
  stripped to avoid false positives).
- **R2** Exempt a fixed, closed allowlist of pseudo-relations.
- **R3** Provide a single, explicit OS-module bypass (no per-call escape hatch for app code).
- **R4** Apply the deny check on **every** facade write/read path, including bulk paths.
- **R5** Re-admit cross-domain reads only through a separate channel.
- **R6** That channel rejects mutation keywords at parse time (read-only by construction).
- **R7** Resolve relation names through indirection, never raw interpolation.
- **R8** Cap result rows on every compiled query.
- **R9** Parameterize every literal.
- **R10** Inject the authenticated-tenant predicate as mandatory `$1` on the source relation.
- **R11** Inject the tenant predicate on **every joined relation**, not only the source.
- **R12** Fail-closed: any parse/validation failure denies, never silently widens scope.
- **R13** Audit denials and compiled cross-domain reads.

### 3.3 The two-channel asymmetry (characterizing property)

The defining property is that the two channels are **deliberately asymmetric**: the
general channel *cannot* express cross-domain access (it is denied lexically), and the
only channel that *can* is *incapable of mutation* and *cannot omit* the tenant
predicate. Isolation is a property of code-path shape, not of runtime configuration.

---

## 4. Related Work & Prior Art

| Area | Representative source | Established idea |
|------|-----------------------|------------------|
| Schema whitelisting | **US 10,674,438** | Restricting database access by whitelisting allowed schemas. |
| Multi-tenant application-schema isolation | **US 10,387,387** | Isolating multi-tenant data via per-tenant application schemas. |
| Tenant filter/block predicates | Microsoft SQL Server / Azure SQL Row-Level Security | A security policy adds a `FILTER`/`BLOCK` predicate transparently appended to queries. |
| Session-context RLS | PostgreSQL Row-Level Security + `current_setting()` | Per-row policy keyed on a session variable set per request. |
| ORM row-level multitenancy | Hibernate `@Filter`/tenant scopes; ActiveRecord `default_scope`; Django managers | The ORM appends a tenant predicate to generated queries. |
| Text/NL-to-SQL tenancy injection | Various NL-to-SQL guardrail libraries | Injecting a tenant constraint into machine-generated SQL. |
| SQL keyword denylisting | Web-application firewalls; query allowlist proxies | Rejecting mutation/DDL keywords in query strings. |
| Pipe/KQL query languages | Microsoft Kusto Query Language (KQL); Splunk SPL | Pipe-operator, read-oriented query syntax over tabular data. |

See [docs/PRIOR-ART.md](docs/PRIOR-ART.md) for the full landscape, URLs, and delta table.

---

## 5. Prior-Art Delta

None of the above, individually or in their documented combinations, provides all of
the following **together**:

1. A **lexical, literal/parameter-stripping foreign-schema deny** applied to *facade-emitted*
   SQL at the application layer (independent of database roles/RLS), with a fixed
   pseudo-relation allowlist and a single OS-module bypass.
2. The **structural pairing** of that deny with a **separate read-only channel** as the
   *only* sanctioned route for cross-domain reads.
3. A read channel that is **mutation-free by parse-time construction** (not merely by
   policy) *and* **always** injects the authenticated-tenant predicate *and* resolves
   names via indirection *and* caps rows — all four at once.
4. Isolation expressed as **code-path asymmetry** rather than database configuration.

Azure RLS injects a predicate but does not lexically deny foreign-schema references on
a separate write channel; schema-whitelisting patents whitelist access but do not pair
the whitelist with a mutation-free tenant-injecting read compiler as the sole bridge;
ORM tenant scopes add predicates within one trust domain but do not enforce the
two-channel deny/allow asymmetry across domains.

---

## 6. System Architecture

### 6.1 Components

- **Domain Data Facade (deny-direct channel).** Per-domain entry point for CRUD and raw
  SQL. Before execution it runs **`validateSchemaAccess(ownSchema, sql)`**: strip
  literals + positional params → extract `schema.table` refs → exempt pseudo-relations
  → deny any foreign schema. OS modules pass a system scope that bypasses the check.
- **Read-Only Query Parser (read channel, stage 1).** Parses a pipe-operator query into
  an AST; **rejects mutation keywords at parse time**; validates every field/identifier
  against a strict pattern.
- **Tenant-Predicate SQL Builder (read channel, stage 2).** Compiles the AST to
  parameterized SQL with `$1 = authenticated user id`, emits the mandatory tenant
  predicate on the source **and every joined** relation, resolves relation names via an
  indirection map, and clamps `LIMIT` to `MAXROWS`.
- **Audit sink.** Records denials and compiled cross-domain reads.

### 6.2 Architecture diagram

See [docs/FIGURES.md](docs/FIGURES.md) Figure 1.

### 6.3 Cross-cutting properties

- **Fail-closed:** any parse, validation, or schema-check failure throws → request denied.
- **Parameterization:** literals are never concatenated; identifiers are pattern-validated.
- **No per-call escape:** application code has no flag to disable the deny; only the
  OS-layer system scope bypasses it.

---

## 7. Detailed Mechanics

### 7.1 Deny-direct: static foreign-schema analysis (R1–R4)

For a caller owning schema `own`:

1. If the caller is the **system scope**, return immediately (OS bypass, R3).
2. **Strip string literals** (`'…'` → `''`) and **positional parameters** (`$1`, `$2` →
   sentinel). This prevents data such as an email or a URL that *contains* a dot from
   being mis-read as a `schema.table` reference.
3. **Extract** every `\b([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\b` reference.
4. For each reference whose schema part `≠ own` and is **not** in the fixed pseudo-relation
   allowlist `{pg_catalog, information_schema, excluded}`, **throw** a schema-violation
   error directing the caller to the read channel.
5. Apply the **same** check on *every* facade method — single-row insert, update, delete,
   upsert, find, raw query, transaction queries, **and the bulk-insert path** (R4).

The `excluded` exemption is required because PostgreSQL `ON CONFLICT … DO UPDATE SET col =
EXCLUDED.col` references the caller's own inbound row, not a foreign schema.

### 7.2 Read channel stage 1: read-only parse (R6, R12)

The cross-domain query string is a pipe-operator language, e.g.:

```
crm.leads | where status == 'qualified' | join finance.invoices on lead_id == lead_id | project name, amount | take 20
```

The parser:

- **Rejects** the input outright if it matches the mutation keyword set
  `{insert, update, delete, drop, alter, truncate, create, grant, revoke}` — the channel
  is **read-only by construction**, not by later policy.
- Splits on `|`, parses the `domain.resource` **source**, and each operator
  (`where`, `project`, `order by`, `take`, `skip`, `join`, `summarize`, `extend`,
  `distinct`, `count`).
- Validates **every** field/identifier against `^[a-zA-Z_][a-zA-Z0-9_]*$`.
- Refuses `extend` expressions containing `; ' " \` — only field references, numbers, and
  arithmetic operators are admitted.

### 7.3 Read channel stage 2: tenant-predicate injection (R7–R11)

The SQL builder:

- Initializes the parameter list with **`$1 = authenticated user id`** before reading the
  AST. The tenant id is therefore not caller-controllable.
- Seeds the `WHERE` clause with **`t0.user_id = $1`** for the source relation — a
  **mandatory** predicate that no operator can remove.
- Resolves the source and each joined `domain.resource` to a physical relation **through an
  indirection map** (`tableMap`), defaulting to `schema."resource"`; caller strings are
  never interpolated raw.
- Compiles each `where` condition into a **parameterized** fragment.
- Clamps the effective `LIMIT` to `min(requested, MAXROWS)` (R8).
- **(Gap-closing requirement R11)** For **every** relation introduced by a `join`, the
  builder must also conjoin that relation's tenant predicate
  (`jN.user_id = $1`) — not only the join key. (The source mechanism injects the predicate
  for the source relation only; the clean-room reference in `src/` closes this gap.)

### 7.4 The dual-channel contract (characterizing feature)

Putting the channels together:

- **Anything routed through the facade** can touch only its own schema (R1).
- **The only way to read another schema** is the read channel, which **cannot mutate**
  (R6) and **cannot emit a query without the tenant predicate** (R10–R11).

Therefore a domain's data is reachable cross-boundary **only** for the *authenticated
tenant's own rows*, **read-only**, **row-capped**, and **audited**.

### 7.5 Audit (R13)

Each denial (foreign-schema violation; mutation-keyword rejection) and each compiled
cross-domain read is appended to an audit log with actor, source schema, target
schema(s), and a reason.

---

## 8. Data / Indirection Model

The contract is largely code-resident; two small persistent structures support it:

- **`relation_directory`** — the indirection map from a logical `domain.resource` to a
  physical relation, plus the tenant column name and a `cross_domain_readable` flag.
- **`isolation_audit`** — append-only record of denials and compiled cross-domain reads.

See [src/schema.sql](src/schema.sql) for the illustrative PostgreSQL DDL.

---

## 9. Reference Implementation & Enablement

### 9.1 What `src/` demonstrates

- `isolation.js` — the deny-direct analyzer (`validateSchemaAccess`) and a minimal
  facade wrapper that runs it on **every** path including bulk insert.
- `readpipe.js` — the read-only parser + the tenant-predicate SQL builder, with the
  join-path tenant predicate injected on **every** relation (closing the disclosed gap).
- `example.js` — a runnable worked example asserting a battery of ALLOW/DENY/throw outcomes.
- `schema.sql` — the indirection + audit model.

### 9.2 How it reduces the invention to practice

The self-check boots two domains, attempts a same-schema write (allowed), a
foreign-schema write through the facade (denied), a mutation through the read channel
(rejected at parse), and a cross-domain join read (allowed, but every emitted query —
source and join — carries `user_id = $1` and a clamped `LIMIT`).

### 9.3 Configuration points exposed

`MAXROWS`, the pseudo-relation allowlist, the mutation-keyword set, the OS system-scope
token, and the tenant column name are all configurable. Empirically-tuned constants are
**[WITHHELD — trade secret]**; the mechanism does not depend on their specific values.

---

## 10. Worked Example / Scenario

A report needs CRM leads joined with finance invoices for the **same** authenticated
user `u42`.

1. The report code calls the **facade** for `finance`. Attempting
   `SELECT * FROM crm.leads JOIN finance.invoices …` through the facade is **denied**
   (foreign schema `crm` ≠ `finance`).
2. The report instead submits the read-channel query
   `crm.leads | join finance.invoices on lead_id == lead_id | project name, amount | take 50`.
3. The parser accepts it (no mutation keyword), validates fields, resolves names via the
   indirection map.
4. The builder compiles:
   `SELECT t0."name", j1."amount" FROM crm."leads" AS t0 JOIN finance."invoices" AS j1
   ON t0."lead_id" = j1."lead_id" WHERE t0.user_id = $1 AND j1.user_id = $1 LIMIT 50`
   with `$1 = 'u42'`.
5. The query returns only `u42`'s rows from **both** relations, read-only, capped at 50,
   and the read is audited.

See [docs/FIGURES.md](docs/FIGURES.md) Figure 4 for the sequence.

---

## 11. Security, Safety & Failure Modes

### 11.1 STRIDE-style threat table

| Threat | Vector | Mitigation in this disclosure |
|--------|--------|-------------------------------|
| **Spoofing** | Caller claims another schema | Caller's owned schema is bound by the facade instance, not the SQL string. |
| **Tampering** | Inject `other_schema.table` into a facade query | Lexical deny after literal/param stripping rejects it. |
| **Tampering** | Inject DDL/DML via the read channel | Mutation keywords rejected at parse time. |
| **Repudiation** | Deny doing a cross-domain read | Compiled reads + denials are audited. |
| **Information disclosure** | Read another tenant's rows cross-domain | Mandatory `user_id = $1` on source **and** every joined relation. |
| **Information disclosure** | Bulk-exfiltrate via large read | `LIMIT` clamped to `MAXROWS`. |
| **Elevation of privilege** | App code self-grants OS bypass | Bypass is the system scope only; app facades never hold it. |

### 11.2 Fail-open vs. fail-closed posture

The contract is **fail-closed**: any parse error, identifier-validation failure, or
schema violation throws and denies. There is no path that, on error, widens scope.

### 11.3 Known failure modes (disclosed)

- **Join-path tenant gap** if the predicate is injected on the source only (R11) — the
  reference code closes it.
- **Bulk-insert deny gap** if a batch path bypasses the analyzer (R4) — the reference
  code closes it.
- **Regex schema-extraction** is a heuristic; literal/param stripping must precede it to
  avoid false positives, and unusual quoting styles should be normalized before analysis.

---

## 12. Standards & Framework Mapping

| Framework | Mapping |
|-----------|---------|
| OWASP ASVS (Access Control) | Server-side enforced, deny-by-default cross-domain access. |
| NIST SP 800-162 (ABAC) | Tenant id as a mandatory attribute predicate on every read. |
| PostgreSQL RLS | Complementary — the application-layer predicate does not require per-table policies. |
| Azure SQL RLS FILTER/BLOCK | Analogous to the injected predicate, but here paired with a write-side lexical deny. |
| KQL/SPL pipe languages | The read channel borrows pipe-operator syntax but constrains it to read-only + tenant-scoped. |

---

## 13. Evaluation Methodology

- **Leak-probe corpus:** a battery of adversarial queries (foreign-schema writes, mutation
  via the read channel, cross-tenant joins, oversize reads) — each must deny/throw or
  return only the tenant's rows.
- **Invariant property tests:** every compiled query *must* contain `user_id = $1` for each
  relation and a `LIMIT ≤ MAXROWS`.
- **False-positive corpus:** data containing dotted strings (emails, URLs, version numbers)
  must not trigger a foreign-schema deny.

Empirical thresholds and corpus sizes are **[WITHHELD — trade secret]**.

---

## 14. Inventive Aspects (Enumerated)

> Written in claim style to delineate the disclosed subject matter for prior-art
> purposes. **No patent is sought.**

1. A method for application-layer schema isolation in a multi-domain system sharing a
   single database connection principal, comprising a **deny-direct channel** that
   statically analyzes facade-emitted SQL and denies foreign-schema references, and an
   **allow-through-a-compiler channel** that admits cross-domain reads only via a
   mutation-free query compiler injecting an authenticated-tenant predicate.

2. The method of aspect 1, wherein the static analysis **strips string literals and
   positional parameters** from the SQL before extracting schema references, preventing
   data that resembles a `schema.table` reference from triggering a denial.

3. The method of aspect 1, wherein the analysis extracts each `schema.table` reference and
   denies any whose schema differs from the caller's declared owned schema.

4. The method of aspect 1, wherein a **fixed, closed allowlist of pseudo-relations**
   (including the proposed-row pseudo-relation of an upsert and system catalogs) is exempt
   from denial.

5. The method of aspect 1, wherein a **single operating-system system scope** bypasses the
   denial, and no other caller has a per-call mechanism to disable it.

6. The method of aspect 1, wherein the deny-direct analysis is applied uniformly to every
   facade access path including single-row insert, update, delete, upsert, raw query,
   transaction-scoped query, **and a bulk/batch insert path**.

7. The method of aspect 1, wherein the cross-domain read channel **rejects mutation
   keywords at parse time**, rendering the channel read-only by construction rather than by
   runtime policy.

8. The method of aspect 7, wherein the read channel is a **pipe-operator query language**
   whose operators include filtering, projection, ordering, limiting, joining, aggregation,
   and computed extension, and wherein every field identifier is validated against a strict
   identifier pattern.

9. The method of aspect 1, wherein the compiler **resolves each logical relation name to a
   physical relation through an indirection map**, never interpolating a caller-supplied
   relation string directly into the emitted SQL.

10. The method of aspect 1, wherein the compiler initializes the query parameter list with
    the **authenticated user identifier as parameter `$1`** prior to processing any operator,
    so the tenant identity is not caller-controllable.

11. The method of aspect 10, wherein the compiler emits a **mandatory tenant predicate**
    constraining the tenant column of the **source relation** to `$1` that no operator can
    remove.

12. The method of aspect 11, wherein the compiler additionally emits the tenant predicate
    constraining the tenant column of **every relation introduced by a join** to `$1`, such
    that a multi-relation read returns only the authenticated tenant's rows from every
    relation.

13. The method of aspect 1, wherein the compiler **clamps the effective row limit** of every
    emitted query to a configured maximum, bounding result size independently of the
    requested limit.

14. The method of aspect 1, wherein every literal in the emitted query is a **bound
    parameter** and every identifier is pattern-validated, with computed-expression operators
    restricted to field references, numeric literals, and arithmetic.

15. The method of aspect 1, wherein any parse failure, identifier-validation failure, or
    schema violation results in **denial (fail-closed)**, with no error path that widens the
    accessible scope.

16. The method of aspect 1, further comprising an **append-only audit record** of each
    foreign-schema denial, each mutation-keyword rejection, and each compiled cross-domain
    read, with actor, source schema, target schema(s), and reason.

17. The method of aspect 1, characterized in that **isolation is a property of code-path
    asymmetry** — the general path is incapable of expressing cross-domain access and the
    only cross-domain path is incapable of mutation and incapable of omitting the tenant
    predicate — rather than a property of database role configuration or per-table
    row-level-security policies.

---

## 15. Limitations & Threats to Validity

- **Ingredients are individually known** (schema whitelisting; tenant predicate injection;
  mutation denylisting). The disclosed subject matter is their asymmetric pairing.
- **Heuristic extraction.** The schema-reference regex must be fed normalized, literal-free
  SQL; exotic quoting or comments must be neutralized first.
- **Two real gaps** (join-path predicate; bulk-insert deny) must be closed for the headline
  guarantee to be literally true; the reference code closes both.
- This is **complementary** to, not a replacement for, database RLS in defense-in-depth.

---

## 16. Future Work & Open-Source Reference App

A "Dual-Channel Isolation Sandbox" demonstrating the deny channel, the read compiler, the
tenant injector, and a leak-probe panel is sketched in
[docs/OPEN-SOURCE-APP.md](docs/OPEN-SOURCE-APP.md). Future work: extend the predicate
injection to set-returning functions and CTEs; formalize the parser grammar; add property-
based fuzzing of the leak-probe corpus.

---

## 17. Conclusion

By making the two access directions structurally asymmetric — deny direct foreign-schema
access, and admit cross-domain reads only through a mutation-free, tenant-injecting,
row-capped compiler — a multi-domain monolith over a shared connection pool obtains a
coherent application-layer isolation contract that does not depend solely on database
row-level security. This disclosure places that combination in the public domain.

---

## Appendix A — Prior-Art Landscape

See [docs/PRIOR-ART.md](docs/PRIOR-ART.md).

## Appendix B — Glossary

- **Deny-direct channel** — the facade path that lexically forbids foreign-schema references.
- **Read channel** — the read-only pipe-query compiler that is the sole cross-domain bridge.
- **Tenant predicate** — `user_id = $1`, the mandatory per-tenant filter injected into every
  compiled query.
- **Indirection map** — logical `domain.resource` → physical relation resolution table.
- **System scope** — the single OS-layer bypass token for the deny-direct check.

## Appendix C — Reference-Implementation Index

| File | Role |
|------|------|
| `src/isolation.js` | Deny-direct analyzer + facade wrapper (all paths, incl. bulk). |
| `src/readpipe.js` | Read-only parser + tenant-predicate SQL builder (join-path closed). |
| `src/example.js` | Runnable worked example / self-check. |
| `src/schema.sql` | Indirection + audit model (PostgreSQL). |

## Appendix D — Defensive-Publication Deposit & Timestamp

Published 2026-06-26 by Gus IT LLC. The dated commit history of this repository, together
with any third-party mirror (e.g. TDCommons / IP.com / a public Git host), establishes the
publication date for prior-art purposes.
