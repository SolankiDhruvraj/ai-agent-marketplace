import 'dotenv/config';

// Supports Google Gemini (AIzaSy... keys) via the Generative Language REST API.
// To change the model set GEMINI_MODEL in .env, e.g. gemini-2.0-flash
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-flash-lite-latest';

function reportLlmUsage({ provider, model, inputTokens = 0, outputTokens = 0, latencyMs = 0, success = true, repo = '', runId = '', orgId = '' }) {
  const backendUrl = process.env.BACKEND_URL || 'http://localhost:8080';
  fetch(`${backendUrl}/api/analytics/llm-usage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      orgId: orgId || undefined,
      agentSlug: 'pr-review',
      runId,
      repo,
      provider,
      model,
      inputTokens: Math.max(0, Math.round(inputTokens)),
      outputTokens: Math.max(0, Math.round(outputTokens)),
      latencyMs: Math.max(0, Math.round(latencyMs)),
      success,
      source: 'pr-review'
    })
  }).catch(() => {
    // Non-blocking telemetry: never fail PR review on analytics outage
  });
}

async function callGemini(prompt, retries = 1, timeoutMs = 30000, providedApiKey = null, meta = {}) {
  const apiKey = providedApiKey || process.env.OPENAI_API_KEY;
  if (!apiKey) {
    console.error('[AI] Error: No API key provided for AI service.');
    return null;
  }

  const startedMs = Date.now();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${apiKey}`;

  const body = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0.2, maxOutputTokens: 4096 }
  };

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  try {
    console.log(`[AI] Dispatching fetch to Google API...`);
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal
    });
  } catch (networkErr) {
    if (networkErr.name === 'AbortError') {
      console.error(`[AI] Gemini API request timed out after ${timeoutMs}ms`);
    } else {
      console.error('[AI] Gemini network error:', networkErr.message || networkErr);
    }
    return null;
  } finally {
    clearTimeout(timeoutId);
  }

  // Handle rate-limit: wait for the suggested delay then retry once
  if (response.status === 429 && retries > 0) {
    let waitMs = 5000; // reduced default to 5s for chat responsiveness
    try {
      const errJson = await response.json();
      const retryDelaySec = errJson?.error?.details
        ?.find((d) => d['@type']?.includes('RetryInfo'))
        ?.retryDelay?.replace('s', '');
      if (retryDelaySec) waitMs = (parseInt(retryDelaySec, 10) + 1) * 1000;
    } catch (_) { /* ignore parse errors */ }

    // If waitMs is too long, don't retry in chat context (prevent 503)
    if (waitMs > 65000) {
      console.warn(`Gemini rate limited; requested delay too long (${waitMs}ms).`);
      throw new Error('AI_RATE_LIMIT');
    }

    console.warn(`Gemini rate limited. Retrying in ${waitMs / 1000}s…`);
    await new Promise((r) => setTimeout(r, waitMs));
    return callGemini(prompt, retries - 1, timeoutMs, apiKey);
  }

  if (!response.ok) {
    const errText = await response.text();
    console.error('Gemini API error', response.status, errText);
    throw new Error(`AI API error (${response.status}): ${errText || 'Unknown error'}`);
  }

  const json = await response.json();
  const text = json?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
  const usage = json?.usageMetadata;

  reportLlmUsage({
    provider: 'gemini',
    model: GEMINI_MODEL,
    inputTokens: usage?.promptTokenCount ?? Math.ceil(prompt.length / 4),
    outputTokens: usage?.candidatesTokenCount ?? Math.ceil((text || '').length / 4),
    latencyMs: Date.now() - startedMs,
    success: Boolean(text),
    ...meta
  });

  if (!text) {
    throw new Error('AI service returned an empty response. This might be due to safety filters or an internal AI fault.');
  }

  return text;
}

