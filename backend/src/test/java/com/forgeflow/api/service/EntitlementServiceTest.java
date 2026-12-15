package com.forgeflow.api.service;

import com.forgeflow.api.MarketplaceController;
import com.forgeflow.api.model.UserAccountDocument;
import com.forgeflow.api.repository.UserAccountRepository;
import com.forgeflow.api.repository.UserSubscriptionRepository;
import com.forgeflow.api.service.EntitlementService.PlanUpgradeRequiredException;
import com.forgeflow.api.service.EntitlementService.SubscriptionRequiredException;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertThrows;

class EntitlementServiceTest {

    private EntitlementService createService(Map<String, String> orgPlans, Map<String, Boolean> activeSubs) {
        UserAccountRepository accountRepo = (UserAccountRepository) Proxy.newProxyInstance(
                UserAccountRepository.class.getClassLoader(),
                new Class[]{UserAccountRepository.class},
                (proxy, method, args) -> {
                    if ("findFirstByOrganizationId".equals(method.getName())) {
                        String orgId = (String) args[0];
                        String plan = orgPlans.get(orgId);
                        if (plan == null) return Optional.empty();
                        UserAccountDocument doc = new UserAccountDocument("user", "hash", orgId, "ROLE_USER");
                        doc.setPlan(plan);
                        return Optional.of(doc);
                    }
                    return null;
                }
        );

        UserSubscriptionRepository subRepo = (UserSubscriptionRepository) Proxy.newProxyInstance(
                UserSubscriptionRepository.class.getClassLoader(),
                new Class[]{UserSubscriptionRepository.class},
                (proxy, method, args) -> {
                    if ("existsByOrganizationIdAndAgentSlugAndStatus".equals(method.getName())) {
                        String key = args[0] + ":" + args[1] + ":" + args[2];
                        return activeSubs.getOrDefault(key, false);
                    }
                    return false;
                }
        );

        return new EntitlementService(subRepo, accountRepo, new MarketplaceController());
    }

    @Test
    void freePlanCannotPurchaseOrUseProOrEnterpriseSkills() {
        EntitlementService service = createService(
                Map.of("org-free", "free"),
                Map.of("org-free:dependency-remediation:ACTIVE", true)
        );

        assertDoesNotThrow(() -> service.assertCanPurchase("org-free", "bug-fix"));
        assertThrows(PlanUpgradeRequiredException.class,
                () -> service.assertCanPurchase("org-free", "dependency-remediation"));
        assertThrows(PlanUpgradeRequiredException.class,
                () -> service.assertCanUseSkill("org-free", "dependency-remediation"));
        assertThrows(PlanUpgradeRequiredException.class,
                () -> service.assertCanUseSkill("org-free", "pr-review"));
    }

    @Test
    void proPlanRequiresActiveSubscriptionToUseSkill() {
        EntitlementService service = createService(
                Map.of("org-pro", "pro"),
                Map.of(
                        "org-pro:dependency-remediation:ACTIVE", true,
                        "org-pro:test-repair:CANCELLED", true
                )
        );

        assertDoesNotThrow(() -> service.assertCanUseSkill("org-pro", "dependency-remediation"));
        assertThrows(SubscriptionRequiredException.class,
                () -> service.assertCanUseSkill("org-pro", "bug-fix"));
        assertThrows(SubscriptionRequiredException.class,
                () -> service.assertCanUseSkill("org-pro", "test-repair"));
        assertThrows(PlanUpgradeRequiredException.class,
                () -> service.assertCanUseSkill("org-pro", "pr-review"));
    }

    @Test
    void enterprisePlanWithActiveSubscriptionCanUseEnterpriseSkill() {
        EntitlementService service = createService(
                Map.of("org-ent", "enterprise"),
                Map.of("org-ent:pr-review:ACTIVE", true)
        );

        assertDoesNotThrow(() -> service.assertCanUseSkill("org-ent", "pr-review"));
    }

    @Test
    void fullAccessEmailGetsEnterpriseAndAllSkillsWithoutRestrictions() {
        EntitlementService service = createService(Map.of(), Map.of());

        assertDoesNotThrow(() -> service.assertCanPurchase("dhruvrajsolanki747@gmail.com-org", "pr-review"));
        assertDoesNotThrow(() -> service.assertCanUseSkill("dhruvrajsolanki747@gmail.com-org", "bug-fix"));
        assertDoesNotThrow(() -> service.assertCanUseSkill("dhruvrajsolanki747@gmail.com-org", "dependency-remediation"));
        assertDoesNotThrow(() -> service.assertCanUseSkill("dhruvrajsolanki747@gmail.com-org", "test-repair"));
        assertDoesNotThrow(() -> service.assertCanUseSkill("dhruvrajsolanki747@gmail.com-org", "pr-review"));
    }
}
