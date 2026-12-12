package com.forgeflow.api.model;

import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.index.CompoundIndex;
import org.springframework.data.mongodb.core.index.Indexed;
import org.springframework.data.mongodb.core.mapping.Document;

import java.time.Instant;

/**
 * Per-repository agent assignment rule.
 * Example: Auto-run `dependency-remediation` on `dependabot_alert` (critical/high),
 * or `bug-fix` on `issues.labeled` matching `bug` / `ai-fix`.
 */
@Document(collection = "repo_agent_rules")
@CompoundIndex(name = "org_repo_idx", def = "{'organizationId': 1, 'repository': 1}")
public class RepoAgentRuleDocument {

    @Id
    private String id;

    @Indexed
    private String organizationId;

    private String repository;    // e.g. "acme-payments/checkout-service" or "*" for all connected repos
    private String eventType;     // "dependabot_alert", "issues.labeled", "pull_request.opened"
    private String matchValue;    // Comma-separated values e.g. "critical,high" or "bug,ai-fix" or "*"
    private String agentSlug;     // e.g. "dependency-remediation", "bug-fix", "test-repair", "pr-review"
    private String agentName;
    private boolean enabled = true;
    private boolean autoRun = true;
    private Instant createdAt;
    private Instant updatedAt;

    public RepoAgentRuleDocument() {}

    public RepoAgentRuleDocument(String organizationId, String repository, String eventType,
                                 String matchValue, String agentSlug, String agentName,
                                 boolean enabled, boolean autoRun) {
        this.organizationId = organizationId;
        this.repository = repository;
        this.eventType = eventType;
        this.matchValue = matchValue;
        this.agentSlug = agentSlug;
        this.agentName = agentName;
        this.enabled = enabled;
        this.autoRun = autoRun;
        this.createdAt = Instant.now();
        this.updatedAt = Instant.now();
    }

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }

    public String getOrganizationId() { return organizationId; }
    public void setOrganizationId(String organizationId) { this.organizationId = organizationId; }

    public String getRepository() { return repository; }
    public void setRepository(String repository) { this.repository = repository; }

    public String getEventType() { return eventType; }
    public void setEventType(String eventType) { this.eventType = eventType; }

    public String getMatchValue() { return matchValue; }
    public void setMatchValue(String matchValue) { this.matchValue = matchValue; }

    public String getAgentSlug() { return agentSlug; }
    public void setAgentSlug(String agentSlug) { this.agentSlug = agentSlug; }

    public String getAgentName() { return agentName; }
    public void setAgentName(String agentName) { this.agentName = agentName; }

    public boolean isEnabled() { return enabled; }
    public void setEnabled(boolean enabled) { this.enabled = enabled; }

    public boolean isAutoRun() { return autoRun; }
    public void setAutoRun(boolean autoRun) { this.autoRun = autoRun; }

    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }

    public Instant getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(Instant updatedAt) { this.updatedAt = updatedAt; }
}
