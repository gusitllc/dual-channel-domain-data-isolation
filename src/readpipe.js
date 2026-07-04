'use strict';

/**
 * Read channel — clean-room, illustrative reference implementation.
 *
 * Defensive-publication companion code for "Dual-Channel Domain Data-Isolation".
 * The ONLY sanctioned route for cross-domain reads. Two stages:
 *
 *   STAGE 1 (parse): a pipe-operator, read-only query language whose parser
 *     REJECTS mutation keywords at parse time (read-only by construction) and
 *     validates every identifier.
 *   STAGE 2 (build): a compiler that resolves relation names via an indirection
 *     map, parameterizes literals, CLAMPS the row count, and UNCONDITIONALLY
 *     injects the authenticated-tenant predicate (user_id = $1) on the SOURCE
 *     AND on EVERY JOINED relation (the disclosed join-path gap is closed here).
 *
 * Original, dependency-free, illustrative code — NOT production code.
 * Dual-licensed AGPL-3.0-or-later or a commercial license from Gus IT LLC.
 * Copyright 2026 Gus IT LLC (Florida, USA).
 */

const VALID_IDENT = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const MUTATION_KEYWORDS = /\b(insert|update|delete|drop|alter|truncate|create|grant|revoke)\b/i;
const COMPARISON_OPS = ['==', '!=', '>=', '<=', '>', '<'];
const OP_MAP = { '==': '=', '!=': '!=', '>=': '>=', '<=': '<=', '>': '>', '<': '<' };

function validateIdent(id) {
  if (!VALID_IDENT.test(id)) throw new Error(`[readpipe] invalid identifier: ${id}`);
  return id;
}

// ── Stage 1: read-only parser ───────────────────────────────────────────────

function parse(input) {
  if (!input || typeof input !== 'string') throw new Error('[readpipe] empty query');
  // Read-only BY CONSTRUCTION: refuse any mutation keyword at parse time. (R6, R12)
  if (MUTATION_KEYWORDS.test(input)) {
    throw new Error('[readpipe] mutation keywords are not allowed — read channel is read-only');
  }
  const segs = input.split('|').map(s => s.trim()).filter(Boolean);
  if (!segs.length) throw new Error('[readpipe] empty query');

  const source = parseRelation(segs[0]);
  const operators = [];
  const joins = [];
  for (let i = 1; i < segs.length; i++) {
    const seg = segs[i];
    const lower = seg.toLowerCase();
    if (lower.startsWith('where ')) operators.push(parseWhere(seg.slice(6).trim()));
    else if (lower.startsWith('project ')) operators.push(parseProject(seg.slice(8).trim()));
    else if (lower.startsWith('order by ')) operators.push(parseOrderBy(seg.slice(9).trim()));
    else if (lower.startsWith('take ')) operators.push(parseTake(seg.slice(5).trim()));
    else if (lower.startsWith('join ')) joins.push(parseJoin(seg.slice(5).trim()));
    else throw new Error(`[readpipe] unknown operator: "${seg}"`);
  }
  return { source, operators, joins };
}

function parseRelation(seg) {
  const parts = seg.split('.');
  if (parts.length !== 2) throw new Error(`[readpipe] expected domain.resource, got "${seg}"`);
  return { domain: validateIdent(parts[0]), resource: validateIdent(parts[1]) };
}

function parseWhere(expr) {
  for (const op of COMPARISON_OPS) {
    const idx = expr.indexOf(op);
    if (idx === -1) continue;
    const field = validateIdent(expr.slice(0, idx).trim());
    const raw = expr.slice(idx + op.length).trim();
    return { type: 'where', field, op, value: parseValue(raw) };
  }
  throw new Error(`[readpipe] cannot parse condition: "${expr}"`);
}

function parseValue(raw) {
  if ((raw.startsWith("'") && raw.endsWith("'")) || (raw.startsWith('"') && raw.endsWith('"'))) {
    return raw.slice(1, -1);
  }
  const n = Number(raw);
  return (!isNaN(n) && raw !== '') ? n : raw;
}

function parseProject(expr) {
  const fields = expr.split(',').map(f => validateIdent(f.trim()));
  return { type: 'project', fields };
}

function parseOrderBy(expr) {
  const parts = expr.split(/\s+/);
  const field = validateIdent(parts[0]);
  const dir = (parts[1] || 'asc').toLowerCase();
  if (dir !== 'asc' && dir !== 'desc') throw new Error('[readpipe] order dir must be asc|desc');
  return { type: 'order', field, direction: dir };
}

