import React, { useState, useEffect } from 'react'
import {
  ShieldAlert, CheckCircle, RefreshCw, MessageSquare, Play,
  Send, ExternalLink, Code2, X, GitCompare, Zap, Lock, FileText, Download, FlaskConical, Search, Plus, Trash2
} from 'lucide-react'

const DIFF_CATEGORIES = new Set(['CODE_ALIGNMENT', 'SECURITY_DIFF', 'OPTIMIZATION'])

function categoryIcon(category: string) {
  if (category === 'SECURITY_DIFF') return <Lock size={14} strokeWidth={1.5} style={{ color: 'var(--negative)' }} />
  if (category === 'CODE_ALIGNMENT') return <GitCompare size={14} strokeWidth={1.5} style={{ color: 'var(--warning)' }} />
  if (category === 'OPTIMIZATION') return <Zap size={14} strokeWidth={1.5} style={{ color: 'var(--accent-ink)' }} />
  return <ShieldAlert size={14} strokeWidth={1.5} style={{ color: 'var(--ink-muted)' }} />
}

function categoryLabel(category: string) {
  if (category === 'SECURITY_DIFF') return { label: 'Security change', bg: 'var(--negative-bg)', border: 'var(--negative-border)', text: 'var(--negative)' }
  if (category === 'CODE_ALIGNMENT') return { label: 'Code alignment', bg: 'var(--warning-bg)', border: 'var(--warning-border)', text: 'var(--warning)' }
  if (category === 'OPTIMIZATION') return { label: 'Optimization', bg: 'var(--accent-soft)', border: 'var(--line-strong)', text: 'var(--accent)' }
  return { label: category, bg: 'var(--surface-subtle)', border: 'var(--line)', text: 'var(--ink)' }
}

interface Issue {
  id: string
  category: string
  type: string
  severity: 'HIGH' | 'MEDIUM' | 'LOW'
  cwe?: string
  file?: string
  line?: number
  side?: 'LEFT' | 'RIGHT'
  message: string
  codeSnippet?: string
  fixCode?: string
  optimizationImpact?: string
  aiExplanation?: string
  aiFixCode?: string
  aiFixSuggestion?: string
  aiOptimizationImpact?: string
  aiSecurityNote?: string
  aiSuggestedTests?: string
  aiEnriched?: boolean
}

interface PRReview {
  id: string
  owner: string
  repo: string
  number: number
  status: 'PENDING' | 'COMPLETED' | 'ERROR' | 'REJECTED'
  errorMessage?: string
  createdAt: string
  githubReviewStatus?: string
  githubReviewUrl?: string
  inlineCommentsCount?: number
  summary: {
    totalIssues: number
    riskScore: number
    severityDistribution: { HIGH: number; MEDIUM: number; LOW: number }
    categoryDistribution?: Record<string, number>
    filesAffected: string[]
    topHotspots?: Array<{ file: string; count: number; high: number; medium: number; low: number }>
    filesScanned?: number
    filesSkipped?: number
    astParseCount?: number
    durationMs?: number
    aiEnrichedCount?: number
    executiveSummary?: string | null
  }
  files: Array<{
    filename: string
    status: string
    additions: number
    deletions: number
    patch?: string
  }>
  issues: Issue[]
}

interface ChatMessage {
  role: 'user' | 'assistant'
  text: string
}

interface IssueCardProps {
  issue: Issue
  fixingId: string | null
  onApplyFix: (issue: Issue) => void
  isDiff?: boolean
}

