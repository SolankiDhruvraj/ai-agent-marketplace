package com.forgeflow.api.analytics;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.forgeflow.api.prreview.PullRequestReviewDocument;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.web.reactive.function.client.WebClient;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * Non-blocking, batched, fail-open ClickHouse ingestion & query service for:
 *  - forgeflow.pr_review_findings (one row per detected issue/CWE)
 *  - forgeflow.llm_usage_events   (append-only token & INR spend ledger)
 */
@Service
public class ClickHouseTelemetryService {

    private static final Logger log = LoggerFactory.getLogger(ClickHouseTelemetryService.class);
    private static final DateTimeFormatter CH_TS_FMT =
            DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss.SSS").withZone(ZoneOffset.UTC);

    private static final int MAX_QUEUE_SIZE = 10_000;
    private static final int MAX_BATCH_SIZE = 200;

    private final boolean enabled;
    private final String baseUrl;
    private final String user;
    private final String password;
    private final WebClient webClient;
    private final ObjectMapper objectMapper;

    private final ArrayBlockingQueue<Map<String, Object>> findingsQueue = new ArrayBlockingQueue<>(MAX_QUEUE_SIZE);
    private final ArrayBlockingQueue<Map<String, Object>> llmUsageQueue = new ArrayBlockingQueue<>(MAX_QUEUE_SIZE);
    private final ScheduledExecutorService flusher;

    public ClickHouseTelemetryService(
            ObjectMapper objectMapper,
            @Value("${forgeflow.clickhouse.enabled:${CLICKHOUSE_ENABLED:true}}") boolean enabled,
            @Value("${forgeflow.clickhouse.url:${CLICKHOUSE_URL:http://localhost:8123}}") String baseUrl,
            @Value("${forgeflow.clickhouse.user:${CLICKHOUSE_USER:default}}") String user,
            @Value("${forgeflow.clickhouse.password:${CLICKHOUSE_PASSWORD:}}") String password) {
        this.objectMapper = objectMapper;
        this.enabled = enabled;
        this.baseUrl = baseUrl != null ? baseUrl.replaceAll("/+$", "") : "http://localhost:8123";
        this.user = user != null ? user : "default";
        this.password = password != null ? password : "";
        this.webClient = WebClient.builder().build();

        if (this.enabled) {
            this.flusher = Executors.newSingleThreadScheduledExecutor(r -> {
                Thread t = new Thread(r, "clickhouse-telemetry-flusher");
                t.setDaemon(true);
                return t;
            });
            this.flusher.scheduleAtFixedRate(this::flushAll, 2, 2, TimeUnit.SECONDS);
            log.info("ClickHouse telemetry enabled (url={})", this.baseUrl);
        } else {
            this.flusher = null;
            log.info("ClickHouse telemetry disabled");
        }
    }

    /**
     * Enqueue one pr_review_findings row per detected issue/CWE from a synced PR review.
     */
    public void recordPrReviewFindings(String orgId, PullRequestReviewDocument doc) {
        if (!enabled || doc == null || doc.getIssues() == null || doc.getIssues().isEmpty()) {
            return;
        }
        String effectiveOrg = (orgId != null && !orgId.isBlank()) ? orgId : safeStr(doc.getOwner(), "demo-org");
        String owner = safeStr(doc.getOwner(), "unknown");
        String repo = safeStr(doc.getRepo(), "unknown");
        String reviewStatus = safeStr(doc.getStatus(), "COMPLETED");
        String reviewId = safeStr(doc.getId(), owner + ":" + repo + ":" + doc.getNumber());
        int riskScore = extractInt(doc.getSummary(), "riskScore", 0);
        String ts = CH_TS_FMT.format(doc.getUpdatedAt() != null ? doc.getUpdatedAt() : Instant.now());

        for (Map<String, Object> issue : doc.getIssues()) {
            if (issue == null) continue;
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("org_id", effectiveOrg);
            row.put("repo", repo);
            row.put("owner", owner);
            row.put("pr_number", Math.max(0, doc.getNumber()));
            row.put("review_id", reviewId);
            row.put("issue_id", safeStr(issue.get("id"), ""));
            row.put("severity", safeStr(issue.get("severity"), "LOW"));
            row.put("category", safeStr(issue.get("category"), "GENERAL"));
            row.put("issue_type", safeStr(issue.get("type"), "UNKNOWN"));
            row.put("cwe", safeStr(issue.get("cwe"), ""));
            row.put("file_path", safeStr(issue.get("file"), ""));
            row.put("line_number", Math.max(0, extractInt(issue, "line", 0)));
            row.put("ai_enriched", Boolean.TRUE.equals(issue.get("aiEnriched")) ? 1 : 0);
            row.put("review_status", reviewStatus);
            row.put("risk_score", Math.max(0, riskScore));
            row.put("message", safeStr(issue.get("message"), ""));
            row.put("ts", ts);
            enqueue(findingsQueue, row, "pr_review_findings");
        }
    }

