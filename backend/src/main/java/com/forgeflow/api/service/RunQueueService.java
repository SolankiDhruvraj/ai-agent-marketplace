package com.forgeflow.api.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Consumer;

/**
 * Dispatches queued runs either to Redis (for KEDA ScaledJob autoscaling)
 * or by spawning ephemeral local worker processes on demand, capped per plan.
 */
@Service
public class RunQueueService {

    private static final Logger log = LoggerFactory.getLogger(RunQueueService.class);

    @Value("${forgeflow.redis.enabled:false}")
    private boolean enabled;

    @Value("${forgeflow.redis.host:localhost}")
    private String host;

    @Value("${forgeflow.redis.port:6379}")
    private int port;

    @Value("${forgeflow.redis.password:}")
    private String password;

    @Value("${forgeflow.redis.queue-key:forgeflow:runs:queue}")
    private String queueKey;

    @Value("${forgeflow.worker.auto-spawn:false}")
    private boolean autoSpawnEnabled;

    @Value("${forgeflow.worker.dir:../worker-node}")
    private String workerDir;

    @Value("${forgeflow.worker.control-plane-url:http://localhost:8080}")
    private String controlPlaneUrl;

    @Value("${forgeflow.worker.default-plan:pro}")
    private String defaultPlan = "pro";

    @Value("${forgeflow.worker.plan-limits.free:1}")
    private int freeLimit = 1;

    @Value("${forgeflow.worker.plan-limits.starter:1}")
    private int starterLimit = 1;

    @Value("${forgeflow.worker.plan-limits.pro:3}")
    private int proLimit = 3;

    @Value("${forgeflow.worker.plan-limits.enterprise:10}")
    private int enterpriseLimit = 10;

    private final ConcurrentHashMap<String, OrgWorkerState> orgStates = new ConcurrentHashMap<>();
    private volatile Consumer<WorkerCrashEvent> crashHandler;

    public void setCrashHandler(Consumer<WorkerCrashEvent> crashHandler) {
        this.crashHandler = crashHandler;
    }

    public void enqueueRun(String runId) {
        enqueueRun(runId, "default", defaultPlan);
    }

    public void enqueueRun(String runId, String organizationId, String plan) {
        if (runId == null || runId.isBlank()) {
            return;
        }
        if (enabled) {
            enqueueToRedis(runId);
            return;
        }
        if (autoSpawnEnabled) {
            String orgKey = (organizationId == null || organizationId.isBlank()) ? "default" : organizationId;
            String effectivePlan = (plan == null || plan.isBlank()) ? defaultPlan : plan;
            dispatchOrQueue(runId, orgKey, effectivePlan);
        }
    }

    public int getMaxConcurrentWorkers(String plan) {
        String normalized = (plan == null || plan.isBlank())
                ? defaultPlan.toLowerCase(Locale.ROOT)
                : plan.trim().toLowerCase(Locale.ROOT);
        Map<String, Integer> limits = Map.of(
                "free", Math.max(1, freeLimit),
                "starter", Math.max(1, starterLimit),
                "pro", Math.max(1, proLimit),
                "enterprise", Math.max(1, enterpriseLimit)
        );
        return limits.getOrDefault(normalized, limits.getOrDefault(defaultPlan.toLowerCase(Locale.ROOT), 1));
    }

    public int getActiveWorkerCount(String organizationId) {
        String orgKey = (organizationId == null || organizationId.isBlank()) ? "default" : organizationId;
        OrgWorkerState state = orgStates.get(orgKey);
        if (state == null) return 0;
        synchronized (state) {
            return state.activeWorkers;
        }
    }

    public int getPendingRunCount(String organizationId) {
        String orgKey = (organizationId == null || organizationId.isBlank()) ? "default" : organizationId;
        OrgWorkerState state = orgStates.get(orgKey);
        if (state == null) return 0;
        synchronized (state) {
            return state.pendingRuns.size();
        }
    }

    // Package-private for testing
    void setAutoSpawnForTesting(boolean autoSpawnEnabled) {
        this.autoSpawnEnabled = autoSpawnEnabled;
    }

    private void dispatchOrQueue(String runId, String orgId, String plan) {
        OrgWorkerState state = orgStates.computeIfAbsent(orgId, k -> new OrgWorkerState());
        int cap = getMaxConcurrentWorkers(plan);
        boolean spawnNow = false;

        synchronized (state) {
            if (state.activeWorkers < cap) {
                state.activeWorkers++;
                spawnNow = true;
            } else {
                state.pendingRuns.addLast(new PendingRun(runId, plan));
                log.info("Worker concurrency cap reached for org {} (plan={}, active={}/{}); queued run {} (pending={})",
                        orgId, plan, state.activeWorkers, cap, runId, state.pendingRuns.size());
            }
        }

        if (spawnNow) {
            startWorkerAndAttachCleanup(runId, orgId, state);
        }
    }

    private void startWorkerAndAttachCleanup(String runId, String orgId, OrgWorkerState state) {
        String shortId = runId.length() > 8 ? runId.substring(0, 8) : runId;
        String workerId = "worker-" + shortId;
        CompletableFuture<Integer> completion = launchWorkerAsync(runId, orgId);
        if (completion == null) {
            notifyCrash(runId, workerId, "Failed to launch ephemeral worker process; budget reservation released");
            onWorkerFinished(orgId, state);
            return;
        }
        completion.whenComplete((exitCode, err) -> {
            if (err != null || (exitCode != null && exitCode != 0)) {
                String reason = err != null
                        ? "Worker process error: " + err.getMessage()
                        : "Worker process exited with code " + exitCode + "; partial changes rolled back";
                notifyCrash(runId, workerId, reason);
            }
            onWorkerFinished(orgId, state);
        });
    }