function IssueCard({ issue, fixingId, onApplyFix, isDiff = false }: IssueCardProps) {
  const severityClass = issue.severity === 'HIGH' ? 'severity-high' : issue.severity === 'MEDIUM' ? 'severity-medium' : ''
  const severityBadgeClass = issue.severity === 'HIGH' ? 'high' : issue.severity === 'MEDIUM' ? 'medium' : ''

  return (
    <div className={`pr-issue-card ${severityClass}`}>
      <div className="pr-issue-head">
        <div style={{ flex: 1, minWidth: 0 }}>
          <span className="pr-issue-meta">
            {isDiff && categoryIcon(issue.category)}
            {issue.category} · {issue.type} {issue.file && `(${issue.file}${issue.line ? `:${issue.line}` : ''})`}
          </span>
          <h4 className="pr-issue-message">{issue.message}</h4>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          {issue.cwe && (
            <span className="pr-cwe-badge">{issue.cwe}</span>
          )}
          <span className={`pr-severity-badge ${severityBadgeClass}`}>
            {issue.severity}
          </span>
        </div>
      </div>

      {issue.aiExplanation && (
        <p className="pr-issue-explanation">{issue.aiExplanation}</p>
      )}

      {(issue.aiSecurityNote || issue.aiOptimizationImpact || issue.optimizationImpact) && (
        <div className="pr-note-row">
          {issue.aiSecurityNote && (
            <div className="pr-note-box security">
              <Lock size={13} strokeWidth={1.5} />
              <span>{issue.aiSecurityNote}</span>
            </div>
          )}
          {(issue.aiOptimizationImpact || issue.optimizationImpact) && (
            <div className="pr-note-box optimization">
              <Zap size={13} strokeWidth={1.5} />
              <span>{issue.aiOptimizationImpact || issue.optimizationImpact}</span>
            </div>
          )}
        </div>
      )}

      {issue.codeSnippet && (
        isDiff ? (
          <div className="pr-diff-block">
            <div className="pr-diff-bar">Diff context</div>
            <pre className="pr-diff-pre">
              {issue.codeSnippet.split('\n').map((line, i) => (
                <div key={i} style={{
                  color: line.startsWith('// REMOVED') || line.startsWith('-') ? '#fca5a5'
                    : line.startsWith('// ADDED') || line.startsWith('+') ? '#86efac'
                      : 'var(--terminal-text)',
                  background: line.startsWith('// REMOVED') || line.startsWith('-') ? 'rgba(239,68,68,0.1)'
                    : line.startsWith('// ADDED') || line.startsWith('+') ? 'rgba(34,197,94,0.1)'
                      : 'transparent'
                }}>
                  {line}
                </div>
              ))}
            </pre>
          </div>
        ) : (
          <div className="pr-diff-block">
            <div className="pr-diff-bar">Context</div>
            <pre className="pr-diff-pre"><code>{issue.codeSnippet}</code></pre>
          </div>
        )
      )}

      {(issue.aiFixCode || issue.fixCode) && (
        <div className="pr-fix-box">
          <div className="pr-fix-head">
            <span>{isDiff ? 'Suggested fix' : 'Remediation patch'}</span>
            <button
              className="primary compact"
              style={{ height: 32, padding: '0 12px', fontSize: 12 }}
              onClick={() => onApplyFix(issue)}
              disabled={fixingId === issue.id}
            >
              <Code2 size={14} strokeWidth={1.5} /> {fixingId === issue.id ? 'Committing...' : 'Apply fix'}
            </button>
          </div>
          <pre className="mono" style={{ margin: 0, color: 'var(--ink)', fontSize: 12, overflowX: 'auto' }}>
            <code>{issue.aiFixCode || issue.fixCode}</code>
          </pre>
        </div>
      )}

      {issue.aiSuggestedTests && (
        <div className="pr-test-box">
          <div className="pr-test-head">
            <FlaskConical size={14} strokeWidth={1.5} /> Suggested unit test suite
          </div>
          <pre className="mono" style={{ margin: 0, color: 'var(--ink-secondary)', fontSize: 12, overflowX: 'auto' }}>
            <code>{issue.aiSuggestedTests}</code>
          </pre>
        </div>
      )}
    </div>
  )
}

interface AutoReviewRule {
  id: string
  repository: string
  eventType: string
  matchValue: string
  agentSlug: string
  enabled: boolean
  autoRun: boolean
}

interface PrReviewViewProps {
  orgId?: string
}

