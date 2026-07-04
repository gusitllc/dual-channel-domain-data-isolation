# Planned Open-Source Reference App

*The eventual goal: one runnable open-source application per article. This document
sketches the app that demonstrates the dual-channel data-isolation method end to end.*

---

## 1. What it does

**Dual-Channel Isolation Sandbox** — a small, self-contained web application that lets
anyone:

1. **Register relations** in an indirection directory (logical `domain.resource` →
   physical relation, tenant column, `cross_domain_readable` flag).
2. **Send a facade write/read** as a chosen domain and watch the **deny-direct channel**
   accept own-schema SQL and **reject** any foreign-schema reference (with the
   literal/parameter-stripping shown step by step).
3. **Send a cross-domain pipe query** through the **read channel** and watch it (a) reject
   mutation keywords at parse time, (b) compile to parameterized SQL with `user_id = $1`
   injected on the source **and** every joined relation, and (c) clamp the row limit.
4. **Run the leak-probe panel** — a built-in battery of adversarial inputs (foreign-schema
   write, mutation via the read channel, cross-tenant join, oversize read, dotted-string
   false-positive) — and see each one denied/contained or returning only the tenant's rows.
5. **Browse the audit log** of denials and compiled cross-domain reads.

Its single most important demonstration: prove that **cross-domain data is reachable only
as the authenticated tenant's own rows, read-only, capped, and audited** — and that the
general path **cannot** express a cross-domain reference at all.

## 2. Minimal architecture

```mermaid
flowchart LR
    UI["Static UI<br/>(vanilla JS + fetch)"] -- HTTP/JSON --> API["HTTP API<br/>(Node http server)"]
    API --> FAC["Deny-direct facade<br/>(src/isolation.js)"]
    API --> RP["Read channel<br/>(src/readpipe.js)"]
    FAC --> STORE[("Store<br/>in-memory or Postgres<br/>(src/schema.sql)")]
    RP --> STORE
    API --> PROBE["/leak-probe<br/>adversarial battery"]
    API --> AUDIT["/audit<br/>denials + compiled reads"]
```

- **Facade** — the clean-room `src/isolation.js` from this repository, unchanged.
- **Read channel** — the clean-room `src/readpipe.js` (parser + tenant-predicate builder).
- **API** — a thin Node HTTP layer (no framework) exposing `POST /facade`,
  `POST /readpipe`, `POST /relations`, `GET /leak-probe`, `GET /audit`.
- **Store** — in-memory by default; optional Postgres adapter backed by `src/schema.sql`.
- **UI** — a single static page (vanilla JS + `fetch`, no CDN, no framework) with a
  request form, a compiled-SQL viewer, and a leak-probe panel.

## 3. How it maps to the invention

| App element | Whitepaper section | Requirement |
|-------------|--------------------|-------------|
| Facade write/read form | §7.1 deny-direct | R1, R2, R3, R4 |
| Literal/param-strip viewer | §7.1 | R1 |
| Pipe-query input | §7.2 read-only parse | R5, R6 |
| Mutation-keyword rejection | §7.2 | R6, R12 |
| Compiled-SQL viewer (`user_id=$1`) | §7.3 injection | R10, R11 |
| Join-predicate highlight | §7.3 | R11 |
| Indirection directory editor | §8 | R7 |
| Row-cap indicator | §7.3 | R8 |
| Leak-probe panel | §13 evaluation | R1–R13 |
| Audit viewer | §7.5, §11 | R13 |

## 4. Deployment sketch (generic Kubernetes / AKS)

The app ships as a single container. The manifests below are **generic templates** — no
cluster-specific identifiers. Replace `REGISTRY`, image tag, and host as needed.

```dockerfile
# Dockerfile
FROM node:20-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev || true
COPY . .
EXPOSE 8080
CMD ["node", "server.js"]
```

```yaml
# k8s/deployment.yaml (generic — fill in your own registry and host)
apiVersion: apps/v1
kind: Deployment
metadata:
  name: isolation-sandbox
  labels: { app: isolation-sandbox }
spec:
  replicas: 2
  selector: { matchLabels: { app: isolation-sandbox } }
  template:
    metadata: { labels: { app: isolation-sandbox } }
    spec:
      containers:
        - name: isolation-sandbox
          image: REGISTRY/isolation-sandbox:1.0
          ports: [ { containerPort: 8080 } ]
          env:
            - name: STORE_MODE
              value: "memory"        # or "postgres"
            - name: MAX_ROWS
              value: "1000"
          readinessProbe:
            httpGet: { path: /audit, port: 8080 }
            initialDelaySeconds: 3
          resources:
            requests: { cpu: "50m", memory: "64Mi" }
            limits:   { cpu: "250m", memory: "128Mi" }
---
apiVersion: v1
kind: Service
metadata: { name: isolation-sandbox }
spec:
  selector: { app: isolation-sandbox }
  ports: [ { port: 80, targetPort: 8080 } ]
```

```bash
# Build, push, deploy (generic; substitute your registry/host)
docker build -t REGISTRY/isolation-sandbox:1.0 .
docker push REGISTRY/isolation-sandbox:1.0
kubectl apply -f k8s/deployment.yaml
kubectl rollout status deployment/isolation-sandbox
```

A Helm chart (`helm/isolation-sandbox`) would template the registry, image tag, host,
replica count, `MAX_ROWS`, and `STORE_MODE`. No secrets are required for the default
in-memory mode; the Postgres mode reads its connection string from a Kubernetes Secret you
provide (never committed).

## 5. Roadmap

| Phase | Deliverable |
|-------|-------------|
| P0 | Wrap `src/isolation.js` + `src/readpipe.js` in the Node HTTP API; in-memory store. |
| P1 | Static UI with request form, compiled-SQL viewer, and leak-probe panel. |
| P2 | Postgres adapter backed by `src/schema.sql`; `STORE_MODE=postgres`. |
| P3 | Audit viewer + false-positive corpus toggle. |
| P4 | Containerize; publish generic K8s/Helm manifests. |
| P5 | Property tests asserting `user_id=$1` on every relation and `LIMIT ≤ MAX_ROWS`. |

The app is intentionally dependency-light and framework-free so it remains a clear,
auditable demonstration of the disclosed method rather than a production product.
