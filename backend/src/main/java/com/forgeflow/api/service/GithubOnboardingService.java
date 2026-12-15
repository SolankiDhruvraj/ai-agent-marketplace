package com.forgeflow.api.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.forgeflow.api.MarketplaceController;
import com.forgeflow.api.model.GithubInstallationDocument;
import com.forgeflow.api.model.GithubInstallationDocument.ConnectedRepo;
import com.forgeflow.api.model.RepoAgentRuleDocument;
import com.forgeflow.api.repository.GithubInstallationRepository;
import com.forgeflow.api.repository.RepoAgentRuleRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;

import java.time.Instant;
import java.util.*;

/**
 * Handles 1-click OAuth GitHub App installation onboarding, repository selection,
 * and per-repository agent assignment rules.
 */
@Service
public class GithubOnboardingService {

    private static final Logger log = LoggerFactory.getLogger(GithubOnboardingService.class);

    private final GithubInstallationRepository installationRepository;
    private final RepoAgentRuleRepository ruleRepository;
    private final MarketplaceController marketplaceController;
    private final ObjectMapper objectMapper;
    private final RestClient restClient;

    private final String appSlug;
    private final String clientId;
    private final String clientSecret;
    private final String frontendUrl;
    private final String patToken;

    public GithubOnboardingService(
            GithubInstallationRepository installationRepository,
            RepoAgentRuleRepository ruleRepository,
            MarketplaceController marketplaceController,
            ObjectMapper objectMapper,
            String appSlug,
            String clientId,
            String clientSecret,
            String frontendUrl) {
        this(installationRepository, ruleRepository, marketplaceController, objectMapper,
                appSlug, clientId, clientSecret, frontendUrl, "");
    }

    @Autowired
    public GithubOnboardingService(
            GithubInstallationRepository installationRepository,
            RepoAgentRuleRepository ruleRepository,
            MarketplaceController marketplaceController,
            ObjectMapper objectMapper,
            @Value("${forgeflow.github.app-slug:}") String appSlug,
            @Value("${forgeflow.github.client-id:}") String clientId,
            @Value("${forgeflow.github.client-secret:}") String clientSecret,
            @Value("${forgeflow.github.frontend-url:http://localhost:5173}") String frontendUrl,
            @Value("${forgeflow.github.token:}") String patToken) {
        this.installationRepository = installationRepository;
        this.ruleRepository = ruleRepository;
        this.marketplaceController = marketplaceController;
        this.objectMapper = objectMapper;
        this.restClient = RestClient.create();
        this.appSlug = appSlug != null ? appSlug.trim() : "";
        this.clientId = clientId != null ? clientId.trim() : "";
        this.clientSecret = clientSecret != null ? clientSecret.trim() : "";
        this.frontendUrl = frontendUrl != null ? frontendUrl.trim() : "http://localhost:5173";
        this.patToken = patToken != null ? patToken.trim() : "";
        log.info("GitHub onboarding initialized (oauthConfigured={}, patConfigured={})",
                isOAuthConfigured(), !this.patToken.isBlank());
    }

    public boolean isOAuthConfigured() {
        return !appSlug.isBlank() && !clientId.isBlank() && !clientSecret.isBlank();
    }

    public Map<String, Object> getConfigSummary() {
        return Map.of(
                "oauthConfigured", isOAuthConfigured(),
                "tokenConfigured", !patToken.isBlank(),
                "appSlug", appSlug,
                "mode", isOAuthConfigured() ? "github-oauth" : (!patToken.isBlank() ? "github-pat" : "sandbox-oauth"),
                "frontendUrl", frontendUrl
        );
    }

