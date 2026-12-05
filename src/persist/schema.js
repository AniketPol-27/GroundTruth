'use strict';
/**
 * Forge SQL schema (spec §7). MySQL-compatible (TiDB). No transactions/FKs (platform limits).
 * ensureSchema is idempotent (CREATE TABLE IF NOT EXISTS) and safe to run per invocation.
 */

const DDL = [
  `CREATE TABLE IF NOT EXISTS detector_run (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    detector VARCHAR(24) NOT NULL,
    scope_type VARCHAR(16) NOT NULL,
    scope_id VARCHAR(64) NOT NULL,
    env VARCHAR(16) NOT NULL DEFAULT 'development',
    status VARCHAR(16) NOT NULL,
    coverage JSON,
    counts JSON,
    budget_used INT DEFAULT 0,
    started_ts VARCHAR(40),
    finished_ts VARCHAR(40),
    INDEX idx_scope (scope_type, scope_id, started_ts)
  )`,
  `CREATE TABLE IF NOT EXISTS finding (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    gt_key VARCHAR(16) NOT NULL,
    dedup_hash CHAR(64) NOT NULL,
    type VARCHAR(16) NOT NULL,
    severity CHAR(2) NOT NULL,
    score DECIMAL(6,3),
    scope_type VARCHAR(16),
    scope_id VARCHAR(64),
    subject_kind VARCHAR(16),
    subject_ref VARCHAR(255) NOT NULL,
    subject_title VARCHAR(255),
    evidence JSON NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'open',
    first_seen_ts VARCHAR(40),
    last_seen_ts VARCHAR(40),
    resolved_ts VARCHAR(40),
    run_id BIGINT,
    INDEX idx_dedup (dedup_hash),
    INDEX idx_queue (scope_type, scope_id, status, severity)
  )`,
  `CREATE TABLE IF NOT EXISTS health_score (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    scope_type VARCHAR(16),
    scope_id VARCHAR(64),
    total DECIMAL(6,2),
    subscores JSON,
    weights JSON,
    coverage_flag VARCHAR(16),
    run_id BIGINT,
    ts VARCHAR(40),
    INDEX idx_hist (scope_type, scope_id, ts)
  )`,
  `CREATE TABLE IF NOT EXISTS claim (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    source_kind VARCHAR(16),
    source_ref VARCHAR(255),
    claim_key VARCHAR(128),
    polarity VARCHAR(16),
    value_class VARCHAR(64),
    quote TEXT,
    section VARCHAR(128),
    content_hash CHAR(64),
    extracted_ts VARCHAR(40),
    INDEX idx_key (claim_key)
  )`,
  `CREATE TABLE IF NOT EXISTS repair_action (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    finding_gt_key VARCHAR(16),
    kind VARCHAR(24),
    payload JSON,
    status VARCHAR(24),
    created_by VARCHAR(64),
    applied_by VARCHAR(64),
    created_ts VARCHAR(40),
    applied_ts VARCHAR(40)
  )`,
  `CREATE TABLE IF NOT EXISTS feedback (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    finding_gt_key VARCHAR(16),
    label VARCHAR(16),
    actor VARCHAR(64),
    ts VARCHAR(40)
  )`,
  `CREATE TABLE IF NOT EXISTS benchmark_case (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    seed_key VARCHAR(64) NOT NULL,
    expected JSON NOT NULL,
    registered_ts VARCHAR(40)
  )`,
];

module.exports = { DDL };
