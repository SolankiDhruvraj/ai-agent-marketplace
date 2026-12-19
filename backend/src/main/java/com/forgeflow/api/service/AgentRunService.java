package com.forgeflow.api.service;

import com.forgeflow.api.model.AgentRunDocument;
import com.forgeflow.api.model.AgentRunDocument.RunStatus;
import com.forgeflow.api.model.AuditEventDocument;
import com.forgeflow.api.model.UserAccountDocument;
import com.forgeflow.api.repository.AgentRunRepository;
import com.forgeflow.api.repository.AuditEventRepository;
import com.forgeflow.api.repository.UserAccountRepository;
import com.forgeflow.api.repository.WorkerNodeRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * Core Business Logic:
 * - State machine orchestration (QUEUED -> RUNNING -> INVESTIGATING -> PATCHING
 * -> VERIFYING -> AWAITING_REVIEW)
 * - Atomic budget reservation & denial before worker execution
 * - Policy governance gating before tools execute
 */
@Service
public class AgentRunService {

    private final AgentRunRepository runRepository;
    private final AuditEventRepository auditRepository;
    private final WorkerNodeRepository workerRepository;
    private final BudgetService budgetService;
    private final PolicyService policyService;
    private final ReactiveStreamService reactiveStreamService;
    private final RunQueueService runQueueService;
    private final UserAccountRepository userAccountRepository;
    private final EntitlementService entitlementService;
    private com.forgeflow.api.analytics.ClickHouseTelemetryService clickHouseTelemetry;

    @Autowired(required = false)
    public void setClickHouseTelemetry(com.forgeflow.api.analytics.ClickHouseTelemetryService clickHouseTelemetry) {
        this.clickHouseTelemetry = clickHouseTelemetry;
    }

    private static final double DEFAULT_RUN_MAX_SPEND = 500.0; // ₹500 budget cap per run

    public AgentRunService(AgentRunRepository runRepository,
                           AuditEventRepository auditRepository,
                           WorkerNodeRepository workerRepository,
                           BudgetService budgetService,
                           PolicyService policyService,
                           ReactiveStreamService reactiveStreamService) {
        this(runRepository, auditRepository, workerRepository, budgetService, policyService,
                reactiveStreamService, new RunQueueService(), null, null);
    }

    public AgentRunService(AgentRunRepository runRepository,
                           AuditEventRepository auditRepository,
                           WorkerNodeRepository workerRepository,
                           BudgetService budgetService,
                           PolicyService policyService,
                           ReactiveStreamService reactiveStreamService,
                           RunQueueService runQueueService) {
        this(runRepository, auditRepository, workerRepository, budgetService, policyService,
                reactiveStreamService, runQueueService, null, null);
    }

    @Autowired
    public AgentRunService(AgentRunRepository runRepository,
                           AuditEventRepository auditRepository,
                           WorkerNodeRepository workerRepository,
                           BudgetService budgetService,
                           PolicyService policyService,
                           ReactiveStreamService reactiveStreamService,
                           RunQueueService runQueueService,
                           UserAccountRepository userAccountRepository,
                           EntitlementService entitlementService) {
        this.runRepository   = runRepository;
        this.auditRepository = auditRepository;
        this.workerRepository = workerRepository;
        this.budgetService = budgetService;
        this.policyService = policyService;
        this.reactiveStreamService = reactiveStreamService;
        this.runQueueService = runQueueService;
        this.userAccountRepository = userAccountRepository;
        this.entitlementService = entitlementService;
        if (this.runQueueService != null) {
            this.runQueueService.setCrashHandler(evt ->
                    handleWorkerCrash(evt.runId(), evt.workerId(), evt.reason()));
        }
    }

    // ── Queries ───────────────────────────────────────────────────────────────

    public List<AgentRunDocument> listRuns(String organizationId) {
        return runRepository.findByOrganizationIdOrderByCreatedAtDesc(organizationId);
    }

    public Page<AgentRunDocument> listRunsPage(String organizationId, int page, int size) {
        int safePage = Math.max(0, page);
        int safeSize = Math.min(100, Math.max(1, size));
        return runRepository.findByOrganizationIdOrderByCreatedAtDesc(
                organizationId, PageRequest.of(safePage, safeSize));
    }

    public Optional<AgentRunDocument> findRun(String runId) {
        return runRepository.findById(runId);
    }

    private static boolean isEphemeralWorker(String workerId) {
        return workerId != null
                && workerId.startsWith("worker-")
                && !workerId.contains("daemon");
    }