    public String buildInstallUrl(String orgId, String customRedirect) {
        String state = orgId != null && !orgId.isBlank() ? orgId : "demo-org";
        if (isOAuthConfigured()) {
            return "https://github.com/apps/" + appSlug + "/installations/new?state=" + state;
        }
        String base = (customRedirect != null && !customRedirect.isBlank()) ? customRedirect : frontendUrl;
        String separator = base.contains("?") ? "&" : "?";
        long demoInstallId = Math.abs((long) state.hashCode()) % 900000L + 100000L;
        return base + separator + "installation_id=" + demoInstallId + "&setup_action=install&code=demo_oauth_code&state=" + state;
    }

    /**
     * Completes the GitHub App installation callback, exchanges the OAuth code when configured,
     * fetches accessible repositories, and persists the installation.
     */
    public GithubInstallationDocument completeOAuthCallback(String orgId, String code, Long installationId, String setupAction) {
        long resolvedInstallId = installationId != null ? installationId : (Math.abs((long) orgId.hashCode()) % 900000L + 100000L);
        String accessToken = null;
        String accountLogin = orgId;
        String accountType = "Organization";
        String avatarUrl = "https://github.com/identicons/" + orgId + ".png";
        String mode = "demo";
        List<ConnectedRepo> repos = new ArrayList<>();

        if (isOAuthConfigured() && code != null && !code.isBlank() && !"demo_oauth_code".equals(code)) {
            accessToken = exchangeOAuthCode(code);
            if (accessToken != null && !accessToken.isBlank()) {
                mode = "oauth";
                JsonNode userNode = fetchGithubUser(accessToken);
                if (userNode != null) {
                    accountLogin = userNode.path("login").asText(orgId);
                    accountType = userNode.path("type").asText("Organization");
                    avatarUrl = userNode.path("avatar_url").asText(avatarUrl);
                }
                repos = fetchInstallationRepositories(accessToken, resolvedInstallId);
            }
        }

        if (repos.isEmpty() && !patToken.isBlank()) {
            JsonNode userNode = fetchGithubUser(patToken);
            if (userNode != null) {
                accountLogin = userNode.path("login").asText(orgId);
                accountType = userNode.path("type").asText("User");
                avatarUrl = userNode.path("avatar_url").asText(avatarUrl);
            }
            List<ConnectedRepo> patRepos = fetchUserRepositories(patToken);
            if (!patRepos.isEmpty()) {
                repos = patRepos;
                mode = "pat";
            }
        }

        if (repos.isEmpty()) {
            repos = defaultDemoRepos(accountLogin);
        }

        var existing = installationRepository.findByOrganizationIdAndInstallationId(orgId, resolvedInstallId);
        GithubInstallationDocument doc = existing.orElseGet(GithubInstallationDocument::new);
        if (doc.getConnectedAt() == null) {
            doc.setOrganizationId(orgId);
            doc.setInstallationId(resolvedInstallId);
            doc.setConnectedAt(Instant.now());
        }

        doc.setAccountLogin(accountLogin);
        doc.setAccountType(accountType);
        doc.setAvatarUrl(avatarUrl);
        doc.setConnectionMode(mode);
        if (accessToken != null) {
            doc.setOauthAccessToken(accessToken);
        }
        doc.setLastSyncedAt(Instant.now());

        // Preserve selection flags for existing repos
        Map<String, Boolean> prevSelected = new HashMap<>();
        for (ConnectedRepo r : doc.getRepositories()) {
            prevSelected.put(r.getFullName(), r.isSelected());
        }
        for (ConnectedRepo r : repos) {
            if (prevSelected.containsKey(r.getFullName())) {
                r.setSelected(prevSelected.get(r.getFullName()));
            }
        }
        doc.setRepositories(repos);

        GithubInstallationDocument saved;
        try {
            saved = installationRepository.save(doc);
        } catch (DuplicateKeyException dupEx) {
            // Concurrent OAuth callback (e.g. React StrictMode double-invoke): update the existing record idempotently
            GithubInstallationDocument existingDoc = installationRepository
                    .findByOrganizationIdAndInstallationId(orgId, resolvedInstallId)
                    .orElseThrow(() -> dupEx);
            existingDoc.setAccountLogin(accountLogin);
            existingDoc.setAccountType(accountType);
            existingDoc.setAvatarUrl(avatarUrl);
            existingDoc.setConnectionMode(mode);
            if (accessToken != null) {
                existingDoc.setOauthAccessToken(accessToken);
            }
            existingDoc.setLastSyncedAt(Instant.now());
            saved = installationRepository.save(existingDoc);
        }

        // Seed starter Dependabot rule if this org has no rules yet
        if (ruleRepository.findByOrganizationIdOrderByCreatedAtDesc(orgId).isEmpty() && !repos.isEmpty()) {
            String primaryRepo = repos.get(0).getFullName();
            ruleRepository.save(new RepoAgentRuleDocument(
                    orgId,
                    primaryRepo,
                    "dependabot_alert",
                    "critical,high",
                    "dependency-remediation",
                    resolveAgentName("dependency-remediation"),
                    true,
                    true
            ));
        }

        log.info("GitHub App installation {} connected for org={} (mode={}, repos={})",
                resolvedInstallId, orgId, mode, repos.size());
        return saved;
    }

