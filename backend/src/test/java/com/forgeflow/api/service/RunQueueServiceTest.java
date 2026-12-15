package com.forgeflow.api.service;

import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;

import static org.junit.jupiter.api.Assertions.assertEquals;

class RunQueueServiceTest {

    private static class FakeRunQueueService extends RunQueueService {
        final List<String> launchedRuns = new ArrayList<>();
        final List<CompletableFuture<Integer>> futures = new ArrayList<>();

        FakeRunQueueService() {
            setAutoSpawnForTesting(true);
        }

        @Override
        protected CompletableFuture<Integer> launchWorkerAsync(String runId, String orgId) {
            launchedRuns.add(runId);
            CompletableFuture<Integer> future = new CompletableFuture<>();
            futures.add(future);
            return future;
        }
    }

    @Test
    void resolvesPlanWorkerCaps() {
        RunQueueService service = new RunQueueService();
        assertEquals(1, service.getMaxConcurrentWorkers("free"));
        assertEquals(1, service.getMaxConcurrentWorkers("starter"));
        assertEquals(3, service.getMaxConcurrentWorkers("pro"));
        assertEquals(10, service.getMaxConcurrentWorkers("enterprise"));
        assertEquals(3, service.getMaxConcurrentWorkers("ENTERPRISE".equals("x") ? "x" : null));
        assertEquals(10, service.getMaxConcurrentWorkers("ENTERPRISE"));
    }

    @Test
    void capsSimultaneousWorkersPerPlanAndDrainsQueueOnExit() {
        FakeRunQueueService service = new FakeRunQueueService();

        // Free plan allows 1 concurrent worker
        service.enqueueRun("run-1", "org-free", "free");
        service.enqueueRun("run-2", "org-free", "free");
        service.enqueueRun("run-3", "org-free", "free");

        assertEquals(List.of("run-1"), service.launchedRuns);
        assertEquals(1, service.getActiveWorkerCount("org-free"));
        assertEquals(2, service.getPendingRunCount("org-free"));

        // Completing run-1 frees the slot and immediately spawns run-2
        service.futures.get(0).complete(0);
        assertEquals(List.of("run-1", "run-2"), service.launchedRuns);
        assertEquals(1, service.getActiveWorkerCount("org-free"));
        assertEquals(1, service.getPendingRunCount("org-free"));

        // Completing run-2 spawns run-3
        service.futures.get(1).complete(0);
        assertEquals(List.of("run-1", "run-2", "run-3"), service.launchedRuns);
        assertEquals(1, service.getActiveWorkerCount("org-free"));
        assertEquals(0, service.getPendingRunCount("org-free"));

        // Completing run-3 leaves 0 active workers
        service.futures.get(2).complete(0);
        assertEquals(0, service.getActiveWorkerCount("org-free"));
        assertEquals(0, service.getPendingRunCount("org-free"));
    }

    @Test
    void proPlanAllowsThreeSimultaneousWorkersAndIsolatesOrgs() {
        FakeRunQueueService service = new FakeRunQueueService();

        service.enqueueRun("p-1", "org-pro", "pro");
        service.enqueueRun("p-2", "org-pro", "pro");
        service.enqueueRun("p-3", "org-pro", "pro");
        service.enqueueRun("p-4", "org-pro", "pro");
        service.enqueueRun("other-1", "org-other", "free");

        assertEquals(List.of("p-1", "p-2", "p-3", "other-1"), service.launchedRuns);
        assertEquals(3, service.getActiveWorkerCount("org-pro"));
        assertEquals(1, service.getPendingRunCount("org-pro"));
        assertEquals(1, service.getActiveWorkerCount("org-other"));

        // Complete one pro worker -> p-4 launches
        service.futures.get(0).complete(0);
        assertEquals(List.of("p-1", "p-2", "p-3", "other-1", "p-4"), service.launchedRuns);
        assertEquals(3, service.getActiveWorkerCount("org-pro"));
        assertEquals(0, service.getPendingRunCount("org-pro"));
    }

    @Test
    void notifiesCrashHandlerOnNonZeroWorkerExitAndFreesSlot() {
        FakeRunQueueService service = new FakeRunQueueService();
        List<RunQueueService.WorkerCrashEvent> crashes = new ArrayList<>();
        service.setCrashHandler(crashes::add);

        service.enqueueRun("crash-1", "org-free", "free");
        service.enqueueRun("next-2", "org-free", "free");

        // Simulate worker crash (exit code 1)
        service.futures.get(0).complete(1);

        assertEquals(1, crashes.size());
        assertEquals("crash-1", crashes.get(0).runId());
        // Slot was freed and next-2 was still spawned
        assertEquals(List.of("crash-1", "next-2"), service.launchedRuns);

        // Normal exit (code 0) does not trigger crash handler
        service.futures.get(1).complete(0);
        assertEquals(1, crashes.size());
        assertEquals(0, service.getActiveWorkerCount("org-free"));
    }
}
