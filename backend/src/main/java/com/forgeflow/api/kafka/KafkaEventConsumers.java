package com.forgeflow.api.kafka;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.forgeflow.api.analytics.ClickHouseTelemetryService;
import com.forgeflow.api.model.AgentRunDocument;
import com.forgeflow.api.service.GithubWebhookService;
import com.forgeflow.api.service.ReactiveStreamService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;
import org.springframework.web.reactive.function.client.WebClient;

import java.time.Duration;
import java.util.Map;

/**
 * Kafka / Redpanda consumers active only when forgeflow.kafka.enabled=true.
 * Failed messages are automatically retried 3x and routed to <topic>.dlq.
 */
@Component
@ConditionalOnProperty(name = "forgeflow.kafka.enabled", havingValue = "true")
public class KafkaEventConsumers {

    private static final Logger log = LoggerFactory.getLogger(KafkaEventConsumers.class);

    private final ObjectMapper objectMapper;
    private final GithubWebhookService githubWebhookService;
    private final ClickHouseTelemetryService clickHouseTelemetry;
    private final ReactiveStreamService reactiveStreamService;
    private final WebClient webClient;
    private final String prWorkerUrl;

    public KafkaEventConsumers(
            ObjectMapper objectMapper,
            GithubWebhookService githubWebhookService,
            ClickHouseTelemetryService clickHouseTelemetry,
            ReactiveStreamService reactiveStreamService,
            @Value("${PR_WORKER_URL:http://localhost:4005}") String prWorkerUrl) {
        this.objectMapper = objectMapper;
        this.githubWebhookService = githubWebhookService;
        this.clickHouseTelemetry = clickHouseTelemetry;
        this.reactiveStreamService = reactiveStreamService;
        this.prWorkerUrl = prWorkerUrl != null && !prWorkerUrl.isBlank() ? prWorkerUrl : "http://localhost:4005";
        this.webClient = WebClient.builder().build();
    }

    /**
     * 1. Consumes pr-reviews.requested and dispatches to the PR review engine.
     * Throws on failure so Spring Kafka retries and routes to pr-reviews.requested.dlq.
     */
    @KafkaListener(topics = KafkaTopics.PR_REVIEWS_REQUESTED)
    public void onPrReviewRequested(String message) throws Exception {
        JsonNode node = objectMapper.readTree(message);
        String owner = node.path("owner").asText("");
        String repo = node.path("repo").asText("");
        int pullNumber = node.path("pullNumber").asInt(0);

        if (owner.isBlank() || repo.isBlank() || pullNumber <= 0) {
            throw new IllegalArgumentException("Invalid pr-reviews.requested payload: " + message);
        }

        log.info("[Kafka] Processing PR review request: {}/{} #{}", owner, repo, pullNumber);
        webClient.post()
                .uri(prWorkerUrl + "/github/trigger")
                .bodyValue(Map.of("owner", owner, "repo", repo, "pullNumber", pullNumber))
                .retrieve()
                .bodyToMono(Map.class)
                .timeout(Duration.ofSeconds(30))
                .block();
    }

    /**
     * 2. Consumes telemetry.llm-usage and writes to ClickHouse llm_usage_events.
     */
    @KafkaListener(topics = KafkaTopics.TELEMETRY_LLM_USAGE)
    public void onLlmUsage(String message) throws Exception {
        JsonNode node = objectMapper.readTree(message);
        clickHouseTelemetry.recordLlmUsage(
                node.path("orgId").asText("demo-org"),
                node.path("agentSlug").asText("unknown"),
                node.path("runId").asText(""),
                node.path("repo").asText(""),
                node.path("provider").asText("gemini"),
                node.path("model").asText("gemini-flash-lite-latest"),
                node.path("inputTokens").asInt(0),
                node.path("outputTokens").asInt(0),
                node.path("costInr").asDouble(0.0),
                node.path("latencyMs").asLong(0L),
                node.path("success").asBoolean(true),
                node.path("source").asText("kafka")
        );
    }

    /**
     * 3. Consumes github.webhooks.received for durable, decoupled webhook processing.
     */
    @KafkaListener(topics = KafkaTopics.GITHUB_WEBHOOKS_RECEIVED)
    public void onGithubWebhook(String message) throws Exception {
        JsonNode node = objectMapper.readTree(message);
        String deliveryId = node.path("deliveryId").asText("");
        String eventType = node.path("eventType").asText("issues");
        String rawPayload = node.path("rawPayload").asText("{}");

        log.info("[Kafka] Processing GitHub webhook event={} deliveryId={}", eventType, deliveryId);
        githubWebhookService.processWebhook(deliveryId, eventType, rawPayload);
    }

    /**
     * 4. Consumes agent-runs.events for multi-replica SSE fan-out (local emit only, no republish).
     */
    @KafkaListener(
            topics = KafkaTopics.AGENT_RUNS_EVENTS,
            groupId = "#{ '${forgeflow.kafka.consumer-group:forgeflow-api}' + '-sse-' + T(java.util.UUID).randomUUID().toString() }"
    )
    public void onAgentRunEvent(String message) throws Exception {
        JsonNode node = objectMapper.readTree(message);
        String kind = node.path("eventKind").asText("");

        if ("run-update".equals(kind) && node.has("run")) {
            AgentRunDocument run = objectMapper.treeToValue(node.get("run"), AgentRunDocument.class);
            reactiveStreamService.publishRunUpdateLocal(run);
        } else if ("step".equals(kind) && node.has("stepEvent")) {
            ReactiveStreamService.RunStreamEvent step =
                    objectMapper.treeToValue(node.get("stepEvent"), ReactiveStreamService.RunStreamEvent.class);
            reactiveStreamService.publishStepEventLocal(step);
        }
    }
}
