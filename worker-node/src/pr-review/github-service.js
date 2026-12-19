import { Octokit } from '@octokit/rest';
import { resolveIssueDiffLocation } from './analysis-engine.js';

const octokit = new Octokit({
  auth: process.env.GH_TOKEN
});

function normalizeFileStatus(status) {
  return status === 'removed' ? 'deleted' : status;
}

function decodeGitHubContent(encodedContent) {
  if (!encodedContent) return null;

  const text = Buffer.from(encodedContent.replace(/\n/g, ''), 'base64').toString('utf-8');

  // Skip obvious binary payloads so the analyzer does not scan gibberish.
  if (text.includes('\u0000')) {
    return null;
  }

  return text;
}

async function getPullRequestRefs({ owner, repo, pullNumber }) {
  const { data } = await octokit.rest.pulls.get({
    owner,
    repo,
    pull_number: pullNumber
  });

  return {
    headRef: data.head.ref,
    headSha: data.head.sha
  };
}

async function getFileContentAtRef({ owner, repo, path, ref }) {
  try {
    const { data } = await octokit.rest.repos.getContent({
      owner,
      repo,
      path,
      ref
    });

    if (Array.isArray(data) || data.type !== 'file') {
      return null;
    }

    return decodeGitHubContent(data.content);
  } catch (err) {
    const status = err?.status || err?.response?.status;

    if (status === 404 || status === 422) {
      return null;
    }

    console.warn(`[GitHub] Failed to fetch file contents for ${path}@${ref}: ${err.message}`);
    return null;
  }
}

export async function getPullRequestDetails({ owner, repo, pullNumber }) {
  if (!process.env.GH_TOKEN) {
    throw new Error('GH_TOKEN is not set in environment');
  }

  const { data } = await octokit.rest.pulls.get({
    owner,
    repo,
    pull_number: pullNumber
  });

  return {
    id: data.id,
    number: data.number,
    title: data.title,
    body: data.body || '',
    state: data.state,
    merged: Boolean(data.merged),
    mergedAt: data.merged_at,
    htmlUrl: data.html_url,
    author: data.user?.login || null,
    baseBranch: data.base?.ref || null,
    headBranch: data.head?.ref || null,
    headSha: data.head?.sha || null,
    labels: (data.labels || []).map((label) => label.name),
    additions: data.additions,
    deletions: data.deletions,
    changedFiles: data.changed_files
  };
}

const MAX_INLINE_COMMENTS = parseInt(process.env.MAX_INLINE_COMMENTS || '50', 10);
const GITHUB_FETCH_CONCURRENCY = parseInt(process.env.GITHUB_FETCH_CONCURRENCY || '6', 10);
const SKIP_CONTENT_EXT_RE = /\.(min\.js|min\.css|map|svg|png|jpg|jpeg|gif|webp|ico|woff2?|ttf|eot|pdf|zip|tar|gz|mp4|mp3|lock|snap|sum)$/i;