    /**
     * Enqueue a single llm_usage_events row (token & INR spend ledger).
     */
    public void recordLlmUsage(String orgId, String agentSlug, String runId, String repo,
                               String provider, String model, int inputTokens, int outputTokens,
                               double costInr, long latencyMs, boolean success, String source) {
        if (!enabled) return;

        int safeIn = Math.max(0, inputTokens);
        int safeOut = Math.max(0, outputTokens);

        Map<String, Object> row = new LinkedHashMap<>();
        row.put("org_id", safeStr(orgId, "demo-org"));
        row.put("agent_slug", safeStr(agentSlug, "unknown"));
        row.put("run_id", safeStr(runId, ""));
        row.put("repo", safeStr(repo, ""));
        row.put("provider", safeStr(provider, "gemini"));
        row.put("model", safeStr(model, "gemini-flash-lite-latest"));
        row.put("input_tokens", safeIn);
        row.put("output_tokens", safeOut);
        row.put("total_tokens", safeIn + safeOut);
        row.put("cost_inr", Math.max(0.0, costInr));
        row.put("latency_ms", (int) Math.min(Integer.MAX_VALUE, Math.max(0, latencyMs)));
        row.put("success", success ? 1 : 0);
        row.put("source", safeStr(source, "worker"));
        row.put("ts", CH_TS_FMT.format(Instant.now()));

        enqueue(llmUsageQueue, row, "llm_usage_events");
    }

    /**
     * Execute a read-only SQL query against ClickHouse HTTP API using JSON format.
     */
    public List<Map<String, Object>> queryJson(String sql) {
        if (!enabled || sql == null || sql.isBlank()) {
            return Collections.emptyList();
        }
        try {
            String fullSql = sql.trim() + " FORMAT JSON";
            String encoded = URLEncoder.encode(fullSql, StandardCharsets.UTF_8);
            String uri = baseUrl + "/?query=" + encoded;

            WebClient.RequestHeadersSpec<?> spec = webClient.get().uri(uri);
            if (!user.isBlank()) {
                spec = spec.headers(h -> h.setBasicAuth(user, password));
            }

            String response = spec.retrieve()
                    .bodyToMono(String.class)
                    .timeout(Duration.ofSeconds(10))
                    .block();

            if (response == null || response.isBlank()) {
                return Collections.emptyList();
            }

            JsonNode root = objectMapper.readTree(response);
            JsonNode data = root.path("data");
            if (!data.isArray()) {
                return Collections.emptyList();
            }

            List<Map<String, Object>> rows = new ArrayList<>(data.size());
            for (JsonNode node : data) {
                @SuppressWarnings("unchecked")
                Map<String, Object> row = objectMapper.convertValue(node, Map.class);
                rows.add(row);
            }
            return rows;
        } catch (Exception e) {
            log.warn("ClickHouse query failed (returning empty list): {}", e.getMessage());
            return Collections.emptyList();
        }
    }

    public boolean isEnabled() {
        return enabled;
    }

    public void flushAll() {
        flushTable("pr_review_findings", findingsQueue);
        flushTable("llm_usage_events", llmUsageQueue);
    }

    private void enqueue(ArrayBlockingQueue<Map<String, Object>> queue, Map<String, Object> row, String table) {
        if (!queue.offer(row)) {
            log.warn("ClickHouse {} queue full ({}). Dropping telemetry event.", table, MAX_QUEUE_SIZE);
        }
        if (queue.size() >= MAX_BATCH_SIZE && flusher != null) {
            flusher.execute(() -> flushTable(table, queue));
        }
    }

    private void flushTable(String table, ArrayBlockingQueue<Map<String, Object>> queue) {
        if (queue.isEmpty()) return;
        List<Map<String, Object>> batch = new ArrayList<>(MAX_BATCH_SIZE);
        queue.drainTo(batch, MAX_BATCH_SIZE);
        if (batch.isEmpty()) return;

        try {
            StringBuilder ndjson = new StringBuilder(batch.size() * 256);
            for (Map<String, Object> row : batch) {
                ndjson.append(objectMapper.writeValueAsString(row)).append('\n');
            }

            String insertQuery = URLEncoder.encode(
                    "INSERT INTO forgeflow." + table + " FORMAT JSONEachRow",
                    StandardCharsets.UTF_8
            );
            String uri = baseUrl + "/?query=" + insertQuery;

            WebClient.RequestBodySpec req = webClient.post()
                    .uri(uri)
                    .contentType(MediaType.TEXT_PLAIN);
            if (!user.isBlank()) {
                req = req.headers(h -> h.setBasicAuth(user, password));
            }

            req.bodyValue(ndjson.toString())
                    .retrieve()
                    .toBodilessEntity()
                    .timeout(Duration.ofSeconds(5))
                    .block();
        } catch (Exception e) {
            log.debug("ClickHouse flush to {} skipped ({} rows): {}", table, batch.size(), e.getMessage());
        }
    }

    @PreDestroy
    public void shutdown() {
        if (flusher != null) {
            try {
                flushAll();
                flusher.shutdown();
                flusher.awaitTermination(3, TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
    }

    private static String safeStr(Object value, String fallback) {
        if (value == null) return fallback;
        String s = String.valueOf(value);
        return s.isBlank() ? fallback : s;
    }

    private static int extractInt(Map<String, Object> map, String key, int fallback) {
        if (map == null || !map.containsKey(key) || map.get(key) == null) return fallback;
        Object val = map.get(key);
        if (val instanceof Number n) return n.intValue();
        try {
            return Integer.parseInt(String.valueOf(val));
        } catch (NumberFormatException e) {
            return fallback;
        }
    }
}
