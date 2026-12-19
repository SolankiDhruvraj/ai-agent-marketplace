package com.forgeflow.api.marketplace;

import org.springframework.data.mongodb.repository.MongoRepository;
import org.springframework.stereotype.Repository;

import java.util.List;

@Repository
public interface AgentReviewRepository extends MongoRepository<AgentReviewDocument, String> {
    List<AgentReviewDocument> findByAgentSlugOrderByCreatedAtDesc(String agentSlug);
}