    public List<com.forgeflow.api.model.WorkerNodeDocument> listWorkers() {
        // Return active workers (whose heartbeat was within the last 45 seconds)
        // and prune stale ephemeral job worker records.
        var threshold = java.time.Instant.now().minusSeconds(45);
        var workers = workerRepository.findAll();
        var active = new java.util.ArrayList<com.forgeflow.api.model.WorkerNodeDocument>(workers.size());
        for (var w : workers) {
            boolean stale = w.getLastHeartbeat() == null || w.getLastHeartbeat().isBefore(threshold);
            if (stale && isEphemeralWorker(w.getWorkerId())) {
                workerRepository.delete(w);
                continue;
            }
            if (stale) {
                w.setStatus(com.forgeflow.api.model.WorkerNodeDocument.WorkerStatus.OFFLINE);
            }
            active.add(w);
        }
        return active;
    }

    // ── Distributed Worker Orchestration with State Machine ───────────

    public com.forgeflow.api.model.WorkerNodeDocument registerOrHeartbeatWorker(
            String workerId, String hostname, String ipAddress, List<String> skills) {
        var worker = workerRepository.findByWorkerId(workerId).orElseGet(() ->
                new com.forgeflow.api.model.WorkerNodeDocument(workerId, hostname, ipAddress, skills));
        worker.setHostname(hostname);
        worker.setIpAddress(ipAddress);
        if (skills != null && !skills.isEmpty()) {
            worker.setSupportedSkills(skills);
        }
        worker.setLastHeartbeat(java.time.Instant.now());
        if (worker.getStatus() == com.forgeflow.api.model.WorkerNodeDocument.WorkerStatus.OFFLINE) {
            worker.setStatus(com.forgeflow.api.model.WorkerNodeDocument.WorkerStatus.IDLE);
        }
        return workerRepository.save(worker);
    }

    public synchronized Optional<AgentRunDocument> pollAndClaimRun(String workerId, List<String> workerSkills) {
        var queuedRuns = runRepository.findByStatusOrderByCreatedAtAsc(RunStatus.QUEUED);
        for (var run : queuedRuns) {
            if (matchesWorkerSkills(run, workerSkills)) {
                var claimed = tryReserveAndStartRun(run, workerId);
                if (claimed.isPresent()) {
                    return claimed;
                }
            }
        }
        return Optional.empty();
    }

    /**
     * Claims a specific QUEUED run by ID for ephemeral queue-driven KEDA Job pods.
     */
    public synchronized Optional<AgentRunDocument> claimRunById(String runId, String workerId, List<String> workerSkills) {
        var optRun = runRepository.findById(runId);
        if (optRun.isEmpty()) {
            return Optional.empty();
        }
        var run = optRun.get();
        if (run.getStatus() != RunStatus.QUEUED || !matchesWorkerSkills(run, workerSkills)) {
            return Optional.empty();
        }
        return tryReserveAndStartRun(run, workerId);
    }

    private boolean matchesWorkerSkills(AgentRunDocument run, List<String> workerSkills) {
        return workerSkills == null || workerSkills.isEmpty()
                || workerSkills.contains(run.getAgentSlug())
                || workerSkills.contains("*");
    }

    private Optional<AgentRunDocument> tryReserveAndStartRun(AgentRunDocument run, String workerId) {
        double budgetLimit = run.getBudgetLimitInr() != null ? run.getBudgetLimitInr() : DEFAULT_RUN_MAX_SPEND;
        boolean reserved = budgetService.tryReserveBudget(run.getOrganizationId(), run.getId(), budgetLimit);

        if (!reserved) {
            run.setStatus(RunStatus.BUDGET_DENIED);
            run.setCurrentStep("Budget limit exceeded: Insufficient account balance");
            runRepository.save(run);
            audit(run.getOrganizationId(), "orchestrator", "run.budget_denied", run.getId(),
                    Map.of("reason", "insufficient_funds", "limit", budgetLimit));
            return Optional.empty();
        }

        run.setStatus(RunStatus.RUNNING);
        run.setAssignedWorkerId(workerId);
        run.setCurrentStep("Claimed by worker " + workerId + " (Budget reserved: ₹" + budgetLimit + ")");
        var saved = runRepository.save(run);
        reactiveStreamService.publishRunUpdate(saved);
        reactiveStreamService.publishStepEvent(saved.getId(), "Claimed", workerId, "Budget reserved ₹" + budgetLimit);

        workerRepository.findByWorkerId(workerId).ifPresent(w -> {
            w.setStatus(com.forgeflow.api.model.WorkerNodeDocument.WorkerStatus.BUSY);
            w.setActiveRunId(saved.getId());
            workerRepository.save(w);
        });

        audit(run.getOrganizationId(), workerId, "run.claimed", saved.getId(),
                Map.of("workerId", workerId, "agent", run.getAgentSlug(), "reservedInr", budgetLimit));
        return Optional.of(saved);
    }