    public List<GithubInstallationDocument> listInstallations(String orgId) {
        return installationRepository.findByOrganizationIdOrderByConnectedAtDesc(orgId);
    }

    public void disconnectInstallation(String orgId, long installationId) {
        installationRepository.findByOrganizationIdAndInstallationId(orgId, installationId)
                .ifPresent(installationRepository::delete);
    }

    public GithubInstallationDocument updateSelectedRepos(String orgId, long installationId, List<String> selectedFullNames) {
        GithubInstallationDocument doc = installationRepository
                .findByOrganizationIdAndInstallationId(orgId, installationId)
                .orElseThrow(() -> new IllegalArgumentException("Installation not found: " + installationId));

        Set<String> selectedSet = selectedFullNames != null ? new HashSet<>(selectedFullNames) : Set.of();
        for (ConnectedRepo repo : doc.getRepositories()) {
            repo.setSelected(selectedSet.contains(repo.getFullName()));
        }
        doc.setLastSyncedAt(Instant.now());
        return installationRepository.save(doc);
    }

    public GithubInstallationDocument syncRepositories(String orgId, long installationId) {
        GithubInstallationDocument doc = installationRepository
                .findByOrganizationIdAndInstallationId(orgId, installationId)
                .orElseThrow(() -> new IllegalArgumentException("Installation not found: " + installationId));

        List<ConnectedRepo> refreshed = List.of();
        if ("oauth".equals(doc.getConnectionMode()) && doc.getOauthAccessToken() != null && !doc.getOauthAccessToken().isBlank()) {
            refreshed = fetchInstallationRepositories(doc.getOauthAccessToken(), installationId);
        } else if (!patToken.isBlank()) {
            refreshed = fetchUserRepositories(patToken);
            if (!refreshed.isEmpty()) {
                doc.setConnectionMode("pat");
            }
        }
        if (refreshed.isEmpty()) {
            refreshed = defaultDemoRepos(doc.getAccountLogin());
        }

        Map<String, Boolean> prevSelected = new HashMap<>();
        for (ConnectedRepo r : doc.getRepositories()) {
            prevSelected.put(r.getFullName(), r.isSelected());
        }
        for (ConnectedRepo r : refreshed) {
            if (prevSelected.containsKey(r.getFullName())) {
                r.setSelected(prevSelected.get(r.getFullName()));
            }
        }
        doc.setRepositories(refreshed);
        doc.setLastSyncedAt(Instant.now());
        return installationRepository.save(doc);
    }

    public List<ConnectedRepo> listSelectedRepositories(String orgId) {
        return listInstallations(orgId).stream()
                .flatMap(inst -> inst.getRepositories().stream())
                .filter(ConnectedRepo::isSelected)
                .toList();
    }

