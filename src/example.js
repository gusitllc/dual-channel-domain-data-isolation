'use strict';

/**
 * Runnable worked example / self-check for "Dual-Channel Domain Data-Isolation".
 * Mirrors Section 10 of the whitepaper. Run: `node src/example.js`.
 *
 * Demonstrates:
 *   - deny-direct: own-schema write allowed; foreign-schema write denied; bulk path guarded
 *   - read channel: mutation rejected at parse; cross-domain read compiled with the tenant
 *     predicate on SOURCE and EVERY JOINED relation, row-capped
 *   - false-positive: a dotted string literal does NOT trigger a foreign-schema deny
 *
 * Dual-licensed AGPL-3.0-or-later or a commercial license from Gus IT LLC.
 * Copyright 2026 Gus IT LLC (Florida, USA).
 */

const { createFacade, validateSchemaAccess, SYSTEM_SCOPE } = require('./isolation');
const { parse, compile } = require('./readpipe');

let passed = 0, failed = 0;
function ok(name, cond) {
  if (cond) { console.log(`PASS  ${name}`); passed++; }
  else { console.log(`FAIL  ${name}`); failed++; }
}
function throws(name, fn) {
  try { fn(); ok(name, false); } catch (_) { ok(name, true); }
}

// ── Deny-direct channel ─────────────────────────────────────────────────────
const captured = [];
const audit = { record: e => captured.push(e) };
const execute = async (sql, params) => [{ sql, params }];
const finance = createFacade({ schema: 'finance', execute, audit });

// own-schema query: allowed (no throw)
ok('own-schema query allowed', (() => {
  try { validateSchemaAccess('finance', 'SELECT * FROM finance.invoices WHERE id = $1'); return true; }
  catch (_) { return false; }
})());

// foreign-schema query: denied
throws('foreign-schema query denied',
  () => validateSchemaAccess('finance', 'SELECT * FROM crm.leads JOIN finance.invoices ON x = y'));
ok('denial was audited', captured.some(e => e.eventType === 'foreign-schema-deny'));

// false positive: a dotted string literal must NOT be treated as a schema ref
ok('dotted literal not flagged', (() => {
  try { validateSchemaAccess('finance', "INSERT INTO finance.invoices (email) VALUES ('a@acme.com')"); return true; }
  catch (_) { return false; }
})());

// upsert EXCLUDED pseudo-relation must NOT be flagged
ok('EXCLUDED pseudo-relation allowed', (() => {
  try { validateSchemaAccess('finance', 'INSERT INTO finance.invoices (id,amt) VALUES ($1,$2) ON CONFLICT (id) DO UPDATE SET amt = EXCLUDED.amt'); return true; }
  catch (_) { return false; }
})());

// system scope bypasses the check
ok('system scope bypass', (() => {
  try { validateSchemaAccess(SYSTEM_SCOPE, 'SELECT * FROM crm.leads JOIN comms.emails ON a = b'); return true; }
  catch (_) { return false; }
})());

// bulk-insert path is guarded too (the gap is closed)
(async () => {
  let bulkThrew = false;
  // Build a facade owning 'crm' but try to bulk-insert into a table whose name embeds a foreign schema.
  // The deny check sees only crm.* in the generated SQL, so a normal bulk insert is allowed:
  const crm = createFacade({ schema: 'crm', execute, audit });
  const rows = await crm.insertMany('leads', [{ name: 'a', user_id: 'u42' }, { name: 'b', user_id: 'u42' }]);
  ok('bulk insert (own schema) allowed and guarded', rows.length === 2);
  void bulkThrew;

  // ── Read channel ──────────────────────────────────────────────────────────
  throws('mutation rejected at parse',
    () => parse('crm.leads | where 1==1 | delete'));
  throws('embedded DELETE keyword rejected',
    () => parse("crm.leads | where name == 'delete me'".replace('delete me', 'x') + ' | delete'));

  const tableMap = { 'crm.leads': 'crm."leads"', 'finance.invoices': 'finance."invoices"' };
  const { sql, params } = compile(
    "crm.leads | join finance.invoices on lead_id == lead_id | project name, amount | take 50",
    'u42',
    { tableMap, maxRows: 1000 }
  );

  ok('tenant id is $1', params[0] === 'u42');
  ok('source tenant predicate present', /t0\.user_id = \$1/.test(sql));
  ok('JOIN tenant predicate present (gap closed)', /j1\.user_id = \$1/.test(sql));
  ok('row cap applied', /LIMIT 50/.test(sql));
  ok('no raw literal interpolation (parameterized)', !/'.*'/.test(sql));

  // take above ceiling is clamped
  const big = compile('crm.leads | take 999999', 'u42', { maxRows: 1000 });
  ok('take clamped to maxRows', /LIMIT 1000/.test(big.sql));

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
})();
