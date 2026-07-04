# Figures

*All Mermaid figures referenced by [../DEFENSIVE-PUBLICATION.md](../DEFENSIVE-PUBLICATION.md),
collected with captions. They render natively on GitHub.*

---

## Figure 1 — System architecture (two channels)

The general/write path goes through the data facade, which lexically denies any
foreign-schema reference. The only cross-domain path is the read channel: a read-only
parser feeding a tenant-predicate SQL builder. Both channels emit to one database over a
shared pool, and both record to one audit sink.

```mermaid
flowchart TB
    subgraph App["Application (multi-domain, shared pool)"]
        DOM["Domain code<br/>(owns one schema)"]
        RPT["Cross-domain report /<br/>AI-agent query"]
    end

    subgraph DenyCh["Deny-direct channel"]
        FAC["Data Facade<br/>validateSchemaAccess(own, sql)"]
    end

    subgraph ReadCh["Read channel (sole cross-domain bridge)"]
        PARSE["Read-only Parser<br/>(reject mutation keywords)"]
        BUILD["Tenant-Predicate SQL Builder<br/>(inject user_id = $1, cap rows)"]
        DIR[("relation_directory<br/>(indirection map)")]
    end

    DB[("PostgreSQL<br/>schema-per-domain")]
    AUD[("isolation_audit")]

    DOM -- "own-schema SQL" --> FAC
    DOM -. "foreign-schema SQL" .-> FAC
    FAC -- "own schema only" --> DB
    FAC -- "DENY foreign schema" --> AUD

    RPT -- "pipe query" --> PARSE
    PARSE -- "AST (no mutation)" --> BUILD
    DIR -. "name → relation" .-> BUILD
    BUILD -- "parameterized, tenant-scoped, capped SQL" --> DB
    BUILD -. "compiled read" .-> AUD
```

---

## Figure 2 — Deny-direct decision state machine

The facade's static analysis of an outbound SQL string. Literals and parameters are
stripped first; the system scope bypasses; any foreign schema not on the allowlist denies.

```mermaid
stateDiagram-v2
    [*] --> CheckScope
    CheckScope: caller is system scope
    CheckScope --> ALLOW: yes (OS bypass)
    CheckScope --> Strip: no
    Strip: strip string literals and positional params
    Strip --> Extract
    Extract: regex-extract every schema.table reference
    Extract --> NextRef
    NextRef: take next reference
    NextRef --> Done: none left
    NextRef --> RefCheck: have one
    RefCheck: schema == own OR schema in pseudo-allowlist
    RefCheck --> NextRef: yes
    RefCheck --> DENY: no (foreign schema)
    Done --> ALLOW
    DENY: throw schema-violation, audit
    ALLOW --> [*]
    DENY --> [*]
```

---

## Figure 3 — Read-channel compilation pipeline

A pipe-operator query is parsed (mutation-rejected), then compiled to parameterized SQL
with the tenant predicate injected on the source and every joined relation and the row
count clamped.

```mermaid
flowchart LR
    Q["query string:<br/>crm.leads | where … | join … | take N"] --> M{mutation<br/>keyword?}
    M -- yes --> REJ["REJECT at parse<br/>(read-only by construction)"]
    M -- no --> AST["parse → AST<br/>(validate identifiers)"]
    AST --> P1["params = [ authUserId ]  // $1"]
    P1 --> W["WHERE seed:<br/>t0.user_id = $1"]
    W --> J["for each join jN:<br/>add jN.user_id = $1"]
    J --> NM["resolve names via<br/>indirection map"]
    NM --> LIM["LIMIT = min(requested, MAXROWS)"]
    LIM --> SQL["parameterized,<br/>tenant-scoped,<br/>row-capped SQL"]
```

---

## Figure 4 — Worked-example sequence (cross-domain read)

End-to-end: a facade write across schemas is denied; the same cross-domain need is then
satisfied through the read channel, which emits a tenant-scoped, capped query.

```mermaid
sequenceDiagram
    participant R as Report code (user u42)
    participant F as Data Facade (schema=finance)
    participant P as Read-only Parser
    participant B as SQL Builder
    participant DB as PostgreSQL

    R->>F: query "SELECT … FROM crm.leads JOIN finance.invoices …"
    F-->>R: DENY (foreign schema crm ≠ finance) + audit
    R->>P: "crm.leads | join finance.invoices on lead_id==lead_id | project name,amount | take 50"
    P->>P: no mutation keyword; validate fields
    P-->>B: AST
    B->>B: params=[u42]; WHERE t0.user_id=$1 AND j1.user_id=$1; LIMIT 50
    B->>DB: SELECT t0."name", j1."amount" FROM crm."leads" t0 JOIN finance."invoices" j1 ON t0."lead_id"=j1."lead_id" WHERE t0.user_id=$1 AND j1.user_id=$1 LIMIT 50  [$1=u42]
    DB-->>R: only u42's rows (read-only, capped, audited)
```

---

## Figure 5 — Channel asymmetry (why isolation holds)

The two channels have structurally different capability sets. The general channel cannot
express cross-domain access; the read channel cannot mutate or omit the tenant predicate.

```mermaid
flowchart TB
    subgraph General["Deny-direct channel"]
        G1["CAN: own-schema read/write"]
        G2["CANNOT: foreign-schema reference (lexically denied)"]
    end
    subgraph Read["Read channel"]
        R1["CAN: cross-domain READ"]
        R2["CANNOT: mutate (parse-time reject)"]
        R3["CANNOT: omit user_id = $1"]
        R4["CANNOT: exceed MAXROWS"]
    end
    INV["Isolation invariant:<br/>cross-domain data reachable ONLY as<br/>the authenticated tenant's own rows,<br/>read-only, capped, audited"]
    G2 --> INV
    R1 --> INV
    R2 --> INV
    R3 --> INV
    R4 --> INV
```

---

## Figure 6 — Indirection + audit data model (ER)

The two small persistent structures supporting the code-resident contract.

```mermaid
erDiagram
    RELATION_DIRECTORY {
        string domain PK
        string resource PK
        string physical_relation
        string tenant_column
        bool cross_domain_readable
        timestamptz registered_at
    }
    ISOLATION_AUDIT {
        bigint id PK
        string event_type
        string actor
        string source_schema
        text_array target_schemas
        text reason
        timestamptz at
    }
    RELATION_DIRECTORY ||--o{ ISOLATION_AUDIT : "reads logged against"
```
