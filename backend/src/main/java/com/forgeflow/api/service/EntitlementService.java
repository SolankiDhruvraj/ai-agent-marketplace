package com.forgeflow.api.service;

import com.forgeflow.api.MarketplaceController;
import com.forgeflow.api.model.UserAccountDocument;
import com.forgeflow.api.repository.UserAccountRepository;
import com.forgeflow.api.repository.UserSubscriptionRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.util.Arrays;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * Enforces subscription and plan-tier authorization before a special-skill
 * worker node can be hired or spun up for an organization.
 */
@Service
public class EntitlementService {

    private static final Map<String, Integer> PLAN_RANKS = Map.of(
            "free", 0,
            "starter", 1,
            "pro", 2,
            "enterprise", 3
    );

    private static final Map<String, String> DEFAULT_SKILL_PLANS = Map.of(
            "bug-fix", "free",
            "dependency-remediation", "pro",
            "test-repair", "pro",
            "pr-review", "enterprise"
    );

    private final UserSubscriptionRepository subscriptionRepository;
    private final UserAccountRepository userAccountRepository;
    private final MarketplaceController marketplaceController;

    @Value("${forgeflow.worker.default-plan:pro}")
    private String defaultPlan = "pro";

    private Set<String> fullAccessUsers = Set.of("dhruvrajsolanki747@gmail.com");

    @Value("${forgeflow.entitlement.full-access-users:dhruvrajsolanki747@gmail.com}")
    public void setFullAccessUsers(String csv) {
        if (csv == null || csv.isBlank()) {
            this.fullAccessUsers = Set.of();
            return;
        }
        this.fullAccessUsers = Arrays.stream(csv.split(","))
                .map(s -> s.trim().toLowerCase(Locale.ROOT))
                .filter(s -> !s.isBlank())
                .collect(Collectors.toSet());
    }

    public boolean isFullAccessUser(String username) {
        return username != null && fullAccessUsers.contains(username.trim().toLowerCase(Locale.ROOT));
    }

    public boolean isFullAccessOrganization(String organizationId) {
        if (organizationId == null || organizationId.isBlank() || fullAccessUsers.isEmpty()) {
            return false;
        }
        String normalizedOrg = organizationId.trim().toLowerCase(Locale.ROOT);
        for (String email : fullAccessUsers) {
            if (normalizedOrg.equals(email) || normalizedOrg.equals(email + "-org")) {
                return true;
            }
        }
        if (userAccountRepository != null) {
            return userAccountRepository.findFirstByOrganizationId(organizationId)
                    .map(u -> isFullAccessUser(u.getUsername()))
                    .orElse(false);
        }
        return false;
    }

    public EntitlementService(UserSubscriptionRepository subscriptionRepository,
                              UserAccountRepository userAccountRepository) {
        this(subscriptionRepository, userAccountRepository, null);
    }

    @Autowired
    public EntitlementService(UserSubscriptionRepository subscriptionRepository,
                              UserAccountRepository userAccountRepository,
                              MarketplaceController marketplaceController) {
        this.subscriptionRepository = subscriptionRepository;
        this.userAccountRepository = userAccountRepository;
        this.marketplaceController = marketplaceController;
    }

    public String resolveOrganizationPlan(String organizationId) {
        if (isFullAccessOrganization(organizationId)) {
            return "enterprise";
        }
        if (userAccountRepository == null || organizationId == null || organizationId.isBlank()) {
            return defaultPlan;
        }
        return userAccountRepository.findFirstByOrganizationId(organizationId)
                .map(UserAccountDocument::getPlan)
                .orElse(defaultPlan);
    }

    public String getRequiredPlanForSkill(String agentSlug) {
        if (agentSlug == null || agentSlug.isBlank()) {
            throw new IllegalArgumentException("Agent skill slug is required.");
        }
        String normalizedSlug = agentSlug.trim().toLowerCase(Locale.ROOT);
        if (marketplaceController != null) {
            return marketplaceController.getAgent(normalizedSlug).requiredPlan();
        }
        String required = DEFAULT_SKILL_PLANS.get(normalizedSlug);
        if (required == null) {
            throw new IllegalArgumentException("Unknown agent skill: " + agentSlug);
        }
        return required;
    }

    public boolean isPlanAllowed(String organizationPlan, String requiredPlan) {
        int orgRank = rankOf(organizationPlan);
        int requiredRank = rankOf(requiredPlan);
        return orgRank >= requiredRank;
    }

    public void assertCanPurchase(String organizationId, String agentSlug) {
        if (isFullAccessOrganization(organizationId)) {
            return;
        }
        String orgPlan = resolveOrganizationPlan(organizationId);
        String requiredPlan = getRequiredPlanForSkill(agentSlug);
        if (!isPlanAllowed(orgPlan, requiredPlan)) {
            throw new PlanUpgradeRequiredException(
                    "Worker skill '" + agentSlug + "' requires the '" + requiredPlan
                            + "' plan or higher (your organization is on '" + orgPlan + "').");
        }
    }

    public void assertCanUseSkill(String organizationId, String agentSlug) {
        if (isFullAccessOrganization(organizationId)) {
            return;
        }
        assertCanPurchase(organizationId, agentSlug);

        boolean subscribed = subscriptionRepository != null
                && subscriptionRepository.existsByOrganizationIdAndAgentSlugAndStatus(
                        organizationId, agentSlug, "ACTIVE");
        if (!subscribed) {
            throw new SubscriptionRequiredException(
                    "You must subscribe to/hire worker skill '" + agentSlug
                            + "' from the marketplace before dispatching tasks to it.");
        }
    }

    public static String normalizePlan(String plan) {
        if (plan == null || plan.isBlank()) {
            return "pro";
        }
        String normalized = plan.trim().toLowerCase(Locale.ROOT);
        return PLAN_RANKS.containsKey(normalized) ? normalized : "pro";
    }

    private int rankOf(String plan) {
        if (plan == null || plan.isBlank()) {
            return PLAN_RANKS.getOrDefault(defaultPlan.toLowerCase(Locale.ROOT), 0);
        }
        return PLAN_RANKS.getOrDefault(plan.trim().toLowerCase(Locale.ROOT), 0);
    }

    public static class PlanUpgradeRequiredException extends RuntimeException {
        public PlanUpgradeRequiredException(String message) { super(message); }
    }

    public static class SubscriptionRequiredException extends RuntimeException {
        public SubscriptionRequiredException(String message) { super(message); }
    }
}
