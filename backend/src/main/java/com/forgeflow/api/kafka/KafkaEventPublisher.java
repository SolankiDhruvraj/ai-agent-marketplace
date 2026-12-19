package com.forgeflow.api.kafka;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.forgeflow.api.model.AgentRunDocument;
import com.forgeflow.api.service.ReactiveStreamService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Service;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Clean, fail-open Kafka/Redpanda producer.
 * When forgeflow.kafka.enabled=false (default), all publish methods return false
 * so callers seamlessly fall back to direct execution.
 */
@Service
public class KafkaEventPublisher {

    private static final Logger log = LoggerFactory.getLogger(KafkaEventPublisher.class);

    private final boolean enabled;
    private final ObjectMapper objectMapper;
    private KafkaTemplate<String, String> kafkaTemplate;

    public KafkaEventPublisher(
            ObjectMapper objectMapper,
            @Value("${forgeflow.kafka.enabled:false}") boolean enabled) {
        this.objectMapper = objectMapper;
        this.enabled = enabled;
    }

    @Autowired(required = false)
    public void setKafkaTemplate(KafkaTemplate<String, String> kafkaTemplate) {
        this.kafkaTemplate = kafkaTemplate;
    }

    public boolean isEnabled() {
        return enabled && kafkaTemplate != null;
    }

    public boolean publishPrReviewRequested(String owner, String repo, int pullNumber, String deliveryId) {
        String key = owner + "/" + repo;
        Map<String, Object> payload = Map.of(
                "owner", owner,
                "repo", repo,
                "pullNumber", pullNumber,
                "deliveryId", deliveryId != null ? deliveryId : ""
        );
        return send(KafkaTopics.PR_REVIEWS_REQUESTED, key, payload);
    }

    public boolean publishLlmUsage(Map<String, Object> event) {
        String key = String.valueOf(event.getOrDefault("orgId", "demo-org"));
        return send(KafkaTopics.TELEMETRY_LLM_USAGE, key, event);
    }

    public boolean publishGithubWebhook(String deliveryId, String eventType, String rawPayload) {
        String key = deliveryId != null && !deliveryId.isBlank() ? deliveryId : eventType;
        Map<String, Object> payload = Map.of(
                "deliveryId", deliveryId != null ? deliveryId : "",
                "eventType", eventType != null ? eventType : "issues",
                "rawPayload", rawPayload != null ? rawPayload : "{}"
        );
        return send(KafkaTopics.GITHUB_WEBHOOKS_RECEIVED, key, payload);
    }

    public boolean publishAgentRunUpdate(AgentRunDocument run) {
        if (run == null) return false;
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put("eventKind", "run-update");
        envelope.put("run", run);
        return send(KafkaTopics.AGENT_RUNS_EVENTS, run.getOrganizationId() != null ? run.getOrganizationId() : run.getId(), envelope);
    }

    public boolean publishAgentRunStep(ReactiveStreamService.RunStreamEvent stepEvent) {
        if (stepEvent == null) return false;
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put("eventKind", "step");
        envelope.put("stepEvent", stepEvent);
        return send(KafkaTopics.AGENT_RUNS_EVENTS, stepEvent.runId(), envelope);
    }

    private boolean send(String topic, String key, Object payload) {
        if (!isEnabled()) return false;
        try {
            String json = objectMapper.writeValueAsString(payload);
            kafkaTemplate.send(topic, key, json).whenComplete((res, ex) -> {
                if (ex != null) {
                    log.warn("Kafka publish failed for topic={} key={}: {}", topic, key, ex.getMessage());
                }
            });
            return true;
        } catch (Exception e) {
            log.warn("Failed to serialize/publish Kafka event to {}: {}", topic, e.getMessage());
            return false;
        }
    }
}
