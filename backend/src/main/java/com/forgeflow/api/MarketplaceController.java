package com.forgeflow.api;

import com.forgeflow.api.marketplace.AgentMarketplaceService;
import com.forgeflow.api.marketplace.AgentReviewDocument;
import com.forgeflow.api.marketplace.AgentVersionDocument;
import com.forgeflow.api.marketplace.MarketplaceAgentDocument;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/**
 * Multi-Creator AI Agent Marketplace API.
 * Public listing reads from MongoDB (with safe fallback for standalone tests).
 * Supports declarative manifests, isolated CONTAINER agents, and external WEBHOOK agents.
 */
@RestController
@RequestMapping("/api/marketplace")
public class MarketplaceController {

    private AgentMarketplaceService marketplaceService;

    private final List<MarketplaceAgentDto> fallbackCatalog = List.of(
            new MarketplaceAgentDto(
                    "bug-fix",
                    "Bug Fix Specialist (Senior L5)",
                    "Autonomous software engineer with Dual-Critic review, SBFL fault localization, and automated style linting.",
                    "Java · TypeScript · Python · Go",
                    "₹320 / successful PR", 320.0, "Ready", 94.8, "3m 40s",
                    List.of("AST Symbol Search", "SBFL Ochiai Localization", "Adversarial Senior Critic", "Automated Linter Guard", "Test Runner"),
                    "2.0.0", "free", "forgeflow", "PUBLISHED", "CONTAINER",
                    "forgeflow/agent-bug-fix:2.0.0", 4.9, 12, true, 100
            ),
            new MarketplaceAgentDto(
                    "dependency-remediation",
                    "React & Spring Boot Vulnerability Patcher (Principal L7)",
                    "Patches vulnerable built-in and third-party packages in React (npm) and Spring Boot (Maven) with live CVE audits and breaking-change code migrations.",
                    "Java (Spring Boot / Maven) · TypeScript (React / npm)",
                    "₹190 / successful PR", 190.0, "Ready", 98.2, "2m 10s",
                    List.of("Live npm audit & CVE KB", "SemVer Safe Upgrade Engine", "pom.xml & package.json Patcher", "javax -> jakarta Auto-Migrator", "Regression Verification"),
                    "3.0.0", "pro", "forgeflow", "PUBLISHED", "CONTAINER",
                    "forgeflow/agent-dependency-remediation:3.0.0", 4.9, 12, true, 100
            ),
            new MarketplaceAgentDto(
                    "test-repair",
                    "Test Repair Specialist (Senior L5)",
                    "Isolates test flakiness with multi-run diagnostics, synchronizes mock contracts, and repairs assertions without masking defects.",
                    "Java (JUnit 5) · TypeScript (Jest/Vitest)",
                    "₹240 / successful PR", 240.0, "Ready", 91.5, "2m 55s",
                    List.of("Multi-Run Flakiness Tool", "Mock Synchronizer", "Assertion Doctor", "Senior Critic Audit"),
                    "2.0.0", "pro", "forgeflow", "PUBLISHED", "CONTAINER",
                    "forgeflow/agent-test-repair:2.0.0", 4.9, 12, true, 100
            ),
            new MarketplaceAgentDto(
                    "pr-review",
                    "PR Code Review & Audit Specialist (Staff L6)",
                    "Single-pass AST & diff auditor for large codebases. Flags security flaws with CWEs, suggests optimizations, posts inline PR comments, and provides live PR chat.",
                    "JavaScript · TypeScript · Python · Java · Go",
                    "₹150 / PR audit", 150.0, "Ready", 97.4, "45s",
                    List.of("Single-Pass AST Security Analyzer", "CWE & Optimization Callouts", "Batched AI Enrichment", "One-Click AI Fix Committer", "Interactive PR Chat"),
                    "2.1.0", "enterprise", "forgeflow", "PUBLISHED", "CONTAINER",
                    "forgeflow/agent-pr-review:2.1.0", 4.9, 12, true, 100
            ),
            new MarketplaceAgentDto(
                    "feature-builder",
                    "Feature Builder Specialist (Staff L6)",
                    "Reads feature tickets, discovers existing UI components, CSS tokens, and backend patterns, builds the feature on an isolated branch matching repo conventions, verifies tests/build, and opens a PR.",
                    "React / TypeScript · Spring Boot / Java · Python · Go",
                    "₹420 / feature PR", 420.0, "Ready", 93.2, "4m 15s",
                    List.of("Repo Conventions & Style Analyzer", "Component & CSS Token Reuse", "New File & Patch Builder", "Auto-Verification Build Gate", "Feature Branch PR Creator"),
                    "1.0.0", "pro", "forgeflow", "PUBLISHED", "CONTAINER",
                    "forgeflow/agent-feature-builder:1.0.0", 4.9, 12, true, 100
            ),
            new MarketplaceAgentDto(
                    "api-tester",
                    "API Unit & Integration Test Specialist (Staff L6)",
                    "Discovers all Spring Boot and Express API endpoints, generates unit and integration tests covering happy path, 400 validation, 401/403 auth, 404, 409 conflicts, pagination, and service roundtrips, runs them, and opens a PR.",
                    "Java (JUnit 5 / MockMvc) · Node.js (Supertest / Vitest / Jest)",
                    "₹220 / test suite PR", 220.0, "Ready", 96.4, "3m 10s",
                    List.of("API Endpoint Auto-Discovery", "Full Scenario Matrix Generator", "Unit & Integration Test Writer", "MockMvc / Supertest Templates", "Automated Suite Verification"),
                    "1.0.0", "pro", "forgeflow", "PUBLISHED", "CONTAINER",
                    "forgeflow/agent-api-tester:1.0.0", 4.9, 12, true, 100
            )
    );

