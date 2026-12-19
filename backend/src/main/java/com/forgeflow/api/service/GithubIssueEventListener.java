package com.forgeflow.api.service;

import com.forgeflow.api.integration.event.GithubAutomationEvent;
import com.forgeflow.api.integration.event.GithubIssueLabeledEvent;
import com.forgeflow.api.model.AgentRunDocument;
import com.forgeflow.api.model.RepoAgentRuleDocument;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;
import org.springframework.web.reactive.function.client.WebClient;

import java.time.Duration;
import java.util.List;
import java.util.Map;

/**
 * Evaluates per-repository agent assignment rules first (e.g., Dependabot alerts -> dependency-remediation),
 * routes `pr-review` rules directly to the PR Review Engine, and falls back to default label mappings
 * when no custom per-repo rules match.
 */
@Component
public class GithubIssueEventListener {

    private static final Logger log = LoggerFactory.getLogger(GithubIssueEventListener.class);
    private final AgentRunService agentRunService;
    private final GithubOnboardingService onboardingService;
    private final WebClient webClient;
    private final String prWorkerUrl;
    private com.forgeflow.api.kafka.KafkaEventPublisher kafkaPublisher;

    @Autowired(required = false)
    public void setKafkaPublisher(com.forgeflow.api.kafka.KafkaEventPublisher kafkaPublisher) {
        this.kafkaPublisher = kafkaPublisher;
    }

    private static final Map<String, AgentMapping> LABEL_TO_AGENT = Map.ofEntries(
            Map.entry("ai-fix", new AgentMapping("bug-fix", "Bug Fix Specialist (Senior L5)")),
            Map.entry("bug", new AgentMapping("bug-fix", "Bug Fix Specialist (Senior L5)")),
            Map.entry("dependencies", new AgentMapping("dependency-remediation", "Dependency Remediation Specialist (Staff L6)")),
            Map.entry("security", new AgentMapping("dependency-remediation", "Dependency Remediation Specialist (Staff L6)")),
            Map.entry("flaky", new AgentMapping("test-repair", "Test Repair Specialist (Senior L5)")),
            Map.entry("test-repair", new AgentMapping("test-repair", "Test Repair Specialist (Senior L5)")),
            Map.entry("feature", new AgentMapping("feature-builder", "Feature Builder Specialist (Staff L6)")),
            Map.entry("enhancement", new AgentMapping("feature-builder", "Feature Builder Specialist (Staff L6)")),
            Map.entry("ai-feature", new AgentMapping("feature-builder", "Feature Builder Specialist (Staff L6)")),
            Map.entry("api-test", new AgentMapping("api-tester", "API Unit & Integration Test Specialist (Staff L6)")),
            Map.entry("integration-test", new AgentMapping("api-tester", "API Unit & Integration Test Specialist (Staff L6)")),
            Map.entry("unit-test", new AgentMapping("api-tester", "API Unit & Integration Test Specialist (Staff L6)"))
    );

    public GithubIssueEventListener(AgentRunService agentRunService, GithubOnboardingService onboardingService) {
        this(agentRunService, onboardingService, "http://localhost:4005");
    }

    @Autowired
    public GithubIssueEventListener(
            AgentRunService agentRunService,
            GithubOnboardingService onboardingService,
            @Value("${PR_WORKER_URL:http://localhost:4005}") String prWorkerUrl) {
        this.agentRunService = agentRunService;
        this.onboardingService = onboardingService;
        this.prWorkerUrl = prWorkerUrl != null && !prWorkerUrl.isBlank() ? prWorkerUrl : "http://localhost:4005";
        this.webClient = WebClient.builder().build();
    }