export async function callGeminiRaw(prompt, timeoutMs = 30000, apiKey = null, meta = {}) {
  try {
    const res = await callGemini(prompt, 1, timeoutMs, apiKey, meta);
    if (res) return res;
  } catch (err) {
    if (!process.env.LLM_API_KEY || !process.env.LLM_API_BASE) {
      throw err;
    }
    console.warn('[AI] Gemini failed, falling back to LLM_API_BASE:', err.message);
  }

  if (process.env.LLM_API_KEY && process.env.LLM_API_BASE) {
    const startedMs = Date.now();
    const url = `${process.env.LLM_API_BASE.replace(/\/+$/, '')}/chat/completions`;
    const model = process.env.LLM_MODEL || 'gemini-flash-lite-latest';
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${process.env.LLM_API_KEY}`
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.2
      })
    });
    if (resp.ok) {
      const data = await resp.json();
      const content = data?.choices?.[0]?.message?.content?.trim() || null;
      reportLlmUsage({
        provider: 'openai-compatible',
        model,
        inputTokens: data?.usage?.prompt_tokens ?? Math.ceil(prompt.length / 4),
        outputTokens: data?.usage?.completion_tokens ?? Math.ceil((content || '').length / 4),
        latencyMs: Date.now() - startedMs,
        success: Boolean(content),
        ...meta
      });
      return content;
    }
  }
  return null;
}

const AI_BATCH_SIZE = parseInt(process.env.AI_BATCH_SIZE || '6', 10);
const AI_MAX_ISSUES = parseInt(process.env.AI_MAX_ISSUES || '24', 10);
const AI_BATCH_CONCURRENCY = parseInt(process.env.AI_BATCH_CONCURRENCY || '2', 10);

const SEVERITY_PRIORITY = { HIGH: 3, MEDIUM: 2, LOW: 1 };
const CATEGORY_PRIORITY = {
  SECURITY: 6,
  SECURITY_DIFF: 6,
  BUG_LOGIC: 5,
  OPTIMIZATION: 4,
  PERFORMANCE: 4,
  ERROR_HANDLING: 3,
  INPUT_VALIDATION: 3,
  COMPLEXITY: 2,
  CODE_ALIGNMENT: 2,
  CODE_SMELL: 1,
  CODE_DUPLICATION: 1,
  DEPENDENCY: 2
};

function chunkArray(items, size) {
  const chunks = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

async function runWithConcurrency(items, limit, workerFn) {
  const results = new Array(items.length);
  let nextIdx = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIdx < items.length) {
      const currentIdx = nextIdx++;
      results[currentIdx] = await workerFn(items[currentIdx], currentIdx);
    }
  });
  await Promise.all(runners);
  return results;
}

function parseJsonArrayResponse(content) {
  if (!content) return [];
  const cleaned = content.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/i, '').trim();
  const start = cleaned.indexOf('[');
  const end = cleaned.lastIndexOf(']');
  const jsonText = start !== -1 && end !== -1 ? cleaned.slice(start, end + 1) : cleaned;
  const parsed = JSON.parse(jsonText);
  return Array.isArray(parsed) ? parsed : [];
}

async function enrichBatch({ owner, repo, number, batch }) {
  const issuePayload = batch.map((i) => ({
    id: i.id,
    severity: i.severity,
    category: i.category,
    type: i.type,
    cwe: i.cwe || null,
    file: i.file,
    line: i.line || null,
    message: i.message,
    codeSnippet: i.codeSnippet ? i.codeSnippet.slice(0, 450) : null
  }));

  const prompt =
    `You are a principal software engineer reviewing PR #${number} in ${owner}/${repo}.\n` +
    `Analyze each finding below and provide actionable, high-signal feedback:\n` +
    `1. Explanation (1-2 concise sentences) including root cause and style/convention alignment.\n` +
    `2. Concrete optimized replacement code (3-15 lines, aiFixCode) tailored to the exact snippet.\n` +
    `3. Performance/optimization impact (aiOptimizationImpact) if applicable, otherwise null.\n` +
    `4. Security impact or exploit vector note (aiSecurityNote) if security-related, otherwise null.\n` +
    `5. A short 5-10 line unit test (Vitest/Jest, aiSuggestedTests) verifying the fix.\n\n` +
    `Return ONLY a valid JSON array (no markdown fences):\n` +
    `[{\n` +
    `  "id": "...",\n` +
    `  "aiExplanation": "...",\n` +
    `  "aiFixSuggestion": "one sentence fix description",\n` +
    `  "aiFixCode": "optimized code without markdown fences",\n` +
    `  "aiOptimizationImpact": "e.g. Reduces complexity from O(n^2) to O(n) or null",\n` +
    `  "aiSecurityNote": "e.g. Prevents SQL injection via parameterized binding or null",\n` +
    `  "aiSuggestedTests": "5-10 lines of unit test code"\n` +
    `}]\n\n` +
    `Issues:\n${JSON.stringify(issuePayload)}`;

  try {
    const content = await callGeminiRaw(prompt, 30000, null, {
      orgId: owner,
      repo: `${owner}/${repo}`,
      runId: `${owner}:${repo}:${number}`
    });
    if (!content) return [];
    return parseJsonArrayResponse(content);
  } catch (err) {
    console.warn(`[AI] Batch enrichment failed for PR #${number}: ${err.message}`);
    return [];
  }
}

export async function enrichIssuesWithAI({ owner, repo, number, files, issues }) {
  const hasProvider = Boolean(process.env.OPENAI_API_KEY || (process.env.LLM_API_KEY && process.env.LLM_API_BASE));
  if (!hasProvider || !issues?.length) {
    return issues;
  }

  // Prioritize HIGH severity & security/bug/optimization findings first
  const prioritized = [...issues]
    .sort((a, b) => {
      const sevDiff = (SEVERITY_PRIORITY[b.severity] || 0) - (SEVERITY_PRIORITY[a.severity] || 0);
      if (sevDiff !== 0) return sevDiff;
      return (CATEGORY_PRIORITY[b.category] || 0) - (CATEGORY_PRIORITY[a.category] || 0);
    })
    .slice(0, AI_MAX_ISSUES);

  const batches = chunkArray(prioritized, AI_BATCH_SIZE);
  console.log(`[AI] Enriching ${prioritized.length}/${issues.length} issues in ${batches.length} batch(es) (concurrency ${AI_BATCH_CONCURRENCY})`);

  const batchResults = await runWithConcurrency(
    batches,
    AI_BATCH_CONCURRENCY,
    (batch) => enrichBatch({ owner, repo, number, batch })
  );

  const map = new Map();
  for (const entries of batchResults) {
    for (const entry of entries) {
      if (entry?.id) map.set(entry.id, entry);
    }
  }

  return issues.map((issue) => {
    const ai = map.get(issue.id);
    if (!ai) return issue;
    return {
      ...issue,
      aiExplanation: ai.aiExplanation || null,
      aiFixSuggestion: ai.aiFixSuggestion || null,
      aiFixCode: ai.aiFixCode || null,
      aiOptimizationImpact: ai.aiOptimizationImpact || issue.optimizationImpact || null,
      aiSecurityNote: ai.aiSecurityNote || null,
      aiSuggestedTests: ai.aiSuggestedTests || null,
      aiEnriched: true
    };
  });
}

export async function generatePrExecutiveSummary({ owner, repo, number, files = [], issues = [], summary = {} }) {
  const hasProvider = Boolean(process.env.OPENAI_API_KEY || (process.env.LLM_API_KEY && process.env.LLM_API_BASE));
  if (!hasProvider || !issues.length) {
    return null;
  }

  const compactIssues = issues.slice(0, 15).map((i) => ({
    severity: i.severity,
    category: i.category,
    type: i.type,
    file: i.file,
    message: i.message
  }));

  const prompt =
    `You are a principal engineer writing a crisp executive PR review summary for PR #${number} in ${owner}/${repo}.\n` +
    `Stats: ${files.length} files changed, ${summary.filesScanned ?? files.length} scanned, riskScore=${summary.riskScore ?? 0}, ` +
    `HIGH=${summary.severityDistribution?.HIGH ?? 0}, MEDIUM=${summary.severityDistribution?.MEDIUM ?? 0}, LOW=${summary.severityDistribution?.LOW ?? 0}.\n` +
    `Top findings: ${JSON.stringify(compactIssues)}\n\n` +
    `Write 3-4 concise plain-text/markdown bullet points covering:\n` +
    `- Overall risk verdict\n` +
    `- Most critical security or logic concerns (if any)\n` +
    `- Top performance/optimization wins\n` +
    `- Recommended action before merge.\n` +
    `Keep it under 120 words. No preamble.`;

  try {
    return await callGeminiRaw(prompt, 20000, null, {
      orgId: owner,
      repo: `${owner}/${repo}`,
      runId: `${owner}:${repo}:${number}`
    });
  } catch (err) {
    console.warn(`[AI] Executive summary generation skipped for PR #${number}: ${err.message}`);
    return null;
  }
}
