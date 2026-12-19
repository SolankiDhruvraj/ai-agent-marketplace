CREATE DATABASE IF NOT EXISTS forgeflow;

-- 1. PR Review Findings: one row per detected issue/CWE
CREATE TABLE IF NOT EXISTS forgeflow.pr_review_findings
(
    org_id          LowCardinality(String),
    repo            LowCardinality(String),
    owner           LowCardinality(String),
    pr_number       UInt32,
    review_id       String,
    issue_id        String,
    severity        LowCardinality(String),
    category        LowCardinality(String),
    issue_type      LowCardinality(String),
    cwe             LowCardinality(String),
    file_path       String,
    line_number     UInt32,
    ai_enriched     UInt8,
    review_status   LowCardinality(String),
    risk_score      UInt32,
    message         String,
    ts              DateTime64(3, 'UTC') DEFAULT now64(3)
)
ENGINE = MergeTree
PARTITION BY toYYYYMM(ts)
ORDER BY (org_id, repo, ts, severity, category)
TTL toDateTime(ts) + INTERVAL 180 DAY
SETTINGS index_granularity = 8192;

-- 2. LLM Usage Events: append-only token & INR spend ledger
CREATE TABLE IF NOT EXISTS forgeflow.llm_usage_events
(
    org_id          LowCardinality(String),
    agent_slug      LowCardinality(String),
    run_id          String,
    repo            LowCardinality(String),
    provider        LowCardinality(String),
    model           LowCardinality(String),
    input_tokens    UInt32,
    output_tokens   UInt32,
    total_tokens    UInt32,
    cost_inr        Float64,
    latency_ms      UInt32,
    success         UInt8,
    source          LowCardinality(String),
    ts              DateTime64(3, 'UTC') DEFAULT now64(3)
)
ENGINE = MergeTree
PARTITION BY toYYYYMM(ts)
ORDER BY (org_id, ts, agent_slug)
TTL toDateTime(ts) + INTERVAL 365 DAY
SETTINGS index_granularity = 8192;

-- Materialized View: Daily org LLM spend & token rollups
CREATE TABLE IF NOT EXISTS forgeflow.org_daily_llm_spend
(
    org_id          LowCardinality(String),
    day             Date,
    agent_slug      LowCardinality(String),
    model           LowCardinality(String),
    calls           UInt64,
    input_tokens    UInt64,
    output_tokens   UInt64,
    total_cost_inr  Float64
)
ENGINE = SummingMergeTree
PARTITION BY toYYYYMM(day)
ORDER BY (org_id, day, agent_slug, model);

CREATE MATERIALIZED VIEW IF NOT EXISTS forgeflow.org_daily_llm_spend_mv
TO forgeflow.org_daily_llm_spend
AS
SELECT
    org_id,
    toDate(ts) AS day,
    agent_slug,
    model,
    count() AS calls,
    sum(input_tokens) AS input_tokens,
    sum(output_tokens) AS output_tokens,
    sum(cost_inr) AS total_cost_inr
FROM forgeflow.llm_usage_events
GROUP BY org_id, day, agent_slug, model;

-- Materialized View: Daily repo PR finding trends by severity & category
CREATE TABLE IF NOT EXISTS forgeflow.repo_daily_pr_findings
(
    org_id          LowCardinality(String),
    repo            LowCardinality(String),
    day             Date,
    severity        LowCardinality(String),
    category        LowCardinality(String),
    findings_count  UInt64
)
ENGINE = SummingMergeTree
PARTITION BY toYYYYMM(day)
ORDER BY (org_id, repo, day, severity, category);

CREATE MATERIALIZED VIEW IF NOT EXISTS forgeflow.repo_daily_pr_findings_mv
TO forgeflow.repo_daily_pr_findings
AS
SELECT
    org_id,
    repo,
    toDate(ts) AS day,
    severity,
    category,
    count() AS findings_count
FROM forgeflow.pr_review_findings
GROUP BY org_id, repo, day, severity, category;
