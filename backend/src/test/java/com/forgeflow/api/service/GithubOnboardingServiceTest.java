package com.forgeflow.api.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.forgeflow.api.MarketplaceController;
import com.forgeflow.api.integration.event.GithubAutomationEvent;
import com.forgeflow.api.model.AgentRunDocument;
import com.forgeflow.api.model.GithubInstallationDocument;
import com.forgeflow.api.model.RepoAgentRuleDocument;
import com.forgeflow.api.repository.GithubInstallationRepository;
import com.forgeflow.api.repository.RepoAgentRuleRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;

class GithubOnboardingServiceTest {

    private List<GithubInstallationDocument> savedInstallations;
    private List<RepoAgentRuleDocument> savedRules;
    private List<AgentRunDocument> createdRuns;
    private GithubOnboardingService onboardingService;
    private GithubIssueEventListener eventListener;

    @BeforeEach
    void setUp() {
        savedInstallations = new ArrayList<>();
        savedRules = new ArrayList<>();
        createdRuns = new ArrayList<>();

        GithubInstallationRepository installationRepo = (GithubInstallationRepository) Proxy.newProxyInstance(
                GithubInstallationRepository.class.getClassLoader(),
                new Class[]{GithubInstallationRepository.class},
                (proxy, method, args) -> switch (method.getName()) {
                    case "findByOrganizationIdAndInstallationId" -> Optional.empty();
                    case "save" -> {
                        GithubInstallationDocument doc = (GithubInstallationDocument) args[0];
                        savedInstallations.add(doc);
                        yield doc;
                    }
                    default -> null;
                }
        );

        RepoAgentRuleRepository ruleRepo = (RepoAgentRuleRepository) Proxy.newProxyInstance(
                RepoAgentRuleRepository.class.getClassLoader(),
                new Class[]{RepoAgentRuleRepository.class},
                (proxy, method, args) -> switch (method.getName()) {
                    case "findByOrganizationIdOrderByCreatedAtDesc" ->
                            savedRules.stream().filter(r -> args[0].equals(r.getOrganizationId())).toList();
                    case "findByOrganizationIdAndRepositoryAndEnabledTrue" ->
                            savedRules.stream()
                                    .filter(r -> r.isEnabled()
                                            && args[0].equals(r.getOrganizationId())
                                            && args[1].equals(r.getRepository()))
                                    .toList();
                    case "save" -> {
                        RepoAgentRuleDocument rule = (RepoAgentRuleDocument) args[0];
                        savedRules.add(rule);
                        yield rule;
                    }
                    default -> List.of();
                }
        );

        AgentRunService stubRunService = new AgentRunService(null, null, null, null, null, null) {
            @Override
            public AgentRunDocument createRun(String orgId, String agentSlug, String agentName,
                                              String repository, Integer issueNumber, String issueTitle) {
                AgentRunDocument doc = new AgentRunDocument(orgId, agentSlug, agentName, repository, issueNumber, issueTitle);
                doc.setId("run-test-" + (createdRuns.size() + 1));
                createdRuns.add(doc);
                return doc;
            }
        };

        onboardingService = new GithubOnboardingService(
                installationRepo,
                ruleRepo,
                new MarketplaceController(),
                new ObjectMapper(),
                "",
                "",
                "",
                "http://localhost:5173"
        );
        eventListener = new GithubIssueEventListener(stubRunService, onboardingService);
    }

    @Test
    void completeOAuthCallback_createsInstallationAndStarterDependabotRuleInSandboxMode() {
        GithubInstallationDocument result = onboardingService.completeOAuthCallback(
                "acme", "demo_oauth_code", 123456L, "install"
        );

        assertThat(result.getInstallationId()).isEqualTo(123456L);
        assertThat(result.getRepositories()).isNotEmpty();
        assertThat(result.getConnectionMode()).isEqualTo("demo");
        assertThat(savedInstallations).hasSize(1);
        assertThat(savedRules).hasSize(1);
        assertThat(savedRules.get(0).getEventType()).isEqualTo("dependabot_alert");
        assertThat(savedRules.get(0).getAgentSlug()).isEqualTo("dependency-remediation");
    }

    @Test
    void findMatchingRules_matchesCommaSeparatedSeverityAndWildcardRepo() {
        savedRules.add(new RepoAgentRuleDocument(
                "acme",
                "acme/checkout-service",
                "dependabot_alert",
                "critical,high",
                "dependency-remediation",
                "Dependency Remediation Specialist (Staff L6)",
                true,
                true
        ));

        List<RepoAgentRuleDocument> highMatch = onboardingService.findMatchingRules(
                "acme", "acme/checkout-service", "dependabot_alert", "high"
        );
        List<RepoAgentRuleDocument> lowMatch = onboardingService.findMatchingRules(
                "acme", "acme/checkout-service", "dependabot_alert", "low"
        );

        assertThat(highMatch).hasSize(1);
        assertThat(highMatch.get(0).getAgentSlug()).isEqualTo("dependency-remediation");
        assertThat(lowMatch).isEmpty();
    }

    @Test
    void onAutomationEvent_triggersDependabotRemediationRun() {
        savedRules.add(new RepoAgentRuleDocument(
                "acme",
                "acme/checkout-service",
                "dependabot_alert",
                "critical,high",
                "dependency-remediation",
                "Dependency Remediation Specialist (Staff L6)",
                true,
                true
        ));

        eventListener.onAutomationEvent(new GithubAutomationEvent(
                "deliv-1",
                "acme/checkout-service",
                "dependabot_alert",
                "critical",
                42,
                "[Dependabot CRITICAL] Prototype Pollution in lodash",
                "Upgrade lodash",
                "dependabot[bot]",
                "acme"
        ));

        assertThat(createdRuns).hasSize(1);
        AgentRunDocument triggered = createdRuns.get(0);
        assertThat(triggered.getOrganizationId()).isEqualTo("acme");
        assertThat(triggered.getAgentSlug()).isEqualTo("dependency-remediation");
        assertThat(triggered.getRepository()).isEqualTo("acme/checkout-service");
        assertThat(triggered.getIssueNumber()).isEqualTo(42);
    }
}