    public AgentRunDocument updateRunProgress(String runId, String workerId, String step, RunStatus status) {
        var run = runRepository.findById(runId)
                .orElseThrow(() -> new RunNotFoundException(runId));
        if (status != null) {
            run.setStatus(status);
        }
        run.setCurrentStep(step);
        var saved = runRepository.save(run);
        reactiveStreamService.publishRunUpdate(saved);
        reactiveStreamService.publishStepEvent(runId, step, workerId, "Progress update: " + step);
        return saved;
    }

    public AgentRunDocument completeRun(String runId, String workerId, String diffSummary,
                                        String pullRequestUrl, int inputTokens, int outputTokens,
                                        long executionTimeMs, boolean success) {
        var run = runRepository.findById(runId)
                .orElseThrow(() -> new RunNotFoundException(runId));

        run.setStatus(success ? RunStatus.AWAITING_REVIEW : RunStatus.FAILED);
        run.setDiffSummary(diffSummary);
        run.setPullRequestUrl(pullRequestUrl);
        run.setInputTokens(inputTokens);
        run.setOutputTokens(outputTokens);
        run.setExecutionTimeMs(executionTimeMs);
        run.setCurrentStep(success
                ? "Pull request created & awaiting human review"
                : "Execution failed & partial changes rolled back");

        double finalCost;
        if (!success && inputTokens == 0 && outputTokens == 0) {
            finalCost = 0.0;
            run.setCostInr(finalCost);
            budgetService.releaseReservation(run.getOrganizationId(), runId);
        } else {
            double tokenCost = ((inputTokens * 0.05) + (outputTokens * 0.15)) / 1000.0;
            finalCost = success ? Math.max(10.0, tokenCost) : tokenCost;
            run.setCostInr(finalCost);
            budgetService.commitSpend(run.getOrganizationId(), runId, finalCost);
        }

        var saved = runRepository.save(run);
        reactiveStreamService.publishRunUpdate(saved);
        reactiveStreamService.publishStepEvent(runId, success ? "Completed" : "Failed", workerId,
                "Finished in " + executionTimeMs + "ms, tokens: " + inputTokens + " in/" + outputTokens + " out");

        workerRepository.findByWorkerId(workerId).ifPresent(w -> {
            if (isEphemeralWorker(workerId)) {
                workerRepository.delete(w);
            } else {
                w.setStatus(com.forgeflow.api.model.WorkerNodeDocument.WorkerStatus.IDLE);
                w.setActiveRunId(null);
                w.setCompletedRunsCount(w.getCompletedRunsCount() + 1);
                workerRepository.save(w);
            }
        });

        audit(run.getOrganizationId(), workerId, success ? "run.completed" : "run.failed", runId,
                Map.of("inputTokens", inputTokens, "outputTokens", outputTokens, "actualSpendInr", finalCost));

        if (clickHouseTelemetry != null) {
            clickHouseTelemetry.recordLlmUsage(
                    run.getOrganizationId(),
                    run.getAgentSlug(),
                    runId,
                    run.getRepository(),
                    "gemini",
                    "gemini-flash-lite-latest",
                    inputTokens,
                    outputTokens,
                    finalCost,
                    executionTimeMs,
                    success,
                    "worker"
            );
        }

        return saved;
    }

