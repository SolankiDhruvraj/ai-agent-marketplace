package com.forgeflow.api.marketplace;

import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.index.CompoundIndex;
import org.springframework.data.mongodb.core.index.Indexed;
import org.springframework.data.mongodb.core.mapping.Document;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Immutable versioned manifest for a marketplace agent.
 */
@Document(collection = "agent_versions")
@CompoundIndex(name = "slug_version_idx", def = "{'agentSlug': 1, 'version': 1}", unique = true)
public class AgentVersionDocument {

    @Id
    private String id;

    @Indexed
    private String agentSlug;

    private String version;
    private String systemPrompt;
    private List<String> supportedLanguages = new ArrayList<>();
    private List<String> allowedTools = new ArrayList<>();
    private int maxIterations = 10;
    private String modelTier = "reasoning"; // fast | reasoning
    private String executionMode = "DECLARATIVE"; // DECLARATIVE | CONTAINER | WEBHOOK
    private String containerImage;
    private String webhookUrl;
    private Map<String, String> heuristics = new LinkedHashMap<>();
    private List<String> antiPatternsToAvoid = new ArrayList<>();
    private String status = "DRAFT"; // DRAFT | PENDING_REVIEW | PUBLISHED | SUSPENDED
    private String createdBy;
    private Instant createdAt = Instant.now();

    public AgentVersionDocument() {}

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }

    public String getAgentSlug() { return agentSlug; }
    public void setAgentSlug(String agentSlug) { this.agentSlug = agentSlug; }

    public String getVersion() { return version; }
    public void setVersion(String version) { this.version = version; }

    public String getSystemPrompt() { return systemPrompt; }
    public void setSystemPrompt(String systemPrompt) { this.systemPrompt = systemPrompt; }

    public List<String> getSupportedLanguages() { return supportedLanguages; }
    public void setSupportedLanguages(List<String> supportedLanguages) { this.supportedLanguages = supportedLanguages; }

    public List<String> getAllowedTools() { return allowedTools; }
    public void setAllowedTools(List<String> allowedTools) { this.allowedTools = allowedTools; }

    public int getMaxIterations() { return maxIterations; }
    public void setMaxIterations(int maxIterations) { this.maxIterations = maxIterations; }

    public String getModelTier() { return modelTier; }
    public void setModelTier(String modelTier) { this.modelTier = modelTier; }

    public String getExecutionMode() { return executionMode; }
    public void setExecutionMode(String executionMode) { this.executionMode = executionMode; }

    public String getContainerImage() { return containerImage; }
    public void setContainerImage(String containerImage) { this.containerImage = containerImage; }

    public String getWebhookUrl() { return webhookUrl; }
    public void setWebhookUrl(String webhookUrl) { this.webhookUrl = webhookUrl; }

    public Map<String, String> getHeuristics() { return heuristics; }
    public void setHeuristics(Map<String, String> heuristics) { this.heuristics = heuristics; }

    public List<String> getAntiPatternsToAvoid() { return antiPatternsToAvoid; }
    public void setAntiPatternsToAvoid(List<String> antiPatternsToAvoid) { this.antiPatternsToAvoid = antiPatternsToAvoid; }

    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }

    public String getCreatedBy() { return createdBy; }
    public void setCreatedBy(String createdBy) { this.createdBy = createdBy; }

    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }
}
