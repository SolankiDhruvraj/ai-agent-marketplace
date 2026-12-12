package com.forgeflow.api.model;

import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.index.CompoundIndex;
import org.springframework.data.mongodb.core.index.Indexed;
import org.springframework.data.mongodb.core.mapping.Document;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

/**
 * Stores a GitHub App installation linked to an organization via 1-click OAuth onboarding.
 * Replaces manual PEM key / installation ID configuration on worker nodes.
 */
@Document(collection = "github_installations")
@CompoundIndex(name = "org_installation_idx", def = "{'organizationId': 1, 'installationId': 1}", unique = true)
public class GithubInstallationDocument {

    @Id
    private String id;

    @Indexed
    private String organizationId;

    private long installationId;
    private String accountLogin;
    private String accountType; // User or Organization
    private String avatarUrl;
    private String connectionMode; // "oauth" or "demo"
    private String oauthAccessToken;
    private Instant connectedAt;
    private Instant lastSyncedAt;
    private List<ConnectedRepo> repositories = new ArrayList<>();

    public GithubInstallationDocument() {}

    public GithubInstallationDocument(String organizationId, long installationId, String accountLogin,
                                      String accountType, String avatarUrl, String connectionMode) {
        this.organizationId = organizationId;
        this.installationId = installationId;
        this.accountLogin = accountLogin;
        this.accountType = accountType;
        this.avatarUrl = avatarUrl;
        this.connectionMode = connectionMode;
        this.connectedAt = Instant.now();
        this.lastSyncedAt = Instant.now();
    }

    public static class ConnectedRepo {
        private long repoId;
        private String fullName;
        private String defaultBranch;
        private boolean isPrivate;
        private boolean selected;
        private String language;

        public ConnectedRepo() {}

        public ConnectedRepo(long repoId, String fullName, String defaultBranch,
                             boolean isPrivate, boolean selected, String language) {
            this.repoId = repoId;
            this.fullName = fullName;
            this.defaultBranch = defaultBranch;
            this.isPrivate = isPrivate;
            this.selected = selected;
            this.language = language;
        }

        public long getRepoId() { return repoId; }
        public void setRepoId(long repoId) { this.repoId = repoId; }

        public String getFullName() { return fullName; }
        public void setFullName(String fullName) { this.fullName = fullName; }

        public String getDefaultBranch() { return defaultBranch; }
        public void setDefaultBranch(String defaultBranch) { this.defaultBranch = defaultBranch; }

        public boolean isPrivate() { return isPrivate; }
        public void setPrivate(boolean isPrivate) { this.isPrivate = isPrivate; }

        public boolean isSelected() { return selected; }
        public void setSelected(boolean selected) { this.selected = selected; }

        public String getLanguage() { return language; }
        public void setLanguage(String language) { this.language = language; }
    }

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }

    public String getOrganizationId() { return organizationId; }
    public void setOrganizationId(String organizationId) { this.organizationId = organizationId; }

    public long getInstallationId() { return installationId; }
    public void setInstallationId(long installationId) { this.installationId = installationId; }

    public String getAccountLogin() { return accountLogin; }
    public void setAccountLogin(String accountLogin) { this.accountLogin = accountLogin; }

    public String getAccountType() { return accountType; }
    public void setAccountType(String accountType) { this.accountType = accountType; }

    public String getAvatarUrl() { return avatarUrl; }
    public void setAvatarUrl(String avatarUrl) { this.avatarUrl = avatarUrl; }

    public String getConnectionMode() { return connectionMode; }
    public void setConnectionMode(String connectionMode) { this.connectionMode = connectionMode; }

    public String getOauthAccessToken() { return oauthAccessToken; }
    public void setOauthAccessToken(String oauthAccessToken) { this.oauthAccessToken = oauthAccessToken; }

    public Instant getConnectedAt() { return connectedAt; }
    public void setConnectedAt(Instant connectedAt) { this.connectedAt = connectedAt; }

    public Instant getLastSyncedAt() { return lastSyncedAt; }
    public void setLastSyncedAt(Instant lastSyncedAt) { this.lastSyncedAt = lastSyncedAt; }

    public List<ConnectedRepo> getRepositories() { return repositories; }
    public void setRepositories(List<ConnectedRepo> repositories) { this.repositories = repositories; }
}
