# Prior-Art Landscape

*Companion to [../DEFENSIVE-PUBLICATION.md](../DEFENSIVE-PUBLICATION.md). This file
expands §4–§5 and Appendix A of the whitepaper.*

---

## 1. Purpose

This document situates the disclosed **dual-channel data-isolation** method against the
existing art so that a reader (architect, examiner, or auditor) can quickly see **what is
already known**, **what the closest sources lack**, and **what this disclosure adds**. It
is published to make the disclosed *combination* unavailable as novel subject matter to a
later filer.

## 2. Closest real prior art (from the screening review)

These references were retrieved during a 2026-06-26 screening-grade search (Google Patents
+ USPTO Patent Public Search + open web). They are cited because they were actually found,
not invented.

| Reference | What it teaches | Relevance |
|-----------|-----------------|-----------|
| **US 10,387,387** | Isolating multi-tenant data using per-tenant application schemas. | Anticipates the *idea* of application-schema-level tenant isolation. |
| **US 10,674,438** | Restricting database access by **whitelisting allowed schemas**. | Anticipates the *write-side* schema-restriction half of this disclosure. |
| **Microsoft SQL Server / Azure SQL Row-Level Security** (FILTER/BLOCK predicates) — [learn.microsoft.com/sql/relational-databases/security/row-level-security](https://learn.microsoft.com/sql/relational-databases/security/row-level-security) | A security policy transparently appends a tenant **filter/block predicate** to queries. | Anticipates the *read-side* tenant-predicate-injection half. |
| **PostgreSQL Row-Level Security** + `current_setting()` — [postgresql.org/docs/current/ddl-rowsecurity.html](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) | Per-row policies keyed on a per-session context variable. | The database-native approach this method complements rather than replaces. |
| **ORM row-level multitenancy** (Hibernate `@Filter` / tenant strategies; Rails `default_scope`; Django managers) | ORMs append a tenant predicate to generated queries. | Anticipates injecting a tenant scope into machine-generated SQL within one trust domain. |
| **NL/text-to-SQL tenancy guardrails** | Inject a tenant constraint into machine-generated SQL. | Anticipates tenant injection on generated queries. |
| **Microsoft Kusto Query Language (KQL)** — [learn.microsoft.com/azure/data-explorer/kusto/query](https://learn.microsoft.com/azure/data-explorer/kusto/query/) / Splunk SPL | Pipe-operator, read-oriented tabular query syntax. | The read channel borrows pipe syntax; not itself novel. |

## 3. Candidate-novel synthesis (the disclosed combination)

None of the above, individually or in their documented combinations, provides **all** of
the following **together**:

1. A **lexical, literal/parameter-stripping foreign-schema deny** on *facade-emitted* SQL,
   with a fixed pseudo-relation allowlist and a single OS-module bypass.
2. The **structural pairing** of that deny with a **separate read-only channel** as the
   *only* sanctioned route for cross-domain reads.
3. A read channel that is **mutation-free by parse-time construction**, **always** injects
   the authenticated-tenant predicate (on source **and** every joined relation), resolves
   names via **indirection**, and **caps rows** — all four simultaneously.
4. Isolation expressed as **code-path asymmetry** rather than database role configuration.

## 4. Prior-art delta table

| Prior source | What it has | What it LACKS | What THIS adds |
|--------------|-------------|---------------|----------------|
| **US 10,674,438** (schema whitelisting) | Restricts access to allowlisted schemas. | A paired read-only tenant-injecting compiler as the sole cross-domain bridge; literal/param stripping before extraction. | The deny is one of **two** asymmetric channels; literal-stripping avoids false positives. |
| **US 10,387,387** (multi-tenant app schemas) | Per-tenant application-schema isolation. | A lexical write-side deny **plus** a constrained read bridge; shared-pool single-principal setting. | The dual-channel contract over one shared connection principal. |
| **Azure SQL RLS** (FILTER/BLOCK) | Transparently appends a tenant predicate to queries. | A *write-side lexical foreign-schema deny* on a separate channel; mutation-free read-only language; row cap; indirection. | Pairs predicate injection with a deny-direct write channel as one contract. |
| **PostgreSQL RLS** | Per-row policies via session context. | Per-table policy is required everywhere; a single missing policy leaks. | An application-layer contract not requiring a policy on every table. |
| **ORM tenant scopes** | Append tenant predicate to generated SQL. | Cross-**domain** deny/allow asymmetry; mutation-free dedicated channel; OS bypass; audit of denials. | The cross-domain two-channel structure, not just intra-domain scoping. |
| **KQL/SPL pipe languages** | Read-oriented pipe syntax. | Tenant-predicate injection; foreign-schema deny pairing; row cap as a security control. | Constrains pipe syntax to a read-only, tenant-scoped, capped bridge. |

## 5. Patentability posture (why defensive publication)

A screening review rated this subject matter approximately **US 48/100** and **DE/EPO
35/100**, finding that **each half is individually anticipated** (schema whitelisting;
RLS/ORM tenant scopes) so that **only the specific dual-channel pairing is distinctive**,
and noting it is too narrow for a flagship filing. The review additionally flagged that the
current implementation has a **join-path tenant-predicate leak** and a **bulk-insert
schema-check gap** that must be fixed before the structural guarantee is literally true.
Recommended posture: **defensive publication now**; revisit a *narrow* patent only after
those fixes land. This repository implements the defensive recommendation and discloses the
gaps openly (the clean-room reference code closes them).

## 6. Honesty attestation

The searches and comparisons here and in the whitepaper are **directional, not
exhaustive** and **screening-grade** — no formal freedom-to-operate or professional
novelty search was commissioned, and gated databases (IP.com, USPTO-ODP) were not queried.
Reference numbers cited are real and were retrieved during the 2026-06-26 review; where no
close patent existed, non-patent literature is cited by name + URL. Source characterizations
reflect the authors' understanding as of the publication date and may be incomplete. Nothing
here is a legal opinion. The purpose is to place a clear, dated, enabling technical
description in the public domain.
