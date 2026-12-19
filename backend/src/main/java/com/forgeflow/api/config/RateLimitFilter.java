package com.forgeflow.api.config;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.Iterator;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Global per-client fixed-window rate limiter covering all API endpoints.
 * Uses tiered limits (auth, heavy mutating/LLM routes, general API) and emits
 * standard X-RateLimit-* and Retry-After headers.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 1)
public class RateLimitFilter extends OncePerRequestFilter {

    private static final long WINDOW_MS = 60_000L;
    private static final int EVICTION_THRESHOLD = 10_000;

    private final boolean enabled;
    private final int defaultLimit;
    private final int authLimit;
    private final int heavyLimit;

    private final ConcurrentHashMap<String, Bucket> buckets = new ConcurrentHashMap<>();
    private final AtomicLong lastEvictionMs = new AtomicLong(System.currentTimeMillis());

    public RateLimitFilter(
            @Value("${forgeflow.rate-limit.enabled:${RATE_LIMIT_ENABLED:true}}") boolean enabled,
            @Value("${forgeflow.rate-limit.default-per-minute:${RATE_LIMIT_DEFAULT_PER_MIN:120}}") int defaultLimit,
            @Value("${forgeflow.rate-limit.auth-per-minute:${RATE_LIMIT_AUTH_PER_MIN:20}}") int authLimit,
            @Value("${forgeflow.rate-limit.heavy-per-minute:${RATE_LIMIT_HEAVY_PER_MIN:30}}") int heavyLimit) {
        this.enabled = enabled;
        this.defaultLimit = Math.max(1, defaultLimit);
        this.authLimit = Math.max(1, authLimit);
        this.heavyLimit = Math.max(1, heavyLimit);
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        if (!enabled) return true;
        if ("OPTIONS".equalsIgnoreCase(request.getMethod())) return true;
        String path = request.getRequestURI();
        return path.startsWith("/actuator/") || path.equals("/error");
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain) throws ServletException, IOException {

        long now = System.currentTimeMillis();
        maybeEvictStaleBuckets(now);

        String path = request.getRequestURI();
        String method = request.getMethod();
        String tier = resolveTier(path, method);
        int limit = resolveLimit(tier);
        String clientKey = resolveClientKey(request) + ":" + tier;

        Bucket bucket = buckets.compute(clientKey, (k, existing) -> {
            if (existing == null || now - existing.windowStartMs >= WINDOW_MS) {
                return new Bucket(now);
            }
            return existing;
        });

        int count = bucket.counter.incrementAndGet();
        long resetAtMs = bucket.windowStartMs + WINDOW_MS;
        long retryAfterSec = Math.max(1L, (resetAtMs - now + 999L) / 1000L);
        int remaining = Math.max(0, limit - count);

        response.setHeader("X-RateLimit-Limit", String.valueOf(limit));
        response.setHeader("X-RateLimit-Remaining", String.valueOf(remaining));
        response.setHeader("X-RateLimit-Reset", String.valueOf(resetAtMs / 1000L));

        if (count > limit) {
            response.setStatus(HttpStatus.TOO_MANY_REQUESTS.value());
            response.setHeader("Retry-After", String.valueOf(retryAfterSec));
            response.setContentType(MediaType.APPLICATION_JSON_VALUE);
            response.getWriter().write(
                    "{\"error\":\"Too many requests. Rate limit exceeded.\",\"retryAfterSeconds\":" + retryAfterSec + "}"
            );
            return;
        }

        filterChain.doFilter(request, response);
    }

    private String resolveTier(String path, String method) {
        if (path.startsWith("/api/auth/")) return "auth";
        if (path.startsWith("/api/pr-reviews/trigger")
                || path.startsWith("/api/pr-reviews/chat")
                || path.startsWith("/api/pr-reviews/apply-fix")
                || path.startsWith("/api/webhooks/github")
                || (path.equals("/api/marketplace/agents") && "POST".equalsIgnoreCase(method))
                || path.endsWith("/sandbox-test")) {
            return "heavy";
        }
        return "default";
    }

    private int resolveLimit(String tier) {
        return switch (tier) {
            case "auth" -> authLimit;
            case "heavy" -> heavyLimit;
            default -> defaultLimit;
        };
    }

    private String resolveClientKey(HttpServletRequest request) {
        String forwarded = request.getHeader("X-Forwarded-For");
        String ip = (forwarded != null && !forwarded.isBlank())
                ? forwarded.split(",")[0].trim()
                : request.getRemoteAddr();
        String orgId = request.getHeader("X-Org-Id");
        return (orgId != null && !orgId.isBlank()) ? ip + "|" + orgId.trim() : ip;
    }

    private void maybeEvictStaleBuckets(long now) {
        long last = lastEvictionMs.get();
        if (now - last < WINDOW_MS && buckets.size() < EVICTION_THRESHOLD) {
            return;
        }
        if (!lastEvictionMs.compareAndSet(last, now)) {
            return;
        }
        Iterator<Map.Entry<String, Bucket>> it = buckets.entrySet().iterator();
        while (it.hasNext()) {
            if (now - it.next().getValue().windowStartMs >= WINDOW_MS * 2) {
                it.remove();
            }
        }
    }

    private static final class Bucket {
        final long windowStartMs;
        final AtomicInteger counter = new AtomicInteger(0);

        Bucket(long windowStartMs) {
            this.windowStartMs = windowStartMs;
        }
    }
}
