'use strict';
/**
 * Finding identity (spec §7): dedup_hash = sha256(type|scope|subject|evidence_anchor).
 * PURE — no Forge imports (FLOW D6).
 */
const crypto = require('crypto');

/**
 * @param {string} type finding type (staleness|contradiction|orphan|duplicate|owner)
 * @param {{scope_type: string, scope_id: string}} scope
 * @param {string} subject subject_ref (pageId | issueKey | pageIdA|pageIdB)
 * @param {string} anchor evidence anchor (e.g. claim key of the conflicting pair; 'lastModified' ts for staleness)
 */
function dedupHash(type, scope, subject, anchor) {
  const material = [type, scope.scope_type, scope.scope_id, subject, anchor].join('|');
  return crypto.createHash('sha256').update(material).digest('hex');
}

/** Display key: GT-000123 (padded to 6). */
function gtKey(id) {
  return `GT-${String(id).padStart(6, '0')}`;
}

module.exports = { dedupHash, gtKey };