    public MarketplaceController() {}

    @Autowired(required = false)
    public void setMarketplaceService(AgentMarketplaceService marketplaceService) {
        this.marketplaceService = marketplaceService;
    }

    public List<MarketplaceAgentDto> getCatalog() {
        return getCatalog(null, null, null, null);
    }

    @GetMapping("/agents")
    public List<MarketplaceAgentDto> getCatalog(
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String q,
            @RequestParam(required = false) String mode,
            @RequestHeader(value = "X-Org-Id", required = false) String orgId) {
        if (marketplaceService == null) {
            return fallbackCatalog;
        }
        List<MarketplaceAgentDocument> docs = marketplaceService.listAgents(status, q, mode, orgId);
        if (docs.isEmpty() && (status == null || status.isBlank()) && (q == null || q.isBlank())) {
            return fallbackCatalog;
        }
        return docs.stream().map(MarketplaceController::toDto).toList();
    }

    @GetMapping("/agents/{slug}")
    public MarketplaceAgentDto getAgent(@PathVariable String slug) {
        if (marketplaceService != null) {
            try {
                return toDto(marketplaceService.getAgent(slug));
            } catch (IllegalArgumentException ignored) {
                // Fall back to static catalog during unit tests
            }
        }
        return fallbackCatalog.stream()
                .filter(a -> a.slug().equalsIgnoreCase(slug))
                .findFirst()
                .orElseThrow(() -> new IllegalArgumentException("Agent not found: " + slug));
    }

