package com.forgeflow.api.marketplace;

import org.springframework.data.mongodb.repository.MongoRepository;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;

@Repository
public interface AgentVersionRepository extends MongoRepository<AgentVersionDocument, String> {
    List<AgentVersionDocument> findByAgentSlugOrderByCreatedAtDesc(String agentSlug);
    Optional<AgentVersionDocument> findFirstByAgentSlugOrderByCreatedAtDesc(String agentSlug);
    Optional<AgentVersionDocument> findByAgentSlugAndVersion(String agentSlug, String version);
}