function parseTake(expr) {
  const n = Number.parseInt(expr, 10);
  if (isNaN(n) || n <= 0) throw new Error('[readpipe] take requires positive integer');
  return { type: 'take', count: n };
}

function parseJoin(expr) {
  const onIdx = expr.toLowerCase().indexOf(' on ');
  if (onIdx === -1) throw new Error('[readpipe] join requires on clause');
  const rel = parseRelation(expr.slice(0, onIdx).trim());
  const onPart = expr.slice(onIdx + 4).trim();
  const eqIdx = onPart.indexOf('==');
  if (eqIdx === -1) throw new Error('[readpipe] join on must use ==');
  const left = validateIdent(onPart.slice(0, eqIdx).trim());
  const right = validateIdent(onPart.slice(eqIdx + 2).trim());
  return { domain: rel.domain, resource: rel.resource, on: { left, right } };
}

// ── Stage 2: tenant-predicate SQL builder ───────────────────────────────────

/**
 * Compile an AST to parameterized, tenant-scoped, row-capped SQL.
 *
 * @param {object} ast       - from parse()
 * @param {string} authUserId- authenticated user id; becomes $1, not caller-controllable (R10)
 * @param {object} [opts]     - { maxRows, tableMap, tenantColumn }
 * @returns {{ sql:string, params:any[] }}
 */
function buildSQL(ast, authUserId, opts = {}) {
  const maxRows = opts.maxRows || 1000;        // configured ceiling (R8)
  const tableMap = opts.tableMap || {};         // indirection map (R7)
  const tenant = opts.tenantColumn || 'user_id';
  const params = [authUserId];                  // $1 is ALWAYS the tenant id (R10)

  const srcAlias = 't0';
  const sourceRel = resolveRelation(ast.source, tableMap);

  // Seed WHERE with the mandatory tenant predicate on the SOURCE relation. (R10)
  const whereParts = [`${srcAlias}.${tenant} = $1`];

  // Joins — and CLOSE the gap: inject the tenant predicate on EVERY joined relation. (R11)
  const joinClauses = [];
  ast.joins.forEach((j, i) => {
    const alias = `j${i + 1}`;
    const rel = resolveRelation(j, tableMap);
    joinClauses.push(
      `JOIN ${rel} AS ${alias} ON ${srcAlias}."${j.on.left}" = ${alias}."${j.on.right}"`
    );
    whereParts.push(`${alias}.${tenant} = $1`); // <-- mandatory join-path tenant predicate
  });

  let selectFields = [`${srcAlias}.*`];
  let orderBy = '';
  let limit = maxRows;
  let paramIdx = 2;

  for (const op of ast.operators) {
    if (op.type === 'where') {
      const sqlOp = OP_MAP[op.op];
      params.push(op.value);
      whereParts.push(`${srcAlias}."${op.field}" ${sqlOp} $${paramIdx++}`);
    } else if (op.type === 'project') {
      selectFields = op.fields.map(f => `${srcAlias}."${f}"`);
    } else if (op.type === 'order') {
      orderBy = `ORDER BY ${srcAlias}."${op.field}" ${op.direction.toUpperCase()}`;
    } else if (op.type === 'take') {
      limit = Math.min(op.count, maxRows); // clamp to ceiling (R8)
    }
  }

  const parts = [
    `SELECT ${selectFields.join(', ')}`,
    `FROM ${sourceRel} AS ${srcAlias}`,
    ...joinClauses,
    `WHERE ${whereParts.join(' AND ')}`,
  ];
  if (orderBy) parts.push(orderBy);
  parts.push(`LIMIT ${limit}`);
  return { sql: parts.join(' '), params };
}

/** Resolve a logical domain.resource to a physical relation via indirection. (R7) */
function resolveRelation(rel, tableMap) {
  const key = `${rel.domain}.${rel.resource}`;
  if (tableMap[key]) return tableMap[key];
  return `${rel.domain}."${rel.resource}"`;
}

/** Convenience: parse + build in one call. */
function compile(query, authUserId, opts) {
  return buildSQL(parse(query), authUserId, opts);
}

module.exports = {
  parse, buildSQL, compile,
  validateIdent, MUTATION_KEYWORDS,
};
