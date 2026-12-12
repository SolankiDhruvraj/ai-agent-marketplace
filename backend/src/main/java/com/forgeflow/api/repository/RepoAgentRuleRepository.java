package com.forgeflow.api.repository;

import com.forgeflow.api.model.RepoAgentRuleDocument;
import org.springframework.data.mongodb.repository.MongoRepository;

import java.util.List;

public interface RepoAgentRuleRepository extends MongoRepository<RepoAgentRuleDocument, String> {
    List<RepoAgentRuleDocument> findByOrganizationIdOrderByCreatedAtDesc(String organizationId);
    List<RepoAgentRuleDocument> findByOrganizationIdAndRepositoryAndEnabledTrue(String organizationId, String repository);
    List<RepoAgentRuleDocument> findByRepositoryAndEnabledTrue(String repository);
    void deleteByOrganizationIdAndId(String organizationId, String id);
}
