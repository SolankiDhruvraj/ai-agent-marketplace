package com.forgeflow.api.integration.event;

public record GithubAutomationEvent(
        String deliveryId,
        String repository,
        String eventType,      // e.g. "dependabot_alert", "pull_request.opened"
        String matchValue,     // e.g. severity ("critical", "high") or PR action/label
        Integer referenceNumber,
        String title,
        String body,
        String sender,
        String organizationId
) {}