    // ── Per-Repo Agent Assignment Rules ───────────────────────────────────────

    public List<RepoAgentRuleDocument> listRules(String orgId) {
        return ruleRepository.findByOrganizationIdOrderByCreatedAtDesc(orgId);
    }

    public RepoAgentRuleDocument createRule(String orgId, String repository, String eventType,
                                            String matchValue, String agentSlug, boolean enabled, boolean autoRun) {
        String resolvedName = resolveAgentName(agentSlug);
        String normalizedRepo = (repository == null || repository.isBlank()) ? "*" : repository.trim();
        String normalizedEvent = (eventType == null || eventType.isBlank()) ? "issues.labeled" : eventType.trim();
        String normalizedMatch = (matchValue == null || matchValue.isBlank()) ? "*" : matchValue.trim();

        RepoAgentRuleDocument rule = new RepoAgentRuleDocument(
                orgId, normalizedRepo, normalizedEvent, normalizedMatch,
                agentSlug, resolvedName, enabled, autoRun
        );
        return ruleRepository.save(rule);
    }

    public RepoAgentRuleDocument updateRule(String orgId, String ruleId, Boolean enabled, Boolean autoRun,
                                            String matchValue, String agentSlug) {
        RepoAgentRuleDocument rule = ruleRepository.findById(ruleId)
                .filter(r -> orgId.equals(r.getOrganizationId()))
                .orElseThrow(() -> new IllegalArgumentException("Rule not found: " + ruleId));

        if (enabled != null) rule.setEnabled(enabled);
        if (autoRun != null) rule.setAutoRun(autoRun);
        if (matchValue != null && !matchValue.isBlank()) rule.setMatchValue(matchValue.trim());
        if (agentSlug != null && !agentSlug.isBlank()) {
            rule.setAgentSlug(agentSlug.trim());
            rule.setAgentName(resolveAgentName(agentSlug.trim()));
        }
        rule.setUpdatedAt(Instant.now());
        return ruleRepository.save(rule);
    }

    public void deleteRule(String orgId, String ruleId) {
        ruleRepository.deleteByOrganizationIdAndId(orgId, ruleId);
    }

    /**
     * Evaluates per-repo assignment rules for an incoming webhook event.
     * Exact repository rules take precedence; wildcard "*" rules are also checked.
     */
    public List<RepoAgentRuleDocument> findMatchingRules(String orgId, String repository, String eventType, String candidateValue) {
        List<RepoAgentRuleDocument> candidates = new ArrayList<>();
        if (orgId != null && !orgId.isBlank()) {
            candidates.addAll(ruleRepository.findByOrganizationIdAndRepositoryAndEnabledTrue(orgId, repository));
            candidates.addAll(ruleRepository.findByOrganizationIdAndRepositoryAndEnabledTrue(orgId, "*"));
        } else {
            candidates.addAll(ruleRepository.findByRepositoryAndEnabledTrue(repository));
        }

        String normalizedCandidate = candidateValue == null ? "" : candidateValue.toLowerCase().trim();
        return candidates.stream()
                .filter(r -> r.getEventType().equalsIgnoreCase(eventType))
                .filter(r -> matchesPattern(r.getMatchValue(), normalizedCandidate))
                .toList();
    }

    static boolean matchesPattern(String matchValue, String normalizedCandidate) {
        if (matchValue == null || matchValue.isBlank() || "*".equals(matchValue.trim())) {
            return true;
        }
        String[] tokens = matchValue.toLowerCase().split(",");
        for (String token : tokens) {
            String trimmed = token.trim();
            if (trimmed.equals("*") || (!normalizedCandidate.isEmpty() && trimmed.equals(normalizedCandidate))) {
                return true;
            }
        }
        return false;
    }

    private String resolveAgentName(String slug) {
        try {
            return marketplaceController.getAgent(slug).name();
        } catch (Exception e) {
            return slug;
        }
    }

