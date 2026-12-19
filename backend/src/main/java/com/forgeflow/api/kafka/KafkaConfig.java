package com.forgeflow.api.kafka;

import org.apache.kafka.clients.admin.AdminClientConfig;
import org.apache.kafka.clients.admin.NewTopic;
import org.apache.kafka.clients.consumer.ConsumerConfig;
import org.apache.kafka.clients.producer.ProducerConfig;
import org.apache.kafka.common.TopicPartition;
import org.apache.kafka.common.serialization.StringDeserializer;
import org.apache.kafka.common.serialization.StringSerializer;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.kafka.annotation.EnableKafka;
import org.springframework.kafka.config.ConcurrentKafkaListenerContainerFactory;
import org.springframework.kafka.config.TopicBuilder;
import org.springframework.kafka.core.*;
import org.springframework.kafka.listener.DeadLetterPublishingRecoverer;
import org.springframework.kafka.listener.DefaultErrorHandler;
import org.springframework.util.backoff.FixedBackOff;

import java.util.HashMap;
import java.util.Map;

/**
 * Kafka / Redpanda configuration active only when forgeflow.kafka.enabled=true.
 * Auto-creates core + DLQ topics and configures retry with Dead Letter Queue routing.
 */
@Configuration
@EnableKafka
@ConditionalOnProperty(name = "forgeflow.kafka.enabled", havingValue = "true")
public class KafkaConfig {

    @Value("${forgeflow.kafka.bootstrap-servers:localhost:9092}")
    private String bootstrapServers;

    @Value("${forgeflow.kafka.consumer-group:forgeflow-api}")
    private String consumerGroup;

    @Bean
    public KafkaAdmin kafkaAdmin() {
        return new KafkaAdmin(Map.of(AdminClientConfig.BOOTSTRAP_SERVERS_CONFIG, bootstrapServers));
    }

    @Bean
    public ProducerFactory<String, String> producerFactory() {
        Map<String, Object> props = new HashMap<>();
        props.put(ProducerConfig.BOOTSTRAP_SERVERS_CONFIG, bootstrapServers);
        props.put(ProducerConfig.KEY_SERIALIZER_CLASS_CONFIG, StringSerializer.class);
        props.put(ProducerConfig.VALUE_SERIALIZER_CLASS_CONFIG, StringSerializer.class);
        props.put(ProducerConfig.ACKS_CONFIG, "all");
        props.put(ProducerConfig.RETRIES_CONFIG, 3);
        return new DefaultKafkaProducerFactory<>(props);
    }

    @Bean
    public KafkaTemplate<String, String> kafkaTemplate(ProducerFactory<String, String> pf) {
        return new KafkaTemplate<>(pf);
    }

    @Bean
    public ConsumerFactory<String, String> consumerFactory() {
        Map<String, Object> props = new HashMap<>();
        props.put(ConsumerConfig.BOOTSTRAP_SERVERS_CONFIG, bootstrapServers);
        props.put(ConsumerConfig.GROUP_ID_CONFIG, consumerGroup);
        props.put(ConsumerConfig.KEY_DESERIALIZER_CLASS_CONFIG, StringDeserializer.class);
        props.put(ConsumerConfig.VALUE_DESERIALIZER_CLASS_CONFIG, StringDeserializer.class);
        props.put(ConsumerConfig.AUTO_OFFSET_RESET_CONFIG, "earliest");
        return new DefaultKafkaConsumerFactory<>(props);
    }

    @Bean
    public ConcurrentKafkaListenerContainerFactory<String, String> kafkaListenerContainerFactory(
            ConsumerFactory<String, String> cf,
            KafkaTemplate<String, String> kafkaTemplate) {
        ConcurrentKafkaListenerContainerFactory<String, String> factory =
                new ConcurrentKafkaListenerContainerFactory<>();
        factory.setConsumerFactory(cf);

        // Retry 3 times (2s backoff), then route failed records to <topic>.dlq
        DeadLetterPublishingRecoverer recoverer = new DeadLetterPublishingRecoverer(
                kafkaTemplate,
                (record, ex) -> new TopicPartition(record.topic() + ".dlq", 0)
        );
        DefaultErrorHandler errorHandler = new DefaultErrorHandler(recoverer, new FixedBackOff(2000L, 3L));
        factory.setCommonErrorHandler(errorHandler);
        return factory;
    }

    // ── Auto-created topics (3 partitions for ordering by repo/org, 1 for DLQs) ──

    @Bean public NewTopic prReviewsRequestedTopic()     { return TopicBuilder.name(KafkaTopics.PR_REVIEWS_REQUESTED).partitions(3).replicas(1).build(); }
    @Bean public NewTopic prReviewsRequestedDlqTopic()  { return TopicBuilder.name(KafkaTopics.PR_REVIEWS_REQUESTED_DLQ).partitions(1).replicas(1).build(); }
    @Bean public NewTopic telemetryLlmUsageTopic()      { return TopicBuilder.name(KafkaTopics.TELEMETRY_LLM_USAGE).partitions(3).replicas(1).build(); }
    @Bean public NewTopic telemetryLlmUsageDlqTopic()   { return TopicBuilder.name(KafkaTopics.TELEMETRY_LLM_USAGE_DLQ).partitions(1).replicas(1).build(); }
    @Bean public NewTopic githubWebhooksTopic()         { return TopicBuilder.name(KafkaTopics.GITHUB_WEBHOOKS_RECEIVED).partitions(3).replicas(1).build(); }
    @Bean public NewTopic githubWebhooksDlqTopic()      { return TopicBuilder.name(KafkaTopics.GITHUB_WEBHOOKS_RECEIVED_DLQ).partitions(1).replicas(1).build(); }
    @Bean public NewTopic agentRunsEventsTopic()        { return TopicBuilder.name(KafkaTopics.AGENT_RUNS_EVENTS).partitions(3).replicas(1).build(); }
}
