package com.forgeflow.api.repository;

import com.forgeflow.api.model.GithubInstallationDocument;
import org.springframework.data.mongodb.repository.MongoRepository;

import java.util.List;
import java.util.Optional;

public interface GithubInstallationRepository extends MongoRepository<GithubInstallationDocument, String> {
    List<GithubInstallationDocument> findByOrganizationIdOrderByConnectedAtDesc(String organizationId);
    Optional<GithubInstallationDocument> findByOrganizationIdAndInstallationId(String organizationId, long installationId);
    Optional<GithubInstallationDocument> findFirstByRepositoriesFullName(String fullName);
}