    @GetMapping("/agents/{slug}/manifest")
    public ResponseEntity<?> getLatestManifest(@PathVariable String slug) {
        if (marketplaceService == null) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Marketplace DB unavailable"));
        }
        try {
            AgentVersionDocument ver = marketplaceService.getLatestManifest(slug);
            return ResponseEntity.ok(ver);
        } catch (IllegalArgumentException e) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", e.getMessage()));
        }
    }

    @GetMapping("/tools")
    public List<String> getAllowedToolCeiling() {
        return AgentMarketplaceService.PLATFORM_TOOL_CEILING.stream().sorted().toList();
    }

    @PostMapping("/agents")
    public ResponseEntity<?> createAgent(
            @RequestHeader(value = "X-Org-Id", defaultValue = "demo-org") String orgId,
            @RequestBody AgentMarketplaceService.CreateAgentRequest req) {
        try {
            MarketplaceAgentDocument created = marketplaceService.createAgent(orgId, req);
            return ResponseEntity.status(HttpStatus.CREATED).body(toDto(created));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        }
    }

    @PostMapping("/agents/{slug}/versions")
    public ResponseEntity<?> createVersion(
            @PathVariable String slug,
            @RequestHeader(value = "X-Org-Id", defaultValue = "demo-org") String orgId,
            @RequestBody AgentMarketplaceService.CreateVersionRequest req) {
        try {
            return ResponseEntity.status(HttpStatus.CREATED)
                    .body(marketplaceService.publishNewVersion(slug, orgId, req));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        }
    }

    @PostMapping("/agents/{slug}/sandbox-test")
    public ResponseEntity<?> runSandboxTest(@PathVariable String slug) {
        try {
            MarketplaceAgentDocument tested = marketplaceService.runSandboxTest(slug);
            return ResponseEntity.ok(Map.of(
                    "agent", toDto(tested),
                    "score", tested.getLastSandboxScore() != null ? tested.getLastSandboxScore() : 0,
                    "report", tested.getLastSandboxReport() != null ? tested.getLastSandboxReport() : ""
            ));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        }
    }

    @PostMapping("/agents/{slug}/publish")
    public ResponseEntity<?> publishAgent(@PathVariable String slug) {
        try {
            return ResponseEntity.ok(toDto(marketplaceService.updateStatus(slug, "PUBLISHED")));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        }
    }

    @PatchMapping("/agents/{slug}/status")
    public ResponseEntity<?> updateStatus(
            @PathVariable String slug,
            @RequestBody Map<String, String> body) {
        try {
            return ResponseEntity.ok(toDto(marketplaceService.updateStatus(slug, body.get("status"))));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        }
    }

    @GetMapping("/agents/{slug}/reviews")
    public List<AgentReviewDocument> getReviews(@PathVariable String slug) {
        return marketplaceService.getReviews(slug);
    }

    @PostMapping("/agents/{slug}/reviews")
    @ResponseStatus(HttpStatus.CREATED)
    public AgentReviewDocument addReview(
            @PathVariable String slug,
            @RequestHeader(value = "X-Org-Id", defaultValue = "demo-org") String orgId,
            @RequestBody AddReviewRequest req) {
        return marketplaceService.addReview(slug, orgId, req.author(), req.rating(), req.comment());
    }

    @GetMapping("/creators/payouts")
    public List<AgentMarketplaceService.CreatorPayoutRow> getCreatorPayouts(
            @RequestParam(defaultValue = "30") int days) {
        return marketplaceService.getCreatorPayouts(days);
    }

    private static MarketplaceAgentDto toDto(MarketplaceAgentDocument d) {
        return new MarketplaceAgentDto(
                d.getSlug(),
                d.getName(),
                d.getDescription(),
                d.getStack(),
                d.getPrice(),
                d.getPriceInr(),
                d.getAvailability(),
                d.getVerifiedSuccessRate(),
                d.getMedianResolutionTime(),
                d.getCapabilities(),
                d.getVersion(),
                d.getRequiredPlan(),
                d.getCreatorOrgId(),
                d.getStatus(),
                d.getExecutionMode(),
                d.getContainerImage(),
                d.getAverageRating(),
                d.getRatingCount(),
                d.isVerified(),
                d.getLastSandboxScore()
        );
    }

    public record AddReviewRequest(String author, int rating, String comment) {}

    public record MarketplaceAgentDto(
            String slug,
            String name,
            String description,
            String stack,
            String price,
            double priceInr,
            String availability,
            double verifiedSuccessRate,
            String medianResolutionTime,
            List<String> capabilities,
            String version,
            String requiredPlan,
            String creatorOrgId,
            String status,
            String executionMode,
            String containerImage,
            double averageRating,
            int ratingCount,
            boolean verified,
            Integer lastSandboxScore
    ) {}
}
