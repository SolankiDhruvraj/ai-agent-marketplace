package com.forgeflow.api.kafka;

/**
 * Central Kafka / Redpanda topic names for Forgeflow asynchronous processing.
 */
public final class KafkaTopics {

    private KafkaTopics() {}

    public static final String PR_REVIEWS_REQUESTED     = "pr-reviews.requested";
    public static final String PR_REVIEWS_REQUESTED_DLQ = "pr-reviews.requested.dlq";

    public static final String TELEMETRY_LLM_USAGE      = "telemetry.llm-usage";
    public static final String TELEMETRY_LLM_USAGE_DLQ  = "telemetry.llm-usage.dlq";

    public static final String GITHUB_WEBHOOKS_RECEIVED     = "github.webhooks.received";
    public static final String GITHUB_WEBHOOKS_RECEIVED_DLQ = "github.webhooks.received.dlq";

    public static final String AGENT_RUNS_EVENTS = "agent-runs.events";
}
