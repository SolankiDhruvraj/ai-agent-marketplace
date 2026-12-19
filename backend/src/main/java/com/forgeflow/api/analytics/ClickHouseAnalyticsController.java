package com.forgeflow.api.analytics;

import com.forgeflow.api.kafka.KafkaEventPublisher;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/**
 * ClickHouse-backed OLAP analytics & ingestion endpoints for:
 *  - llm_usage_events (token & INR spend ledger)
 *  - pr_review_findings (detected issue / CWE trends)
 */
@RestController
@RequestMapping("/api/analytics")
@CrossOrigin(origins = "*")
public class ClickHouseAnalyticsController {

    private final ClickHouseTelemetryService telemetryService;
    private KafkaEventPublisher kafkaPublisher;

    public ClickHouseAnalyticsController(ClickHouseTelemetryService telemetryService) {
        this.telemetryService = telemetryService;
    }

    @Autowired(required = false)
    public void setKafkaPublisher(KafkaEventPublisher kafkaPublisher) {
        this.kafkaPublisher = kafkaPublisher;
    }

    /**
     * Ingest an LLM usage event (used by PR Review Engine / worker services).
     */
    @PostMapping("/llm-usage")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public Map<String, Object> ingestLlmUsage(
            @RequestHeader(value = "X-Org-Id", defaultValue = "demo-org") String headerOrgId,
            @RequestBody LlmUsageIngestRequest req) {
        String orgId = (req.orgId() != null && !req.orgId().isBlank()) ? req.orgId() : headerOrgId;
        double costInr = req.costInr() != null
                ? req.costInr()
                : ((req.inputTokens() * 0.05) + (req.outputTokens() * 0.15)) / 1000.0;

        String agentSlug = req.agentSlug() != null ? req.agentSlug() : "pr-review";
        String runId = req.runId() != null ? req.runId() : "";
        String repo = req.repo() != null ? req.repo() : "";
        String provider = req.provider() != null ? req.provider() : "gemini";
        String model = req.model() != null ? req.model() : "gemini-flash-lite-latest";
        boolean success = req.success() == null || req.success();
        String source = req.source() != null ? req.source() : "pr-review";

        if (kafkaPublisher != null && kafkaPublisher.isEnabled()) {
            Map<String, Object> event = Map.ofEntries(
                    Map.entry("orgId", orgId),
                    Map.entry("agentSlug", agentSlug),
                    Map.entry("runId", runId),
                    Map.entry("repo", repo),
                    Map.entry("provider", provider),
                    Map.entry("model", model),
                    Map.entry("inputTokens", req.inputTokens()),
                    Map.entry("outputTokens", req.outputTokens()),
                    Map.entry("costInr", costInr),
                    Map.entry("latencyMs", req.latencyMs()),
                    Map.entry("success", success),
                    Map.entry("source", source)
            );
            if (kafkaPublisher.publishLlmUsage(event)) {
                return Map.of("accepted", true, "transport", "kafka");
            }
        }

        telemetryService.recordLlmUsage(
                orgId, agentSlug, runId, repo, provider, model,
                req.inputTokens(), req.outputTokens(), costInr, req.latencyMs(), success, source
        );

        return Map.of("accepted", true, "transport", "direct");
    }

    /**
     * Daily LLM token & INR spend rollup for an org from org_daily_llm_spend.
     */
    @GetMapping("/llm-usage/daily")
    public List<Map<String, Object>> getDailyLlmSpend(
            @RequestHeader(value = "X-Org-Id", defaultValue = "demo-org") String orgId,
            @RequestParam(defaultValue = "30") int days) {
        int safeDays = Math.min(365, Math.max(1, days));
        String safeOrg = sqlEscape(orgId);

        String sql = "SELECT " +
                "toString(day) AS day, " +
                "agent_slug, " +
                "model, " +
                "sum(calls) AS calls, " +
                "sum(input_tokens) AS input_tokens, " +
                "sum(output_tokens) AS output_tokens, " +
                "round(sum(total_cost_inr), 4) AS total_cost_inr " +
                "FROM forgeflow.org_daily_llm_spend " +
                "WHERE org_id = '" + safeOrg + "' " +
                "AND day >= today() - " + safeDays + " " +
                "GROUP BY day, agent_slug, model " +
                "ORDER BY day DESC, total_cost_inr DESC";

        return telemetryService.queryJson(sql);
    }

    /**
     * PR review findings breakdown by severity/category + top CWEs.
     */
    @GetMapping("/pr-findings/summary")
    public Map<String, Object> getPrFindingsSummary(
            @RequestHeader(value = "X-Org-Id", defaultValue = "demo-org") String orgId,
            @RequestParam(required = false) String repo,
            @RequestParam(defaultValue = "30") int days) {
        int safeDays = Math.min(180, Math.max(1, days));
        String safeOrg = sqlEscape(orgId);
        String repoFilter = (repo != null && !repo.isBlank())
                ? " AND repo = '" + sqlEscape(repo) + "'"
                : "";

        String byDaySql = "SELECT " +
                "toString(day) AS day, severity, category, sum(findings_count) AS findings_count " +
                "FROM forgeflow.repo_daily_pr_findings " +
                "WHERE org_id = '" + safeOrg + "'" + repoFilter + " " +
                "AND day >= today() - " + safeDays + " " +
                "GROUP BY day, severity, category " +
                "ORDER BY day DESC, findings_count DESC";

        String topCweSql = "SELECT " +
                "cwe, issue_type, severity, count() AS count " +
                "FROM forgeflow.pr_review_findings " +
                "WHERE org_id = '" + safeOrg + "'" + repoFilter + " " +
                "AND cwe != '' " +
                "AND ts >= now() - INTERVAL " + safeDays + " DAY " +
                "GROUP BY cwe, issue_type, severity " +
                "ORDER BY count DESC " +
                "LIMIT 10";

        return Map.of(
                "dailyTrends", telemetryService.queryJson(byDaySql),
                "topCwes", telemetryService.queryJson(topCweSql)
        );
    }

    private static String sqlEscape(String value) {
        if (value == null) return "";
        return value.replace("\\", "\\\\").replace("'", "\\'");
    }

    public record LlmUsageIngestRequest(
            String orgId,
            String agentSlug,
            String runId,
            String repo,
            String provider,
            String model,
            int inputTokens,
            int outputTokens,
            Double costInr,
            long latencyMs,
            Boolean success,
            String source
    ) {}
}
