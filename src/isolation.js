'use strict';

/**
 * Deny-direct channel — clean-room, illustrative reference implementation.
 *
 * Defensive-publication companion code for "Dual-Channel Domain Data-Isolation".
 * Demonstrates the WRITE/GENERAL channel: every SQL string emitted by a per-domain
 * facade is statically analyzed and any FOREIGN-SCHEMA reference is hard-denied.
 *
 *   - strip string literals and positional parameters before analysis
 *   - regex-extract every schema.table reference
 *   - exempt a fixed, closed pseudo-relation allowlist
 *   - deny any schema other than the caller's own declared schema
 *   - single operating-system 'system scope' bypass (no per-call app escape)
 *   - the SAME check runs on EVERY path, including the bulk-insert path (gap closed)
 *
 * This is original, dependency-free, illustrative code — NOT production code.
 * No real database; an injectable `execute(sql, params)` stands in for the driver.
 * Dual-licensed AGPL-3.0-or-later or a commercial license from Gus IT LLC.
 * Copyright 2026 Gus IT LLC (Florida, USA).
 */

/** The single OS-layer bypass token. App facades never hold this. */
const SYSTEM_SCOPE = '__system__';

/** Pseudo-relations that are NOT schemas and must never be flagged as foreign. */
const PSEUDO_SCHEMAS = new Set(['pg_catalog', 'information_schema', 'excluded']);

/** Matches a schema.table reference (case-insensitive). */
const SCHEMA_REF_RE = /\b([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\b/gi;

/**
 * Static analysis of an outbound SQL string: deny any foreign-schema reference.
 * Throws on violation (fail-closed). Returns silently when access is permitted.
 *
 * @param {string} ownSchema - the schema the caller is allowed to touch
 * @param {string} sql       - the SQL about to be executed
 * @param {object} [audit]    - optional { record(event) } sink
 */
function validateSchemaAccess(ownSchema, sql, audit) {
  if (ownSchema === SYSTEM_SCOPE) return; // OS modules: unrestricted (R3)

  // 1. Strip string literals and positional params so data that merely *looks*
  //    like a schema.table reference (emails, URLs, versions) is not flagged. (R1)
  const stripped = String(sql)
    .replace(/'[^']*'/g, "''")
    .replace(/\$\d+/g, '$0');

  // 2. Extract every schema.table reference. (R1)
  const refs = stripped.match(SCHEMA_REF_RE) || [];

  for (const ref of refs) {
    const refSchema = ref.split('.')[0];
    const lower = refSchema.toLowerCase();
    // 3. Allow own schema + the fixed pseudo-relation allowlist; deny the rest. (R1, R2)
    if (refSchema !== ownSchema && !PSEUDO_SCHEMAS.has(lower)) {
      if (audit) {
        audit.record({
          eventType: 'foreign-schema-deny',
          actor: ownSchema,
          sourceSchema: ownSchema,
          targetSchemas: [refSchema],
          reason: `caller "${ownSchema}" cannot reference "${ref}"`,
        });
      }
      throw new Error(
        `[isolation] Schema violation: caller "${ownSchema}" cannot access "${ref}". ` +
        `Use the read channel for cross-domain reads.`
      );
    }
  }
}

/**
 * A minimal per-domain facade that runs the deny-direct check on EVERY path —
 * including the bulk-insert path (the disclosed bulk gap is closed here). (R4)
 *
 * @param {object} opts
 * @param {string} opts.schema           - the domain schema this facade owns
 * @param {function} opts.execute        - async (sql, params) => rows  (driver stand-in)
 * @param {object}  [opts.audit]         - optional audit sink
 */
function createFacade(opts) {
  const ownSchema = opts.schema;
  const execute = opts.execute;
  const audit = opts.audit || null;

  function guardedExecute(sql, params) {
    validateSchemaAccess(ownSchema, sql, audit); // every path is guarded (R4)
    return execute(sql, params);
  }

  return {
    schema: ownSchema,

    /** Raw read/write. */
    query(sql, params = []) { return guardedExecute(sql, params); },

    /** Single-row insert. */
    insert(table, data) {
      const keys = Object.keys(data);
      const cols = keys.join(', ');
      const placeholders = keys.map((_, i) => `$${i + 1}`).join(', ');
      const sql = `INSERT INTO ${ownSchema}.${table} (${cols}) VALUES (${placeholders}) RETURNING *`;
      return guardedExecute(sql, Object.values(data));
    },

    /** Bulk insert — guarded with the IDENTICAL check (closes the bulk gap, R4). */
    insertMany(table, rows) {
      if (!rows.length) return Promise.resolve([]);
      const keys = Object.keys(rows[0]);
      const placeholders = keys.map((_, i) => `$${i + 1}`).join(', ');
      const sql = `INSERT INTO ${ownSchema}.${table} (${keys.join(', ')}) VALUES (${placeholders}) RETURNING *`;
      validateSchemaAccess(ownSchema, sql, audit); // <-- the gap that must not be skipped
      const all = [];
      let chain = Promise.resolve();
      for (const row of rows) {
        chain = chain.then(() => execute(sql, keys.map(k => row[k])))
          .then(r => { if (r && r[0]) all.push(r[0]); });
      }
      return chain.then(() => all);
    },

    /** Update. */
    update(table, where, data) {
      const dk = Object.keys(data);
      const set = dk.map((k, i) => `${k} = $${i + 1}`).join(', ');
      const wk = Object.keys(where);
      const wc = wk.map((k, i) => `${k} = $${dk.length + i + 1}`).join(' AND ');
      const sql = `UPDATE ${ownSchema}.${table} SET ${set} WHERE ${wc} RETURNING *`;
      return guardedExecute(sql, [...Object.values(data), ...Object.values(where)]);
    },
  };
}

module.exports = {
  SYSTEM_SCOPE,
  PSEUDO_SCHEMAS,
  validateSchemaAccess,
  createFacade,
};
