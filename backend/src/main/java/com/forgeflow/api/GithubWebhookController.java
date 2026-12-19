package com.forgeflow.api;

import com.forgeflow.api.kafka.KafkaEventPublisher;
import com.forgeflow.api.model.WebhookInboxDocument;
import com.forgeflow.api.service.GithubWebhookService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;

/**
 * Controller receiving GitHub App Webhook events.
 * Listens on /api/webhooks/github.
 */
@RestController
@RequestMapping("/api/webhooks")
public class GithubWebhookController {

    private final GithubWebhookService githubWebhookService;
    private KafkaEventPublisher kafkaPublisher;

    public GithubWebhookController(GithubWebhookService githubWebhookService) {
        this.githubWebhookService = githubWebhookService;
    }

    @Autowired(required = false)
    public void setKafkaPublisher(KafkaEventPublisher kafkaPublisher) {
        this.kafkaPublisher = kafkaPublisher;
    }

    @PostMapping("/github")
    public ResponseEntity<?> receiveWebhook(
            @RequestHeader(value = "X-GitHub-Delivery", required = false) String deliveryId,
            @RequestHeader(value = "X-GitHub-Event", defaultValue = "issues") String eventType,
            @RequestHeader(value = "X-Hub-Signature-256", required = false) String signature,
            @RequestBody byte[] rawPayloadBytes) {

        // 1. Verify HMAC SHA-256 signature
        if (!githubWebhookService.verifySignature(rawPayloadBytes, signature)) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("error", "Invalid or missing X-Hub-Signature-256 signature"));
        }

        // 2. Durable async path via Kafka/Redpanda when enabled
        String rawJson = new String(rawPayloadBytes, StandardCharsets.UTF_8);
        if (kafkaPublisher != null && kafkaPublisher.publishGithubWebhook(deliveryId, eventType, rawJson)) {
            return ResponseEntity.status(HttpStatus.ACCEPTED).body(Map.of(
                    "success", true,
                    "message", "Webhook queued on github.webhooks.received",
                    "deliveryId", deliveryId != null ? deliveryId : ""
            ));
        }

        // 3. Fallback: synchronous idempotent processing
        GithubWebhookService.WebhookResult result = githubWebhookService.processWebhook(deliveryId, eventType, rawJson);

        if (!result.success()) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(result);
        }

        return ResponseEntity.ok(result);
    }

    @GetMapping("/deliveries")
    public List<WebhookInboxDocument> getRecentDeliveries() {
        return githubWebhookService.getRecentDeliveries();
    }
}