    @EventListener
    public void onIssueLabeled(GithubIssueLabeledEvent event) {
        log.info("Received GithubIssueLabeledEvent: repo={} issue=#{} label='{}'",
                event.repository(), event.issueNumber(), event.label());

        if (event.label() == null) {
            return;
        }

        List<RepoAgentRuleDocument> customRules = onboardingService.findMatchingRules(
                event.organizationId(), event.repository(), "issues.labeled", event.label()
        );

        if (!customRules.isEmpty()) {
            for (RepoAgentRuleDocument rule : customRules) {
                if (!rule.isAutoRun()) continue;
                triggerAgent(
                        event.organizationId(),
                        rule.getAgentSlug(),
                        rule.getAgentName(),
                        event.repository(),
                        event.issueNumber(),
                        event.issueTitle() != null ? event.issueTitle() : "Issue #" + event.issueNumber(),
                        event.deliveryId()
                );
            }
            return;
        }

        String normalizedLabel = event.label().toLowerCase().trim();
        AgentMapping mapping = LABEL_TO_AGENT.get(normalizedLabel);

        if (mapping == null) {
            log.info("Label '{}' does not match any automated agent trigger. Ignoring.", event.label());
            return;
        }

        triggerAgent(
                event.organizationId(),
                mapping.slug(),
                mapping.name(),
                event.repository(),
                event.issueNumber(),
                event.issueTitle() != null ? event.issueTitle() : "Issue #" + event.issueNumber(),
                event.deliveryId()
        );
    }

    @EventListener
    public void onAutomationEvent(GithubAutomationEvent event) {
        log.info("Received GithubAutomationEvent: repo={} type={} match='{}' ref=#{}",
                event.repository(), event.eventType(), event.matchValue(), event.referenceNumber());

        List<RepoAgentRuleDocument> matchingRules = onboardingService.findMatchingRules(
                event.organizationId(), event.repository(), event.eventType(), event.matchValue()
        );

        for (RepoAgentRuleDocument rule : matchingRules) {
            if (!rule.isAutoRun()) continue;

            if ("pr-review".equalsIgnoreCase(rule.getAgentSlug())) {
                triggerPrReview(
                        event.repository(),
                        event.referenceNumber() != null ? event.referenceNumber() : 0,
                        event.deliveryId()
                );
                continue;
            }

            triggerAgent(
                    event.organizationId(),
                    rule.getAgentSlug(),
                    rule.getAgentName(),
                    event.repository(),
                    event.referenceNumber() != null ? event.referenceNumber() : 1,
                    event.title(),
                    event.deliveryId()
            );
        }
    }

    private void triggerPrReview(String repository, int pullNumber, String deliveryId) {
        if (repository == null || !repository.contains("/") || pullNumber <= 0) {
            log.warn("Skipping auto PR review for invalid repo='{}' pr=#{} deliveryId={}", repository, pullNumber, deliveryId);
            return;
        }
        String[] parts = repository.split("/", 2);
        String owner = parts[0].trim();
        String repo = parts[1].trim();

        if (kafkaPublisher != null && kafkaPublisher.publishPrReviewRequested(owner, repo, pullNumber, deliveryId)) {
            log.info("Queued PR Review on Kafka topic pr-reviews.requested for {}/{} #{} (deliveryId={})", owner, repo, pullNumber, deliveryId);
            return;
        }

        log.info("Auto-triggering PR Review for {}/{} #{} (deliveryId={})", owner, repo, pullNumber, deliveryId);

        Map<String, Object> payload = Map.of(
                "owner", owner,
                "repo", repo,
                "pullNumber", pullNumber
        );

        webClient.post()
                .uri(prWorkerUrl + "/github/trigger")
                .bodyValue(payload)
                .retrieve()
                .bodyToMono(Map.class)
                .timeout(Duration.ofSeconds(30))
                .subscribe(
                        res -> log.info("Auto PR Review started for {}/{} #{} (deliveryId={})", owner, repo, pullNumber, deliveryId),
                        err -> log.error("Failed to auto-trigger PR Review for {}/{} #{}: {}", owner, repo, pullNumber, err.getMessage())
                );
    }

    private void triggerAgent(String orgId, String agentSlug, String agentName,
                              String repository, int issueNumber, String title, String deliveryId) {
        log.info("Triggering Agent [{}] for #{} on repo {}", agentSlug, issueNumber, repository);
        AgentRunDocument run = agentRunService.createRun(
                orgId,
                agentSlug,
                agentName,
                repository,
                issueNumber,
                title
        );
        log.info("Successfully queued runId={} for GitHub webhook deliveryId={}", run.getId(), deliveryId);
    }

    private record AgentMapping(String slug, String name) {}
}