    private void notifyCrash(String runId, String workerId, String reason) {
        Consumer<WorkerCrashEvent> handler = this.crashHandler;
        if (handler != null) {
            try {
                handler.accept(new WorkerCrashEvent(runId, workerId, reason));
            } catch (Exception ex) {
                log.warn("Crash handler failed for run {}: {}", runId, ex.getMessage());
            }
        }
    }

    private void onWorkerFinished(String orgId, OrgWorkerState state) {
        PendingRun next = null;
        synchronized (state) {
            if (state.activeWorkers > 0) {
                state.activeWorkers--;
            }
            if (!state.pendingRuns.isEmpty()) {
                PendingRun head = state.pendingRuns.peekFirst();
                if (state.activeWorkers < getMaxConcurrentWorkers(head.plan())) {
                    next = state.pendingRuns.pollFirst();
                    state.activeWorkers++;
                }
            }
        }
        if (next != null) {
            log.info("Worker slot freed for org {}; spawning queued run {}", orgId, next.runId());
            startWorkerAndAttachCleanup(next.runId(), orgId, state);
        }
    }

    protected CompletableFuture<Integer> launchWorkerAsync(String runId, String orgId) {
        Path resolvedDir = resolveWorkerDir();
        if (resolvedDir == null) {
            log.warn("Cannot auto-spawn worker for run {}: worker directory not found (configured: {})", runId, workerDir);
            return null;
        }

        Path distEntry = resolvedDir.resolve("dist/worker.js");
        List<String> command = Files.exists(distEntry)
                ? List.of("node", "dist/worker.js")
                : List.of("npx", "tsx", "src/worker.ts");

        String shortId = runId.length() > 8 ? runId.substring(0, 8) : runId;
        String workerId = "worker-" + shortId;

        try {
            ProcessBuilder pb = new ProcessBuilder(command);
            pb.directory(resolvedDir.toFile());
            pb.inheritIO();
            pb.environment().put("WORKER_MODE", "job");
            pb.environment().put("TASK_ID", runId);
            pb.environment().put("WORKER_ID", workerId);
            pb.environment().put("CONTROL_PLANE_URL", controlPlaneUrl);

            Process process = pb.start();
            log.info("Spawned ephemeral worker {} (pid={}) for org {} run {}", workerId, process.pid(), orgId, runId);
            return process.onExit().thenApply(p -> {
                log.info("Ephemeral worker {} (pid={}) exited with code {} for run {}",
                        workerId, p.pid(), p.exitValue(), runId);
                return p.exitValue();
            });
        } catch (Exception ex) {
            log.warn("Failed to auto-spawn worker for run {}: {}", runId, ex.getMessage());
            return null;
        }
    }

    private Path resolveWorkerDir() {
        if (workerDir != null && !workerDir.isBlank()) {
            Path configured = Paths.get(workerDir).toAbsolutePath().normalize();
            if (Files.isDirectory(configured)) {
                return configured;
            }
        }
        Path fallback = Paths.get("worker-node").toAbsolutePath().normalize();
        return Files.isDirectory(fallback) ? fallback : null;
    }

    private void enqueueToRedis(String runId) {
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(host, port), 2000);
            socket.setSoTimeout(2000);
            OutputStream out = socket.getOutputStream();
            BufferedReader in = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8));

            if (password != null && !password.isBlank()) {
                out.write(encodeCommand("AUTH", password));
                out.flush();
                String authResp = in.readLine();
                if (authResp == null || authResp.startsWith("-")) {
                    log.warn("Redis AUTH failed for run {}: {}", runId, authResp);
                    return;
                }
            }

            out.write(encodeCommand("RPUSH", queueKey, runId));
            out.flush();
            String pushResp = in.readLine();
            if (pushResp != null && pushResp.startsWith("-")) {
                log.warn("Redis RPUSH failed for run {}: {}", runId, pushResp);
            } else {
                log.debug("Enqueued run {} to Redis list {}", runId, queueKey);
            }
        } catch (Exception ex) {
            // Non-fatal: run remains QUEUED in MongoDB and can still be claimed via /api/worker/poll
            log.warn("Could not enqueue run {} to Redis ({}:{}): {}", runId, host, port, ex.getMessage());
        }
    }

    private byte[] encodeCommand(String... args) {
        StringBuilder sb = new StringBuilder();
        sb.append('*').append(args.length).append("\r\n");
        for (String arg : args) {
            byte[] bytes = arg.getBytes(StandardCharsets.UTF_8);
            sb.append('$').append(bytes.length).append("\r\n");
            sb.append(arg).append("\r\n");
        }
        return sb.toString().getBytes(StandardCharsets.UTF_8);
    }

    public record WorkerCrashEvent(String runId, String workerId, String reason) {}

    private record PendingRun(String runId, String plan) {}

    private static final class OrgWorkerState {
        int activeWorkers = 0;
        final Deque<PendingRun> pendingRuns = new ArrayDeque<>();
    }
}
