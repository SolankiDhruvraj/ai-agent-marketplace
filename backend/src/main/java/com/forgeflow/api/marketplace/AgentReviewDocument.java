package com.forgeflow.api.marketplace;

import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.index.Indexed;
import org.springframework.data.mongodb.core.mapping.Document;

import java.time.Instant;

/**
 * Ratings and written reviews submitted by organizations for a marketplace agent.
 */
@Document(collection = "agent_reviews")
public class AgentReviewDocument {

    @Id
    private String id;

    @Indexed
    private String agentSlug;

    private String orgId;
    private String author;
    private int rating; // 1..5
    private String comment;
    private Instant createdAt = Instant.now();

    public AgentReviewDocument() {}

    public AgentReviewDocument(String agentSlug, String orgId, String author, int rating, String comment) {
        this.agentSlug = agentSlug;
        this.orgId = orgId;
        this.author = author;
        this.rating = Math.min(5, Math.max(1, rating));
        this.comment = comment;
        this.createdAt = Instant.now();
    }

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }

    public String getAgentSlug() { return agentSlug; }
    public void setAgentSlug(String agentSlug) { this.agentSlug = agentSlug; }

    public String getOrgId() { return orgId; }
    public void setOrgId(String orgId) { this.orgId = orgId; }

    public String getAuthor() { return author; }
    public void setAuthor(String author) { this.author = author; }

    public int getRating() { return rating; }
    public void setRating(int rating) { this.rating = rating; }

    public String getComment() { return comment; }
    public void setComment(String comment) { this.comment = comment; }

    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }
}