async function mapWithConcurrency(items, limit, workerFn) {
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

function detectCodeFenceLang(filename = '') {
  if (/\.tsx$/i.test(filename)) return 'tsx';
  if (/\.ts$/i.test(filename)) return 'ts';
  if (/\.jsx$/i.test(filename)) return 'jsx';
  if (/\.(js|mjs|cjs)$/i.test(filename)) return 'js';
  if (/\.py$/i.test(filename)) return 'python';
  if (/\.java$/i.test(filename)) return 'java';
  if (/\.go$/i.test(filename)) return 'go';
  if (/\.rs$/i.test(filename)) return 'rust';
  if (/\.ya?ml$/i.test(filename)) return 'yaml';
  if (/\.json$/i.test(filename)) return 'json';
  if (/\.sql$/i.test(filename)) return 'sql';
  if (/\.sh$/i.test(filename)) return 'bash';
  return 'js';
}

function shouldFetchFullContent(file, status) {
  if (status === 'deleted') return false;
  if (SKIP_CONTENT_EXT_RE.test(file.filename || '')) return false;
  return status === 'added' || !file.patch;
}

export async function getPullRequestFiles({ owner, repo, pullNumber, maxPages = 10 }) {
  if (!process.env.GH_TOKEN) {
    throw new Error('GH_TOKEN is not set in environment');
  }

  const refs = await getPullRequestRefs({ owner, repo, pullNumber });
  const allFiles = [];
  let page = 1;

  while (true) {
    const { data } = await octokit.rest.pulls.listFiles({
      owner,
      repo,
      pull_number: pullNumber,
      per_page: 100,
      page
    });

    allFiles.push(...data);

    if (data.length < 100 || page >= maxPages) {
      break;
    }

    page += 1;
  }

  return mapWithConcurrency(allFiles, GITHUB_FETCH_CONCURRENCY, async (file) => {
    const status = normalizeFileStatus(file.status);
    const enrichedFile = {
      filename: file.filename,
      previousFilename: file.previous_filename || null,
      status,
      additions: file.additions,
      deletions: file.deletions,
      changes: file.changes,
      patch: file.patch || null
    };

    if (shouldFetchFullContent(file, status)) {
      enrichedFile.content = await getFileContentAtRef({
        owner,
        repo,
        path: file.filename,
        ref: refs.headSha
      });
    }

    return enrichedFile;
  });
}


export async function postPullRequestReview({ owner, repo, pullNumber, event, body, comments = [], commitId = null }) {
  if (!process.env.GH_TOKEN) {
    throw new Error('GH_TOKEN is not set — cannot post GitHub review');
  }

  let resolvedCommitId = commitId;
  if (comments.length > 0 && !resolvedCommitId) {
    const refs = await getPullRequestRefs({ owner, repo, pullNumber });
    resolvedCommitId = refs.headSha;
  }

  const payload = {
    owner,
    repo,
    pull_number: pullNumber,
    event,
    body,
    ...(resolvedCommitId ? { commit_id: resolvedCommitId } : {}),
    ...(comments.length > 0 ? { comments } : {})
  };

  try {
    const { data } = await octokit.rest.pulls.createReview(payload);
    return {
      reviewId: data.id,
      htmlUrl: data.html_url,
      inlineCommentsPosted: comments.length
    };
  } catch (err) {
    const status = err?.status || err?.response?.status;
    if (status === 422 && comments.length > 0) {
      console.warn(`[GitHub] Inline comment line resolution failed (422): ${err.message}. Falling back to summary-only review.`);
      const { data } = await octokit.rest.pulls.createReview({
        owner,
        repo,
        pull_number: pullNumber,
        event,
        body
      });
      return {
        reviewId: data.id,
        htmlUrl: data.html_url,
        inlineCommentsPosted: 0
      };
    }
    throw err;
  }
}

function formatCategoryBadge(category) {
  switch (category) {
    case 'SECURITY_DIFF': return '🔒 Security Change';
    case 'CODE_ALIGNMENT': return '📐 Code Alignment';
    case 'OPTIMIZATION': return '⚡ Optimization';
    case 'SECURITY': return '🛡️ Security';
    case 'BUG_LOGIC': return '🐛 Bug / Logic';
    case 'PERFORMANCE': return '🚀 Performance';
    default: return `🔍 ${category}`;
  }
}

export function buildInlineReviewComments({ files = [], issues = [], maxComments = MAX_INLINE_COMMENTS }) {
  const fileMap = new Map(files.map((f) => [f.filename, f]));
  const severityIcon = { HIGH: '🔴', MEDIUM: '🟡', LOW: '🔵' };
  const severityRank = { HIGH: 3, MEDIUM: 2, LOW: 1 };
  const grouped = new Map();

  // Prioritize HIGH severity comments first so large PRs never drop critical findings
  const orderedIssues = [...issues].sort(
    (a, b) => (severityRank[b.severity] || 0) - (severityRank[a.severity] || 0)
  );

  for (const issue of orderedIssues) {
    if (!issue.file) continue;
    const file = fileMap.get(issue.file);
    if (!file?.patch) continue;

    const loc = (issue.line && issue.side)
      ? { line: issue.line, side: issue.side }
      : resolveIssueDiffLocation(file, issue);

    if (!loc || !loc.line) continue;

    const key = `${issue.file}::${loc.side}::${loc.line}`;
    if (!grouped.has(key) && grouped.size >= maxComments) {
      continue;
    }

    const icon = severityIcon[issue.severity] || '🔵';
    const catBadge = formatCategoryBadge(issue.category);
    const cweTag = issue.cwe ? ` (${issue.cwe})` : '';
    const fix = issue.aiFixCode || issue.fixCode;
    const explanation = issue.aiExplanation || issue.suggestion;
    const optImpact = issue.aiOptimizationImpact || issue.optimizationImpact;
    const secNote = issue.aiSecurityNote;
    const lang = detectCodeFenceLang(issue.file);

    const parts = [
      `**${icon} ${issue.severity} · ${catBadge}** — \`${issue.type}\`${cweTag}`,
      ``,
      issue.message
    ];

    if (explanation) {
      parts.push(``, `> 💡 ${explanation}`);
    }

    if (secNote) {
      parts.push(`> 🔒 **Security:** ${secNote}`);
    }

    if (optImpact) {
      parts.push(`> ⚡ **Optimization Impact:** ${optImpact}`);
    }

    if (fix) {
      parts.push(``, `**Suggested Fix:**`, `\`\`\`${lang}`, fix.trim(), `\`\`\``);
    }

    if (issue.aiSuggestedTests) {
      parts.push(
        ``,
        `<details><summary>🧪 Suggested Unit Test</summary>`,
        ``,
        `\`\`\`${lang}`,
        issue.aiSuggestedTests.trim(),
        `\`\`\``,
        `</details>`
      );
    }

    const commentText = parts.join('\n');

    if (grouped.has(key)) {
      grouped.get(key).body += `\n\n---\n\n${commentText}`;
    } else {
      grouped.set(key, {
        path: issue.file,
        line: loc.line,
        side: loc.side,
        body: commentText
      });
    }
  }

  return Array.from(grouped.values());
}

export async function postPullRequestComment({ owner, repo, pullNumber, body }) {
  if (!process.env.GH_TOKEN) {
    throw new Error('GH_TOKEN is not set — cannot post GitHub comment');
  }

  const { data } = await octokit.rest.issues.createComment({
    owner,
    repo,
    issue_number: pullNumber,
    body
  });

  return {
    commentId: data.id,
    htmlUrl: data.html_url
  };
}

export async function createDraftRelease({ owner, repo, tagName, targetCommitish, name, body }) {
  if (!process.env.GH_TOKEN) {
    throw new Error('GH_TOKEN is not set — cannot create GitHub release');
  }

  if (!tagName) {
    throw new Error('tagName is required to create a GitHub release draft');
  }

  const { data } = await octokit.rest.repos.createRelease({
    owner,
    repo,
    tag_name: tagName,
    target_commitish: targetCommitish,
    name: name || tagName,
    body,
    draft: true,
    prerelease: false
  });

  return {
    releaseId: data.id,
    htmlUrl: data.html_url,
    uploadUrl: data.upload_url
  };
}

export function buildReviewBody({ summary, issues, riskScore, shouldReject = true, inlineCount = 0, executiveSummary = null }) {
  const effectiveRiskScore = riskScore ?? summary?.riskScore ?? 0;
  const HIGH = issues.filter((i) => i.severity === 'HIGH');
  const MEDIUM = issues.filter((i) => i.severity === 'MEDIUM');
  const LOW = issues.filter((i) => i.severity === 'LOW');

  function renderIssues(list) {
    return list
      .map((i) => {
        const fix = i.aiFixSuggestion || i.suggestion || '';
        const lineSuffix = i.line ? `:${i.line}` : '';
        const cweSuffix = i.cwe ? ` (${i.cwe})` : '';
        const opt = i.aiOptimizationImpact || i.optimizationImpact;
        return (
          `- **[${i.category}] ${i.type}**${cweSuffix} in \`${i.file || 'unknown'}${lineSuffix}\`\n` +
          `  > ${i.message}\n` +
          (fix ? `  > 💡 _${fix}_\n` : '') +
          (opt ? `  > ⚡ _${opt}_\n` : '')
        );
      })
      .join('\n');
  }

  const sections = [];

  if (HIGH.length) {
    sections.push(`### 🔴 HIGH Severity (${HIGH.length})\n\n${renderIssues(HIGH)}`);
  }
  if (MEDIUM.length) {
    const medBody = renderIssues(MEDIUM);
    sections.push(
      MEDIUM.length > 8
        ? `<details><summary><b>🟡 MEDIUM Severity (${MEDIUM.length})</b> — click to expand</summary>\n\n${medBody}\n</details>`
        : `### 🟡 MEDIUM Severity (${MEDIUM.length})\n\n${medBody}`
    );
  }
  if (LOW.length) {
    const lowBody = renderIssues(LOW);
    sections.push(
      LOW.length > 5
        ? `<details><summary><b>🔵 LOW Severity (${LOW.length})</b> — click to expand</summary>\n\n${lowBody}\n</details>`
        : `### 🔵 LOW Severity (${LOW.length})\n\n${lowBody}`
    );
  }

  const heading = shouldReject
    ? `## 🤖 AI Code Review — Changes Requested`
    : `## 🤖 AI Code Review — Inline Diff Insights`;

  const banner = shouldReject
    ? `> **Risk Score: ${effectiveRiskScore}** — This PR has been flagged because its risk score or HIGH severity count exceeds the merge threshold.`
    : `> **Risk Score: ${effectiveRiskScore}** — ${inlineCount} inline comment(s) posted directly on the diff.`;

  const statsTable = [
    `| Metric | Value |`,
    `| :--- | :--- |`,
    `| Risk Score | **${effectiveRiskScore}** |`,
    `| Findings | **${summary.totalIssues}** (${HIGH.length} High · ${MEDIUM.length} Med · ${LOW.length} Low) |`,
    `| Files Scanned | **${summary.filesScanned ?? summary.filesAffected.length}**${summary.filesSkipped ? ` (${summary.filesSkipped} skipped)` : ''} |`,
    `| Inline Comments | **${inlineCount}** |`,
    ...(summary.durationMs != null ? [`| Analysis Time | **${summary.durationMs} ms** |`] : [])
  ].join('\n');

  const hotspots = summary.topHotspots?.length
    ? `\n### 🔥 Top Hotspot Files\n\n` +
      summary.topHotspots
        .map((h) => `- \`${h.file}\` — ${h.count} issue(s) (${h.high} High, ${h.medium} Med, ${h.low} Low)`)
        .join('\n')
    : '';

  const execBlock = executiveSummary
    ? `\n### Executive Summary\n\n${executiveSummary.trim()}\n`
    : '';

  return [
    heading,
    ``,
    banner,
    execBlock,
    statsTable,
    hotspots,
    ``,
    sections.join('\n\n'),
    ``,
    `---`,
    `_Posted automatically by Forgeflow AI Code Review Engine._`
  ].filter((part) => part !== undefined).join('\n');
}

/**
 * Get branch and head info for a PR.
 */
export async function getPullRequestBranch({ owner, repo, pullNumber }) {
  const { headRef, headSha } = await getPullRequestRefs({ owner, repo, pullNumber });
  return {
    ref: headRef,
    sha: headSha
  };
}

export async function applyPullRequestFix({ owner, repo, pullNumber, filename, oldSnippet, newSnippet }) {
  if (!process.env.GH_TOKEN) {
    throw new Error('GH_TOKEN is not set');
  }

  const { ref } = await getPullRequestBranch({ owner, repo, pullNumber });

  const { data: fileData } = await octokit.rest.repos.getContent({
    owner,
    repo,
    path: filename,
    ref
  });

  const content = Buffer.from(fileData.content, 'base64').toString('utf-8');

  const normalizedOldSnippet = normalizeSnippet(oldSnippet);
  const replacementSnippet = extractReplacementSnippet(newSnippet);

  if (!normalizedOldSnippet) {
    throw new Error(`No source code snippet was available for ${filename}, so the fix cannot be applied automatically.`);
  }

  if (!replacementSnippet) {
    throw new Error(`No replacement code was available for ${filename}, so the fix cannot be applied automatically.`);
  }

  const match = findSnippetMatch(content, normalizedOldSnippet);
  if (!match) {
    throw new Error(`Could not find the exact code snippet in ${filename} to apply the fix.`);
  }

  const newContent =
    content.slice(0, match.start) +
    applyIndentation(replacementSnippet, match.indent) +
    content.slice(match.end);

  await octokit.rest.repos.createOrUpdateFileContents({
    owner,
    repo,
    path: filename,
    message: `🤖 AI Fix: Address issue in ${filename}`,
    content: Buffer.from(newContent).toString('base64'),
    sha: fileData.sha,
    branch: ref
  });

  return { ok: true, filename };
}

function normalizeSnippet(snippet) {
  if (!snippet || typeof snippet !== 'string') return null;
  return snippet.replace(/\r\n/g, '\n').trim();
}

function extractReplacementSnippet(snippet) {
  const normalized = normalizeSnippet(snippet);
  if (!normalized) return null;

  const afterMarker = normalized.match(/(?:^|\n)(?:\/\/|#)\s*After[^\n]*\n([\s\S]+)$/);
  if (afterMarker?.[1]) {
    return afterMarker[1].trim();
  }

  return normalized;
}

function findSnippetMatch(content, snippet) {
  if (content.includes(snippet)) {
    const start = content.indexOf(snippet);
    return {
      start,
      end: start + snippet.length,
      indent: getLineIndent(content, start)
    };
  }

  const targetLines = snippet.split('\n').map((line) => line.trim());
  const contentLines = content.split('\n');

  for (let startLine = 0; startLine <= contentLines.length - targetLines.length; startLine += 1) {
    const slice = contentLines.slice(startLine, startLine + targetLines.length);
    const matches = slice.every((line, index) => line.trim() === targetLines[index]);

    if (!matches) continue;

    const start = contentLines
      .slice(0, startLine)
      .reduce((total, line) => total + line.length + 1, 0);
    const matchedText = slice.join('\n');

    return {
      start,
      end: start + matchedText.length,
      indent: slice[0].match(/^\s*/)?.[0] || ''
    };
  }

  return null;
}

function getLineIndent(content, index) {
  const lineStart = content.lastIndexOf('\n', index - 1) + 1;
  const line = content.slice(lineStart, content.indexOf('\n', index) === -1 ? content.length : content.indexOf('\n', index));
  return line.match(/^\s*/)?.[0] || '';
}

function applyIndentation(snippet, indent) {
  const lines = stripCommonIndentation(snippet).split('\n');
  return lines
    .map((line) => (line.trim().length === 0 ? line : `${indent}${line}`))
    .join('\n');
}

function stripCommonIndentation(snippet) {
  const lines = snippet.split('\n');
  const indents = lines
    .filter((line) => line.trim().length > 0)
    .map((line) => (line.match(/^\s*/) || [''])[0].length);

  const commonIndent = indents.length ? Math.min(...indents) : 0;
  if (commonIndent === 0) return snippet;

  return lines.map((line) => line.slice(commonIndent)).join('\n');
}
