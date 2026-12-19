package com.forgeflow.api.marketplace;

import org.springframework.data.mongodb.repository.MongoRepository;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;

@Repository
public interface MarketplaceAgentRepository extends MongoRepository<MarketplaceAgentDocument, String> {
    Optional<MarketplaceAgentDocument> findBySlug(String slug);
    boolean existsBySlug(String slug);
    List<MarketplaceAgentDocument> findByStatusOrderByInstallCountDesc(String status);
    List<MarketplaceAgentDocument> findByCreatorOrgIdOrderByUpdatedAtDesc(String creatorOrgId);
}