    /**
     * Fail-safety handler invoked when an ephemeral worker process crashes or exits non-zero
     * without reporting completion. Marks non-terminal runs FAILED and releases budget reservation.
     */
    public void handleWorkerCrash(String runId, String workerId, String reason) {
        if (runRepository == null || runId == null || runId.isBlank()) {
            return;
        }
        runRepository.findById(runId).ifPresent(run -> {
            RunStatus status = run.getStatus();
            if (status == RunStatus.AWAITING_REVIEW
                    || status == RunStatus.COMPLETED
                    || status == RunStatus.FAILED
                    || status == RunStatus.CANCELLED
                    || status == RunStatus.BUDGET_DENIED) {
                return;
            }

            run.setStatus(RunStatus.FAILED);
            run.setCurrentStep(reason != null ? reason : "Worker process crashed; budget reservation released");
            run.setCostInr(0.0);
            var saved = runRepository.save(run);

            if (budgetService != null) {
                budgetService.releaseReservation(run.getOrganizationId(), runId);
            }
            if (reactiveStreamService != null) {
                reactiveStreamService.publishRunUpdate(saved);
                reactiveStreamService.publishStepEvent(runId, "Failed", workerId, saved.getCurrentStep());
            }
            if (workerRepository != null && workerId != null) {
                workerRepository.findByWorkerId(workerId).ifPresent(w -> {
                    if (isEphemeralWorker(workerId)) {
                        workerRepository.delete(w);
                    } else {
                        w.setStatus(com.forgeflow.api.model.WorkerNodeDocument.WorkerStatus.OFFLINE);
                        w.setActiveRunId(null);
                        workerRepository.save(w);
                    }
                });
            }
            if (auditRepository != null) {
                audit(run.getOrganizationId(), workerId != null ? workerId : "orchestrator",
                        "run.worker_crashed", runId, Map.of("reason", saved.getCurrentStep()));
            }
        });
    }

    // ── Commands ──────────────────────────────────────────────────────────────

    public AgentRunDocument createRun(String organizationId, String agentSlug,
                                     String agentName, String repository,
                                     Integer issueNumber, String issueTitle) {
        if (entitlementService != null) {
            entitlementService.assertCanUseSkill(organizationId, agentSlug);
        }
        var run = new AgentRunDocument(organizationId, agentSlug, agentName,
                                      repository, issueNumber, issueTitle);
        run.setBudgetLimitInr(DEFAULT_RUN_MAX_SPEND);
        var saved = runRepository.save(run);
        reactiveStreamService.publishRunUpdate(saved);
        String plan = resolveOrganizationPlan(organizationId);
        runQueueService.enqueueRun(saved.getId(), organizationId, plan);
        audit(organizationId, "system", "run.created", saved.getId(),
              Map.of("repository", repository, "issueNumber", issueNumber, "budgetLimitInr", DEFAULT_RUN_MAX_SPEND));
        return saved;
    }

    public AgentRunDocument cancelRun(String runId, String actor) {
        var run = runRepository.findById(runId)
                .orElseThrow(() -> new RunNotFoundException(runId));

        if (run.getStatus() == RunStatus.AWAITING_REVIEW
                || run.getStatus() == RunStatus.COMPLETED
                || run.getStatus() == RunStatus.FAILED
                || run.getStatus() == RunStatus.CANCELLED
                || run.getStatus() == RunStatus.BUDGET_DENIED) {
            throw new IllegalStateTransitionException(
                    "Run in status " + run.getStatus() + " cannot be cancelled.");
        }

        run.setStatus(RunStatus.CANCELLED);
        run.setCurrentStep("Cancelled by " + actor);
        var saved = runRepository.save(run);

        // Refund reserved funds
        budgetService.releaseReservation(run.getOrganizationId(), runId);

        audit(run.getOrganizationId(), actor, "run.cancelled", runId, Map.of());
        return saved;
    }

    // ── Policy Gateway ────────────────────────────────────────────────────────

    public PolicyService.PolicyDecision evaluateActionPolicy(String runId, String toolName, Map<String, Object> params) {
        var run = runRepository.findById(runId)
                .orElseThrow(() -> new RunNotFoundException(runId));
        return policyService.evaluateToolCall(run.getAgentSlug(), toolName, params);
    }

    // ── Helpers ───────────────────────────────────────────────────────────────

    private String resolveOrganizationPlan(String organizationId) {
        if (userAccountRepository == null || organizationId == null || organizationId.isBlank()) {
            return null;
        }
        return userAccountRepository.findFirstByOrganizationId(organizationId)
                .map(UserAccountDocument::getPlan)
                .orElse(null);
    }

    private void audit(String orgId, String actor, String action,
                       String resourceId, Map<String, Object> meta) {
        auditRepository.save(new AuditEventDocument(orgId, actor, action, resourceId, meta));
    }

    // ── Domain exceptions ─────────────────────────────────────────────────────

    public static class RunNotFoundException extends RuntimeException {
        public RunNotFoundException(String id) { super("Run not found: " + id); }
    }

    public static class IllegalStateTransitionException extends RuntimeException {
        public IllegalStateTransitionException(String msg) { super(msg); }
    }
}
