package com.forgeflow.api.service;

import com.forgeflow.api.integration.event.GithubAutomationEvent;
import com.forgeflow.api.integration.event.GithubIssueLabeledEvent;
import com.forgeflow.api.model.AgentRunDocument;
import com.forgeflow.api.model.RepoAgentRuleDocument;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Map;

/**
 * Evaluates per-repository agent assignment rules first (e.g., Dependabot alerts -> dependency-remediation),
 * and falls back to default label mappings when no custom per-repo rules match.
 */
@Component
public class GithubIssueEventListener {

    private static final Logger log = LoggerFactory.getLogger(GithubIssueEventListener.class);
    private final AgentRunService agentRunService;
    private final GithubOnboardingService onboardingService;

    private static final Map<String, AgentMapping> LABEL_TO_AGENT = Map.of(
            "ai-fix", new AgentMapping("bug-fix", "Bug Fix Specialist (Senior L5)"),
            "bug", new AgentMapping("bug-fix", "Bug Fix Specialist (Senior L5)"),
            "dependencies", new AgentMapping("dependency-remediation", "Dependency Remediation Specialist (Staff L6)"),
            "security", new AgentMapping("dependency-remediation", "Dependency Remediation Specialist (Staff L6)"),
            "flaky", new AgentMapping("test-repair", "Test Repair Specialist (Senior L5)"),
            "test-repair", new AgentMapping("test-repair", "Test Repair Specialist (Senior L5)")
    );

    public GithubIssueEventListener(AgentRunService agentRunService, GithubOnboardingService onboardingService) {
        this.agentRunService = agentRunService;
        this.onboardingService = onboardingService;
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
