package com.forgeflow.api.marketplace;

import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.index.Indexed;
import org.springframework.data.mongodb.core.mapping.Document;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

/**
 * MongoDB catalog entry for built-in and third-party marketplace AI agents.
 * Supports DECLARATIVE manifests, isolated CONTAINER agents, and external WEBHOOK agents.
 */
@Document(collection = "marketplace_agents")
public class MarketplaceAgentDocument {

    @Id
    private String id;

    @Indexed(unique = true)
    private String slug;

    private String name;
    private String description;
    private String stack;
    private String price;
    private double priceInr;
    private String pricingModel = "per_run"; // per_run | subscription | free
    private String availability = "Ready";
    private double verifiedSuccessRate = 0.0;
    private String medianResolutionTime = "—";
    private List<String> capabilities = new ArrayList<>();
    private String version = "1.0.0";
    private String requiredPlan = "free"; // free | pro | enterprise

    // Creator & Trust/Safety Workflow (Phase 2)
    @Indexed
    private String creatorOrgId = "forgeflow";
    private boolean verified = false;
    private String status = "DRAFT"; // DRAFT | PENDING_REVIEW | PUBLISHED | SUSPENDED
    private Integer lastSandboxScore;
    private String lastSandboxReport;
    private Instant lastSandboxAt;

    // Execution Mode (supports isolated per-agent containers & BYO-webhook agents)
    private String executionMode = "DECLARATIVE"; // DECLARATIVE | CONTAINER | WEBHOOK
    private String containerImage;
    private String webhookUrl;
    private List<String> runtimeCapabilities = new ArrayList<>();

    // Marketplace Discovery & Ratings (Phase 3)
    private double averageRating = 0.0;
    private int ratingCount = 0;
    private int installCount = 0;

    private Instant createdAt = Instant.now();
    private Instant updatedAt = Instant.now();

    public MarketplaceAgentDocument() {}

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }

    public String getSlug() { return slug; }
    public void setSlug(String slug) { this.slug = slug; }

    public String getName() { return name; }
    public void setName(String name) { this.name = name; }

    public String getDescription() { return description; }
    public void setDescription(String description) { this.description = description; }

    public String getStack() { return stack; }
    public void setStack(String stack) { this.stack = stack; }

    public String getPrice() { return price; }
    public void setPrice(String price) { this.price = price; }

    public double getPriceInr() { return priceInr; }
    public void setPriceInr(double priceInr) { this.priceInr = priceInr; }

    public String getPricingModel() { return pricingModel; }
    public void setPricingModel(String pricingModel) { this.pricingModel = pricingModel; }

    public String getAvailability() { return availability; }
    public void setAvailability(String availability) { this.availability = availability; }

    public double getVerifiedSuccessRate() { return verifiedSuccessRate; }
    public void setVerifiedSuccessRate(double verifiedSuccessRate) { this.verifiedSuccessRate = verifiedSuccessRate; }

    public String getMedianResolutionTime() { return medianResolutionTime; }
    public void setMedianResolutionTime(String medianResolutionTime) { this.medianResolutionTime = medianResolutionTime; }

    public List<String> getCapabilities() { return capabilities; }
    public void setCapabilities(List<String> capabilities) { this.capabilities = capabilities; }

    public String getVersion() { return version; }
    public void setVersion(String version) { this.version = version; }

    public String getRequiredPlan() { return requiredPlan; }
    public void setRequiredPlan(String requiredPlan) { this.requiredPlan = requiredPlan; }

    public String getCreatorOrgId() { return creatorOrgId; }
    public void setCreatorOrgId(String creatorOrgId) { this.creatorOrgId = creatorOrgId; }

    public boolean isVerified() { return verified; }
    public void setVerified(boolean verified) { this.verified = verified; }

    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }

    public Integer getLastSandboxScore() { return lastSandboxScore; }
    public void setLastSandboxScore(Integer lastSandboxScore) { this.lastSandboxScore = lastSandboxScore; }

    public String getLastSandboxReport() { return lastSandboxReport; }
    public void setLastSandboxReport(String lastSandboxReport) { this.lastSandboxReport = lastSandboxReport; }

    public Instant getLastSandboxAt() { return lastSandboxAt; }
    public void setLastSandboxAt(Instant lastSandboxAt) { this.lastSandboxAt = lastSandboxAt; }

    public String getExecutionMode() { return executionMode; }
    public void setExecutionMode(String executionMode) { this.executionMode = executionMode; }

    public String getContainerImage() { return containerImage; }
    public void setContainerImage(String containerImage) { this.containerImage = containerImage; }

    public String getWebhookUrl() { return webhookUrl; }
    public void setWebhookUrl(String webhookUrl) { this.webhookUrl = webhookUrl; }

    public List<String> getRuntimeCapabilities() { return runtimeCapabilities; }
    public void setRuntimeCapabilities(List<String> runtimeCapabilities) { this.runtimeCapabilities = runtimeCapabilities; }

    public double getAverageRating() { return averageRating; }
    public void setAverageRating(double averageRating) { this.averageRating = averageRating; }

    public int getRatingCount() { return ratingCount; }
    public void setRatingCount(int ratingCount) { this.ratingCount = ratingCount; }

    public int getInstallCount() { return installCount; }
    public void setInstallCount(int installCount) { this.installCount = installCount; }

    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }

    public Instant getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(Instant updatedAt) { this.updatedAt = updatedAt; }
}
