package com.forgeflow.api;

import com.forgeflow.api.model.GithubInstallationDocument;
import com.forgeflow.api.model.GithubInstallationDocument.ConnectedRepo;
import com.forgeflow.api.model.RepoAgentRuleDocument;
import com.forgeflow.api.service.GithubOnboardingService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/**
 * 1-Click OAuth GitHub App Onboarding, Repo Selector & Per-Repo Agent Assignment Rules API.
 */
@RestController
@RequestMapping("/api/github")
public class GithubOnboardingController {

    private final GithubOnboardingService onboardingService;

    public GithubOnboardingController(GithubOnboardingService onboardingService) {
        this.onboardingService = onboardingService;
    }

    @GetMapping("/config")
    public Map<String, Object> getConfig() {
        return onboardingService.getConfigSummary();
    }

    @GetMapping("/install-url")
    public Map<String, String> getInstallUrl(
            @RequestHeader(value = "X-Org-Id", defaultValue = "demo-org") String orgId,
            @RequestParam(value = "redirectUri", required = false) String redirectUri) {
        return Map.of("installUrl", onboardingService.buildInstallUrl(orgId, redirectUri));
    }

    @PostMapping("/callback")
    public GithubInstallationDocument completeCallback(
            @RequestHeader(value = "X-Org-Id", defaultValue = "demo-org") String orgId,
            @RequestBody OAuthCallbackRequest req) {
        String resolvedOrg = (req.state() != null && !req.state().isBlank()) ? req.state() : orgId;
        return onboardingService.completeOAuthCallback(resolvedOrg, req.code(), req.installationId(), req.setupAction());
    }

    @GetMapping("/installations")
    public List<GithubInstallationDocument> listInstallations(
            @RequestHeader(value = "X-Org-Id", defaultValue = "demo-org") String orgId) {
        return onboardingService.listInstallations(orgId);
    }

    @DeleteMapping("/installations/{installationId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void disconnectInstallation(
            @RequestHeader(value = "X-Org-Id", defaultValue = "demo-org") String orgId,
            @PathVariable long installationId) {
        onboardingService.disconnectInstallation(orgId, installationId);
    }

    @PostMapping("/installations/{installationId}/repos/sync")
    public GithubInstallationDocument syncRepos(
            @RequestHeader(value = "X-Org-Id", defaultValue = "demo-org") String orgId,
            @PathVariable long installationId) {
        return onboardingService.syncRepositories(orgId, installationId);
    }

    @PutMapping("/installations/{installationId}/repos")
    public GithubInstallationDocument updateSelectedRepos(
            @RequestHeader(value = "X-Org-Id", defaultValue = "demo-org") String orgId,
            @PathVariable long installationId,
            @RequestBody UpdateSelectedReposRequest req) {
        return onboardingService.updateSelectedRepos(orgId, installationId, req.selectedRepos());
    }

    @GetMapping("/repos")
    public List<ConnectedRepo> listSelectedRepos(
            @RequestHeader(value = "X-Org-Id", defaultValue = "demo-org") String orgId) {
        return onboardingService.listSelectedRepositories(orgId);
    }

    // ── Per-Repo Agent Assignment Rules ───────────────────────────────────────

    @GetMapping("/rules")
    public List<RepoAgentRuleDocument> listRules(
            @RequestHeader(value = "X-Org-Id", defaultValue = "demo-org") String orgId) {
        return onboardingService.listRules(orgId);
    }

    @PostMapping("/rules")
    @ResponseStatus(HttpStatus.CREATED)
    public RepoAgentRuleDocument createRule(
            @RequestHeader(value = "X-Org-Id", defaultValue = "demo-org") String orgId,
            @Valid @RequestBody CreateRuleRequest req) {
        return onboardingService.createRule(
                orgId,
                req.repository(),
                req.eventType(),
                req.matchValue(),
                req.agentSlug(),
                req.enabled() == null || req.enabled(),
                req.autoRun() == null || req.autoRun()
        );
    }

    @PatchMapping("/rules/{ruleId}")
    public RepoAgentRuleDocument updateRule(
            @RequestHeader(value = "X-Org-Id", defaultValue = "demo-org") String orgId,
            @PathVariable String ruleId,
            @RequestBody UpdateRuleRequest req) {
        return onboardingService.updateRule(orgId, ruleId, req.enabled(), req.autoRun(), req.matchValue(), req.agentSlug());
    }

    @DeleteMapping("/rules/{ruleId}")
    public ResponseEntity<Void> deleteRule(
            @RequestHeader(value = "X-Org-Id", defaultValue = "demo-org") String orgId,
            @PathVariable String ruleId) {
        onboardingService.deleteRule(orgId, ruleId);
        return ResponseEntity.noContent().build();
    }

    public record OAuthCallbackRequest(String code, Long installationId, String setupAction, String state) {}
    public record UpdateSelectedReposRequest(List<String> selectedRepos) {}
    public record CreateRuleRequest(
            String repository,
            @NotBlank String eventType,
            String matchValue,
            @NotBlank String agentSlug,
            Boolean enabled,
            Boolean autoRun
    ) {}
    public record UpdateRuleRequest(Boolean enabled, Boolean autoRun, String matchValue, String agentSlug) {}
}