    // ── GitHub REST helpers ───────────────────────────────────────────────────

    private String exchangeOAuthCode(String code) {
        try {
            String response = restClient.post()
                    .uri("https://github.com/login/oauth/access_token")
                    .contentType(MediaType.APPLICATION_JSON)
                    .header("Accept", "application/json")
                    .body(Map.of(
                            "client_id", clientId,
                            "client_secret", clientSecret,
                            "code", code
                    ))
                    .retrieve()
                    .body(String.class);
            JsonNode node = objectMapper.readTree(response);
            return node.path("access_token").asText(null);
        } catch (Exception e) {
            log.warn("GitHub OAuth token exchange failed, falling back to demo mode: {}", e.getMessage());
            return null;
        }
    }

    private JsonNode fetchGithubUser(String token) {
        try {
            String body = restClient.get()
                    .uri("https://api.github.com/user")
                    .header("Authorization", "Bearer " + token)
                    .header("Accept", "application/vnd.github+json")
                    .header("User-Agent", "Forgeflow-Control-Plane")
                    .retrieve()
                    .body(String.class);
            return objectMapper.readTree(body);
        } catch (Exception e) {
            log.warn("Failed to fetch GitHub user profile: {}", e.getMessage());
            return null;
        }
    }

    private List<ConnectedRepo> fetchInstallationRepositories(String token, long installationId) {
        try {
            String body = restClient.get()
                    .uri("https://api.github.com/user/installations/" + installationId + "/repositories?per_page=100")
                    .header("Authorization", "Bearer " + token)
                    .header("Accept", "application/vnd.github+json")
                    .header("User-Agent", "Forgeflow-Control-Plane")
                    .retrieve()
                    .body(String.class);
            JsonNode root = objectMapper.readTree(body);
            return parseRepoList(root.path("repositories"));
        } catch (Exception e) {
            log.warn("Failed to fetch installation repos for installationId={}: {}", installationId, e.getMessage());
            return List.of();
        }
    }

    private List<ConnectedRepo> fetchUserRepositories(String token) {
        try {
            String body = restClient.get()
                    .uri("https://api.github.com/user/repos?per_page=100&sort=updated")
                    .header("Authorization", "Bearer " + token)
                    .header("Accept", "application/vnd.github+json")
                    .header("User-Agent", "Forgeflow-Control-Plane")
                    .retrieve()
                    .body(String.class);
            JsonNode root = objectMapper.readTree(body);
            return parseRepoList(root);
        } catch (Exception e) {
            log.warn("Failed to fetch GitHub user repos via token: {}", e.getMessage());
            return List.of();
        }
    }

    private List<ConnectedRepo> parseRepoList(JsonNode reposNode) {
        List<ConnectedRepo> result = new ArrayList<>();
        if (reposNode != null && reposNode.isArray()) {
            for (JsonNode r : reposNode) {
                result.add(new ConnectedRepo(
                        r.path("id").asLong(),
                        r.path("full_name").asText(),
                        r.path("default_branch").asText("main"),
                        r.path("private").asBoolean(false),
                        true,
                        r.path("language").asText("Unknown")
                ));
            }
        }
        return result;
    }

    private List<ConnectedRepo> defaultDemoRepos(String owner) {
        String orgPrefix = (owner == null || owner.isBlank()) ? "acme-payments" : owner;
        return new ArrayList<>(List.of(
                new ConnectedRepo(101001L, orgPrefix + "/checkout-service", "main", true, true, "Java"),
                new ConnectedRepo(101002L, orgPrefix + "/payments-ledger", "main", true, true, "TypeScript"),
                new ConnectedRepo(101003L, orgPrefix + "/merchant-dashboard", "main", false, false, "TypeScript"),
                new ConnectedRepo(101004L, orgPrefix + "/fraud-ml-worker", "main", true, false, "Python")
        ));
    }
}