export function PrReviewView({ orgId = 'demo-org' }: PrReviewViewProps) {
  const [reviews, setReviews] = useState<PRReview[]>([])
  const [selectedReviewId, setSelectedReviewId] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  // Auto PR Review rules state
  const [autoRules, setAutoRules] = useState<AutoReviewRule[]>([])
  const [autoRuleRepo, setAutoRuleRepo] = useState('')
  const [savingRule, setSavingRule] = useState(false)
  const [autoPanelOpen, setAutoPanelOpen] = useState(false)
  const [connectedRepos, setConnectedRepos] = useState<string[]>([])

  const orgHeaders = { 'X-Org-Id': orgId || 'demo-org', 'Content-Type': 'application/json' }

  // Trigger form
  const [owner, setOwner] = useState('SolankiDhruvraj')
  const [repo, setRepo] = useState('sample-repo')
  const [pullNumber, setPullNumber] = useState('')
  const [triggering, setTriggering] = useState(false)
  const [statusMessage, setStatusMessage] = useState<{ text: string; isError?: boolean } | null>(null)

  // Apply fix state
  const [fixingId, setFixingId] = useState<string | null>(null)
  const [fixSuccess, setFixSuccess] = useState<string | null>(null)

  // Chat Drawer, Report & Filter state
  const [chatOpen, setChatOpen] = useState(false)
  const [reportOpen, setReportOpen] = useState(false)
  const [severityFilter, setSeverityFilter] = useState<'ALL' | 'HIGH' | 'MEDIUM' | 'LOW'>('ALL')
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL')
  const [searchQuery, setSearchQuery] = useState('')
  const [chatInput, setChatInput] = useState('')
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([
    { role: 'assistant', text: 'Ask about this pull request diff, security findings, or suggested fixes.' }
  ])
  const [sendingChat, setSendingChat] = useState(false)

  const selectedReview = reviews.find(r => r.id === selectedReviewId) || reviews[0] || null

  const buildMarkdownReport = (review: PRReview) => {
    const high = review.summary?.severityDistribution?.HIGH || 0
    const med = review.summary?.severityDistribution?.MEDIUM || 0
    const low = review.summary?.severityDistribution?.LOW || 0
    const lines: string[] = [
      `# PR Audit Report: ${review.owner}/${review.repo} #${review.number}`,
      ``,
      `- **Status:** ${review.status}`,
      `- **Risk Score:** ${review.summary?.riskScore ?? 0}`,
      `- **Total Violations:** ${review.issues?.length ?? 0} (HIGH: ${high}, MEDIUM: ${med}, LOW: ${low})`,
      `- **Files Changed:** ${review.files?.length ?? 0}`,
      review.summary?.filesScanned != null ? `- **Files Scanned:** ${review.summary.filesScanned} (${review.summary.filesSkipped ?? 0} skipped)` : '',
      review.summary?.durationMs != null ? `- **Analysis Duration:** ${review.summary.durationMs} ms` : '',
      review.summary?.aiEnrichedCount ? `- **AI Enriched Findings:** ${review.summary.aiEnrichedCount}` : '',
      review.githubReviewUrl ? `- **GitHub Review URL:** ${review.githubReviewUrl}` : '',
      review.summary?.executiveSummary ? `\n## Executive Summary\n\n${review.summary.executiveSummary}` : '',
      ``,
      `## Files Changed`,
      ...(review.files && review.files.length > 0
        ? review.files.map(f => `- \`${f.filename}\` (${f.status}, +${f.additions} / -${f.deletions})`)
        : ['- None recorded']),
      ``,
      `## Findings`,
      ...(review.issues && review.issues.length > 0
        ? review.issues.flatMap((issue, idx) => [
            `### ${idx + 1}. [${issue.severity}] ${issue.category} · ${issue.type}${issue.cwe ? ` (${issue.cwe})` : ''}`,
            issue.file ? `- **Location:** \`${issue.file}${issue.line ? `:${issue.line}` : ''}\`` : '',
            `- **Message:** ${issue.message}`,
            issue.aiSecurityNote ? `- **Security Note:** ${issue.aiSecurityNote}` : '',
            (issue.aiOptimizationImpact || issue.optimizationImpact) ? `- **Optimization Impact:** ${issue.aiOptimizationImpact || issue.optimizationImpact}` : '',
            issue.aiFixSuggestion ? `- **AI Fix Suggestion:** ${issue.aiFixSuggestion}` : '',
            ``
          ].filter(Boolean))
        : ['Zero violations detected.'])
    ]
    return lines.filter(l => l !== undefined).join('\n')
  }

  const downloadReport = (review: PRReview) => {
    const md = buildMarkdownReport(review)
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `pr-audit-${review.owner}-${review.repo}-pr${review.number}.md`
    a.click()
    URL.revokeObjectURL(url)
  }

  const fetchReviews = async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/pr-reviews')
      if (res.ok) {
        const data = await res.json()
        setReviews(data)
        if (!selectedReviewId && data.length > 0) {
          setSelectedReviewId(data[0].id)
        }
      }
    } catch {
      // Fallback
    } finally {
      setLoading(false)
    }
  }

  const fetchAutoRules = async () => {
    try {
      const [rulesRes, reposRes] = await Promise.all([
        fetch('/api/github/rules', { headers: orgHeaders }),
        fetch('/api/github/repos', { headers: orgHeaders })
      ])
      if (rulesRes.ok) {
        const allRules: AutoReviewRule[] = await rulesRes.json()
        setAutoRules(allRules.filter(r => r.agentSlug === 'pr-review'))
      }
      if (reposRes.ok) {
        const repos: Array<{ fullName: string }> = await reposRes.json()
        setConnectedRepos(repos.map(r => r.fullName))
      }
    } catch {
      // Non-blocking fallback
    }
  }

  useEffect(() => {
    fetchReviews()
    fetchAutoRules()
  }, [orgId])

  const handleEnableAutoReview = async (e: React.FormEvent) => {
    e.preventDefault()
    const targetRepo = (autoRuleRepo || `${owner.trim()}/${repo.trim()}`).trim()
    if (!targetRepo) return

    setSavingRule(true)
    setStatusMessage(null)
    try {
      const res = await fetch('/api/github/rules', {
        method: 'POST',
        headers: orgHeaders,
        body: JSON.stringify({
          repository: targetRepo,
          eventType: 'pull_request.opened',
          matchValue: '*',
          agentSlug: 'pr-review',
          enabled: true,
          autoRun: true
        })
      })
      if (res.ok) {
        const created: AutoReviewRule = await res.json()
        setAutoRules(prev => [created, ...prev.filter(r => r.id !== created.id)])
        setAutoRuleRepo('')
        setStatusMessage({ text: `Automatic PR review enabled for ${targetRepo} (on PR open & update)` })
      } else {
        const err = await res.json().catch(() => ({}))
        setStatusMessage({ text: err.message || err.error || 'Failed to save auto-review rule', isError: true })
      }
    } catch (err: any) {
      setStatusMessage({ text: err.message || 'Network error saving auto-review rule', isError: true })
    } finally {
      setSavingRule(false)
    }
  }

  const handleToggleAutoRule = async (rule: AutoReviewRule) => {
    try {
      const res = await fetch(`/api/github/rules/${rule.id}`, {
        method: 'PATCH',
        headers: orgHeaders,
        body: JSON.stringify({ enabled: !rule.enabled, autoRun: !rule.enabled })
      })
      if (res.ok) {
        const updated: AutoReviewRule = await res.json()
        setAutoRules(prev => prev.map(r => (r.id === updated.id ? updated : r)))
      }
    } catch {
      // Ignore transient error
    }
  }

  const handleDeleteAutoRule = async (ruleId: string) => {
    try {
      const res = await fetch(`/api/github/rules/${ruleId}`, {
        method: 'DELETE',
        headers: orgHeaders
      })
      if (res.ok) {
        setAutoRules(prev => prev.filter(r => r.id !== ruleId))
      }
    } catch {
      // Ignore transient error
    }
  }

  // Auto-poll if review is pending
  useEffect(() => {
    if (selectedReview?.status === 'PENDING') {
      const interval = setInterval(fetchReviews, 3000)
      return () => clearInterval(interval)
    }
  }, [selectedReview?.status])

  const handleTriggerAudit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!owner.trim() || !repo.trim() || !pullNumber.trim()) return

    setTriggering(true)
    setStatusMessage(null)

    try {
      const res = await fetch('/api/pr-reviews/trigger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          owner: owner.trim(),
          repo: repo.trim(),
          pullNumber: Number(pullNumber)
        })
      })

      const data = await res.json()
      if (res.ok && data.review) {
        setStatusMessage({ text: `Analysis started for PR #${pullNumber}. Auditing static AST and security rules` })
        setReviews(prev => [data.review, ...prev.filter(r => r.id !== data.review.id)])
        setSelectedReviewId(data.review.id)
      } else {
        setStatusMessage({ text: data.error || 'Failed to trigger review', isError: true })
      }
    } catch (err: any) {
      setStatusMessage({ text: err.message || 'Network error triggering review', isError: true })
    } finally {
      setTriggering(false)
    }
  }

  const handleApplyFix = async (issue: Issue) => {
    if (!selectedReview) return
    setFixingId(issue.id)
    setFixSuccess(null)

    try {
      const res = await fetch('/api/pr-reviews/apply-fix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          owner: selectedReview.owner,
          repo: selectedReview.repo,
          pullNumber: selectedReview.number,
          filename: issue.file,
          oldSnippet: issue.codeSnippet,
          newSnippet: issue.aiFixCode || issue.fixCode
        })
      })

      const data = await res.json()
      if (res.ok) {
        setFixSuccess(`Committed fix to ${issue.file || 'PR branch'}`)
      } else {
        alert(data.error || 'Failed to apply fix')
      }
    } catch (err: any) {
      alert(err.message || 'Error applying fix')
    } finally {
      setFixingId(null)
    }
  }

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!chatInput.trim() || sendingChat || !selectedReview) return

    const question = chatInput.trim()
    setChatMessages(prev => [...prev, { role: 'user', text: question }])
    setChatInput('')
    setSendingChat(true)

    try {
      const res = await fetch('/api/pr-reviews/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          owner: selectedReview.owner,
          repo: selectedReview.repo,
          pullNumber: selectedReview.number,
          question
        })
      })

      const data = await res.json()
      if (res.ok && data.answer) {
        setChatMessages(prev => [...prev, { role: 'assistant', text: data.answer }])
      } else {
        setChatMessages(prev => [...prev, { role: 'assistant', text: `Error: ${data.error || 'Unable to generate response'}` }])
      }
    } catch (err: any) {
      setChatMessages(prev => [...prev, { role: 'assistant', text: `Network error: ${err.message}` }])
    } finally {
      setSendingChat(false)
    }
  }

  return (
    <section className="section section-compact-top pr-page">
      {/* ── Trigger Audit Header Panel ── */}
      <div className="panel-card">
        <div className="pr-header-top">
          <div>
            <span className="kicker">PR audit & remediation</span>
            <h2>PR insights & automated code review</h2>
            <p className="pr-header-sub">
              Multi-vector static AST analysis with vulnerability remediation and branch commits
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              className={autoPanelOpen ? 'primary compact' : 'secondary compact'}
              type="button"
              onClick={() => setAutoPanelOpen(!autoPanelOpen)}
            >
              <Zap size={14} strokeWidth={1.5}/> Auto-Review ({autoRules.filter(r => r.enabled).length})
            </button>
            <button className="secondary compact" onClick={fetchReviews} disabled={loading}>
              <RefreshCw size={14} strokeWidth={1.5} className={loading ? 'animate-spin' : ''}/> Sync Audits
            </button>
          </div>
        </div>

        {autoPanelOpen && (
          <div className="pr-autorule-panel">
            <div className="pr-autorule-head">
              <div>
                <h4>Automatic PR Review Rules</h4>
                <p>Automatically run PR review when a pull request is opened, reopened, or updated via GitHub webhook.</p>
              </div>
            </div>

            <form className="pr-autorule-form" onSubmit={handleEnableAutoReview}>
              <label className="field">
                <span className="pr-autorule-label">
                  Repository (<code>owner/repo</code> or <code>*</code> for all)
                </span>
                <input
                  list="pr-connected-repos"
                  value={autoRuleRepo}
                  onChange={e => setAutoRuleRepo(e.target.value)}
                  placeholder={`${owner.trim() || 'owner'}/${repo.trim() || 'repo'}`}
                />
                <datalist id="pr-connected-repos">
                  <option value="*" />
                  {connectedRepos.map(fullName => (
                    <option key={fullName} value={fullName} />
                  ))}
                </datalist>
              </label>
              <button className="primary compact" type="submit" disabled={savingRule} style={{ height: 40 }}>
                <Plus size={14} strokeWidth={1.5}/> {savingRule ? 'Saving...' : 'Enable Auto-Review'}
              </button>
            </form>

            {autoRules.length === 0 ? (
              <div className="pr-autorule-empty">
                No automatic PR review rules configured yet. Add a repository above or use <code>*</code> for all connected repos.
              </div>
            ) : (
              <div className="pr-autorule-list">
                {autoRules.map(rule => (
                  <div className="pr-autorule-item" key={rule.id}>
                    <div style={{ minWidth: 0 }}>
                      <span className="mono pr-autorule-repo">{rule.repository}</span>
                      <span className="pr-autorule-meta">on pull request opened / updated</span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <button
                        type="button"
                        className={`pr-filter-pill ${rule.enabled ? 'active' : ''}`}
                        onClick={() => handleToggleAutoRule(rule)}
                      >
                        {rule.enabled ? 'Enabled' : 'Paused'}
                      </button>
                      <button
                        type="button"
                        className="secondary compact"
                        style={{ padding: '0 8px', height: 28 }}
                        onClick={() => handleDeleteAutoRule(rule.id)}
                        title="Remove auto-review rule"
                      >
                        <Trash2 size={13} strokeWidth={1.5} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <form className="pr-trigger-form" onSubmit={handleTriggerAudit}>
          <label className="field">
            Repo owner
            <input
              value={owner}
              onChange={e => setOwner(e.target.value)}
              placeholder="SolankiDhruvraj"
              required
            />
          </label>
          <label className="field">
            Repository
            <input
              value={repo}
              onChange={e => setRepo(e.target.value)}
              placeholder="sample-repo"
              required
            />
          </label>
          <label className="field">
            PR number
            <input
              type="number"
              min="1"
              value={pullNumber}
              onChange={e => setPullNumber(e.target.value)}
              placeholder="8"
              required
            />
          </label>
          <button className="primary compact" type="submit" disabled={triggering}>
            <Play size={14} strokeWidth={1.5}/> {triggering ? 'Auditing PR...' : 'Run PR Analysis'}
          </button>
        </form>

        {statusMessage && (
          <div className={statusMessage.isError ? 'banner-error' : 'banner-success'} style={{ marginTop: 16 }}>
            {statusMessage.text}
          </div>
        )}
      </div>

      {/* ── Main Layout: Audits list on left, Details on right ── */}
      <div className="pr-layout-grid">
        {/* Left Column: Recent Audits */}
        <div className="panel-card-compact pr-sidebar">
          <h3 className="pr-sidebar-title">Recent PR audits</h3>
          {reviews.length === 0 ? (
            <div className="pr-empty-detail" style={{ padding: '24px 0' }}>
              No PR reviews found. Enter a PR above and click "Run PR Analysis"
            </div>
          ) : (
            reviews.map(r => {
              const isSelected = selectedReview?.id === r.id
              const highCount = r.summary?.severityDistribution?.HIGH || 0
              const medCount = r.summary?.severityDistribution?.MEDIUM || 0
              const lowCount = r.summary?.severityDistribution?.LOW || 0
              const riskScore = r.summary?.riskScore || 0

              return (
                <div
                  key={r.id}
                  onClick={() => setSelectedReviewId(r.id)}
                  className={`pr-audit-item ${isSelected ? 'selected' : ''}`}
                >
                  <div className="pr-audit-head">
                    <span className="pr-audit-repo">
                      {r.owner}/{r.repo} #{r.number}
                    </span>
                    <span className={`pr-risk-badge ${riskScore > 10 ? 'high' : ''}`}>
                      Risk {riskScore}
                    </span>
                  </div>

                  <div className="pr-severity-row">
                    <span className="pr-severity-item" style={{ color: 'var(--negative)' }}>
                      <span className="status-dot negative" /> {highCount} High
                    </span>
                    <span className="pr-severity-item" style={{ color: 'var(--warning)' }}>
                      <span className="status-dot warning" /> {medCount} Med
                    </span>
                    <span className="pr-severity-item" style={{ color: 'var(--ink-muted)' }}>
                      {lowCount} Low
                    </span>
                  </div>
                </div>
              )
            })
          )}
        </div>

        {/* Right Column: Review Details */}
        <div className="panel-card pr-detail-panel">
          {!selectedReview ? (
            <div className="pr-empty-detail">
              Select an audit from the left or trigger an analysis to inspect detected issues
            </div>
          ) : selectedReview.status === 'PENDING' ? (
            <div className="pr-empty-detail">
              <ShieldAlert size={28} strokeWidth={1.5} style={{ color: 'var(--accent-ink)', marginBottom: 12 }} />
              <h3 style={{ margin: 0, fontSize: 18, fontWeight: 500, color: 'var(--ink)' }}>PR analysis underway</h3>
              <p style={{ color: 'var(--ink-secondary)', fontSize: 14, marginTop: 8 }}>
                Fetching git diff, running multi-vector AST analyzer, and preparing fixes
              </p>
            </div>
          ) : (
            <div>
              {/* Review Header Stats */}
              <div className="pr-detail-header">
                <div>
                  <h3>
                    {selectedReview.owner}/{selectedReview.repo} · Pull Request #{selectedReview.number}
                  </h3>
                  <div className="pr-detail-meta">
                    Status: <b style={{ fontWeight: 500, color: selectedReview.status === 'REJECTED' ? 'var(--negative)' : 'var(--positive)' }}>{selectedReview.status}</b>
                    {' '}· {selectedReview.files?.length || 0} files changed · {selectedReview.issues?.length || 0} violations
                    {typeof selectedReview.inlineCommentsCount === 'number' && selectedReview.inlineCommentsCount > 0 && (
                      <> · <b style={{ fontWeight: 500, color: 'var(--accent-ink)' }}>{selectedReview.inlineCommentsCount} GitHub inline comment(s)</b></>
                    )}
                  </div>
                </div>

                <div className="pr-detail-actions">
                  <button
                    className="secondary compact"
                    onClick={() => setReportOpen(!reportOpen)}
                  >
                    <FileText size={14} strokeWidth={1.5}/> {reportOpen ? 'Hide Report' : 'View Report'}
                  </button>
                  <button
                    className="secondary compact"
                    onClick={() => downloadReport(selectedReview)}
                  >
                    <Download size={14} strokeWidth={1.5}/> Download .md
                  </button>
                  <button
                    className="primary compact"
                    onClick={() => setChatOpen(!chatOpen)}
                  >
                    <MessageSquare size={14} strokeWidth={1.5}/> {chatOpen ? 'Hide PR Agent' : 'Ask PR Agent'}
                  </button>
                  {selectedReview.githubReviewUrl && (
                    <a
                      href={selectedReview.githubReviewUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="secondary compact"
                    >
                      <ExternalLink size={14} strokeWidth={1.5}/> GitHub
                    </a>
                  )}
                </div>
              </div>

              {fixSuccess && (
                <div className="banner-success" style={{ marginBottom: 16 }}>
                  <CheckCircle size={16} strokeWidth={1.5}/>
                  {fixSuccess}
                </div>
              )}

              {reportOpen && (
                <div className="pr-report-box">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                    <h4 className="tabular" style={{ margin: 0, fontSize: 15, fontWeight: 500, color: 'var(--ink)' }}>
                      Executive PR audit report · #{selectedReview.number}
                    </h4>
                    <span className="mono" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                      Risk score: <b>{selectedReview.summary?.riskScore ?? 0}</b>
                    </span>
                  </div>
                  <div className="report-stats-grid">
                    <div className="stat-box">
                      <div className="stat-box-label">High severity</div>
                      <div className="stat-box-value" style={{ color: 'var(--negative)' }}>{selectedReview.summary?.severityDistribution?.HIGH || 0}</div>
                    </div>
                    <div className="stat-box">
                      <div className="stat-box-label">Medium severity</div>
                      <div className="stat-box-value" style={{ color: 'var(--warning)' }}>{selectedReview.summary?.severityDistribution?.MEDIUM || 0}</div>
                    </div>
                    <div className="stat-box">
                      <div className="stat-box-label">Low severity</div>
                      <div className="stat-box-value" style={{ color: 'var(--ink-secondary)' }}>{selectedReview.summary?.severityDistribution?.LOW || 0}</div>
                    </div>
                    <div className="stat-box">
                      <div className="stat-box-label">Files changed</div>
                      <div className="stat-box-value">{selectedReview.files?.length || 0}</div>
                    </div>
                  </div>
                  {selectedReview.files && selectedReview.files.length > 0 && (
                    <div style={{ marginBottom: 12 }}>
                      <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--ink-secondary)', marginBottom: 8 }}>Files analyzed</div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                        {selectedReview.files.map(f => (
                          <div key={f.filename} style={{ display: 'flex', justifyContent: 'space-between', background: 'var(--surface)', padding: '8px 12px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--line)' }}>
                            <span className="mono"><code>{f.filename}</code> <small style={{ color: 'var(--ink-muted)' }}>({f.status})</small></span>
                            <span className="mono">
                              <span style={{ color: 'var(--positive)', marginRight: 8 }}>+{f.additions}</span>
                              <span style={{ color: 'var(--negative)' }}>-{f.deletions}</span>
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  <details style={{ fontSize: 12 }}>
                    <summary style={{ cursor: 'pointer', color: 'var(--accent-ink)', fontWeight: 500 }}>Raw Markdown Report</summary>
                    <pre className="mono" style={{ marginTop: 8, padding: 12, background: 'var(--terminal-bg)', color: 'var(--terminal-text)', borderRadius: 'var(--radius-md)', overflowX: 'auto', fontSize: 12 }}>
                      {buildMarkdownReport(selectedReview)}
                    </pre>
                  </details>
                </div>
              )}

              {selectedReview.summary?.executiveSummary && (
                <div className="pr-exec-summary">
                  <div className="pr-exec-summary-title">Executive Summary</div>
                  <div className="pr-exec-summary-body">{selectedReview.summary.executiveSummary}</div>
                </div>
              )}

              {(selectedReview.summary?.filesScanned != null || selectedReview.summary?.durationMs != null || selectedReview.summary?.aiEnrichedCount != null) && (
                <div className="pr-metrics-strip">
                  {selectedReview.summary.filesScanned != null && (
                    <span className="pr-metric-chip">
                      Scanned <b>{selectedReview.summary.filesScanned}</b>
                      {selectedReview.summary.filesSkipped ? ` (${selectedReview.summary.filesSkipped} skipped)` : ''}
                    </span>
                  )}
                  {selectedReview.summary.durationMs != null && (
                    <span className="pr-metric-chip">
                      Duration <b>{selectedReview.summary.durationMs} ms</b>
                    </span>
                  )}
                  {selectedReview.summary.aiEnrichedCount != null && selectedReview.summary.aiEnrichedCount > 0 && (
                    <span className="pr-metric-chip">
                      AI enriched <b>{selectedReview.summary.aiEnrichedCount}</b>
                    </span>
                  )}
                  {typeof selectedReview.inlineCommentsCount === 'number' && selectedReview.inlineCommentsCount > 0 && (
                    <span className="pr-metric-chip">
                      Inline PR comments <b>{selectedReview.inlineCommentsCount}</b>
                    </span>
                  )}
                </div>
              )}

              {selectedReview.issues.length > 0 && (
                <div className="pr-filter-bar">
                  <div className="pr-filter-pills">
                    {(['ALL', 'HIGH', 'MEDIUM', 'LOW'] as const).map(sev => (
                      <button
                        key={sev}
                        type="button"
                        className={`pr-filter-pill ${severityFilter === sev ? 'active' : ''}`}
                        onClick={() => setSeverityFilter(sev)}
                      >
                        {sev === 'ALL' ? 'All severities' : sev}
                      </button>
                    ))}
                    <button
                      type="button"
                      className={`pr-filter-pill ${categoryFilter === 'SECURITY' ? 'active' : ''}`}
                      onClick={() => setCategoryFilter(categoryFilter === 'SECURITY' ? 'ALL' : 'SECURITY')}
                    >
                      Security
                    </button>
                    <button
                      type="button"
                      className={`pr-filter-pill ${categoryFilter === 'OPTIMIZATION' ? 'active' : ''}`}
                      onClick={() => setCategoryFilter(categoryFilter === 'OPTIMIZATION' ? 'ALL' : 'OPTIMIZATION')}
                    >
                      Optimization
                    </button>
                  </div>
                  <input
                    className="pr-filter-search"
                    placeholder="Filter by file, rule, or CWE..."
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                  />
                </div>
              )}

              {/* Detected Issues List */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                {selectedReview.issues.length === 0 ? (
                  <div className="banner-success" style={{ flexDirection: 'column', textAlign: 'center', padding: '40px 20px' }}>
                    <CheckCircle size={24} strokeWidth={1.5}/>
                    <div style={{ fontWeight: 500, fontSize: 15 }}>Zero violations detected</div>
                    <div style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>This pull request passed all safety, bug, performance, and complexity checks</div>
                  </div>
                ) : (
                        (() => {
                          const q = searchQuery.trim().toLowerCase()
                          const filteredIssues = selectedReview.issues.filter(issue => {
                            if (severityFilter !== 'ALL' && issue.severity !== severityFilter) return false
                            if (categoryFilter === 'SECURITY' && issue.category !== 'SECURITY' && issue.category !== 'SECURITY_DIFF') return false
                            if (categoryFilter === 'OPTIMIZATION' && issue.category !== 'OPTIMIZATION' && issue.category !== 'PERFORMANCE') return false
                            if (q) {
                              const haystack = `${issue.file || ''} ${issue.type} ${issue.category} ${issue.cwe || ''} ${issue.message}`.toLowerCase()
                              if (!haystack.includes(q)) return false
                            }
                            return true
                          })

                          if (filteredIssues.length === 0) {
                            return (
                              <div className="pr-empty-detail" style={{ padding: '32px 16px' }}>
                                No findings match the current filters.
                              </div>
                            )
                          }

                          const astIssues = filteredIssues.filter(i => !DIFF_CATEGORIES.has(i.category))

                          return (
                            <>
                              {/* ── Classical AST Issues ── */}
                              {astIssues.length > 0 && (
                                <div>
                                  <div className="pr-issue-group-title">
                                    <Search size={14} strokeWidth={1.5} />
                                    Static AST analysis — {astIssues.length} issue(s)
                                  </div>
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                                    {astIssues.map(issue => (
                                      <IssueCard key={issue.id} issue={issue} fixingId={fixingId} onApplyFix={handleApplyFix} />
                                    ))}
                                  </div>
                                </div>
                              )}

                              {(['SECURITY_DIFF', 'CODE_ALIGNMENT', 'OPTIMIZATION'] as const).map(cat => {
                                const catIssues = filteredIssues.filter(i => i.category === cat)
                                if (catIssues.length === 0) return null
                                const { label } = categoryLabel(cat)
                                return (
                                  <div key={cat}>
                                    <div className="pr-issue-group-title" style={{ color: 'var(--ink)' }}>
                                      {categoryIcon(cat)} {label} — {catIssues.length} issue(s)
                                    </div>
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                                      {catIssues.map(issue => (
                                        <IssueCard key={issue.id} issue={issue} fixingId={fixingId} onApplyFix={handleApplyFix} isDiff />
                                      ))}
                                    </div>
                                  </div>
                                )
                              })}
                            </>
                          )
                        })()
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── Slide-over Interactive PR Chat Drawer ── */}
      {chatOpen && selectedReview && (
        <div className="chat-drawer">
          <div className="chat-drawer-header">
            <div>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 500 }}>PR agent discussion</h3>
              <span className="mono" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>PR #{selectedReview.number} · {selectedReview.owner}/{selectedReview.repo}</span>
            </div>
            <button style={{ background: 'transparent', padding: 4, color: 'var(--ink-muted)' }} onClick={() => setChatOpen(false)}>
              <X size={16} strokeWidth={1.5}/>
            </button>
          </div>

          <div className="chat-drawer-messages">
            {chatMessages.map((msg, i) => (
              <div key={i} className={`chat-bubble ${msg.role === 'user' ? 'user' : ''}`}>
                {msg.text}
              </div>
            ))}
            {sendingChat && (
              <div className="chat-bubble" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                Analyzing PR context...
              </div>
            )}
          </div>

          <form className="chat-drawer-form" onSubmit={handleSendChat}>
            <input
              placeholder="Ask about security, fixes, or diff"
              value={chatInput}
              onChange={e => setChatInput(e.target.value)}
              disabled={sendingChat}
            />
            <button className="primary compact" type="submit" disabled={sendingChat || !chatInput.trim()}>
              <Send size={14} strokeWidth={1.5}/>
            </button>
          </form>
        </div>
      )}
    </section>
  )
}
