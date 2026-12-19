import { useEffect, useState } from 'react'
import {
  Box, CheckCircle2, Coins, Globe, Plus, RefreshCw, ShieldCheck, Star, Terminal
} from 'lucide-react'

interface MarketplaceAgent {
  slug: string
  name: string
  description: string
  stack: string
  price: string
  priceInr: number
  version: string
  creatorOrgId?: string
  status?: string
  executionMode?: string
  containerImage?: string
  averageRating?: number
  ratingCount?: number
  verified?: boolean
  lastSandboxScore?: number | null
}

interface PayoutRow {
  slug: string
  name: string
  creatorOrgId: string
  executionMode: string
  totalCalls: number
  totalTokens: number
  grossRevenueInr: number
  llmCostInr: number
  platformFeeInr: number
  netCreatorPayoutInr: number
}

interface AgentReview {
  id: string
  agentSlug: string
  orgId: string
  author: string
  rating: number
  comment: string
  createdAt: string
}

interface CreatorStudioViewProps {
  orgId?: string
  currentUser?: string
  onAgentsChanged?: () => void
}

const DEFAULT_TOOLS = [
  'search_code', 'read_lines', 'apply_patch', 'run_test', 'lint_code',
  'scan_dependencies', 'upgrade_dependency', 'migrate_code',
  'diagnose_flakiness', 'sync_mocks', 'open_pull_request', 'recall_memory'
]

export function CreatorStudioView({ orgId = 'demo-org', currentUser = 'Creator', onAgentsChanged }: CreatorStudioViewProps) {
  const [agents, setAgents] = useState<MarketplaceAgent[]>([])
  const [payouts, setPayouts] = useState<PayoutRow[]>([])
  const [toolCeiling, setToolCeiling] = useState<string[]>(DEFAULT_TOOLS)
  const [loading, setLoading] = useState(false)
  const [notice, setNotice] = useState<{ text: string; isError?: boolean } | null>(null)
  const [sandboxReport, setSandboxReport] = useState<{ slug: string; score: number; report: string } | null>(null)

  // Publish form state
  const [slug, setSlug] = useState('')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [stack, setStack] = useState('TypeScript · React')
  const [version, setVersion] = useState('1.0.0')
  const [priceInr, setPriceInr] = useState('99')
  const [pricingModel, setPricingModel] = useState('per_run')
  const [executionMode, setExecutionMode] = useState<'DECLARATIVE' | 'CONTAINER' | 'WEBHOOK'>('DECLARATIVE')
  const [containerImage, setContainerImage] = useState('')
  const [webhookUrl, setWebhookUrl] = useState('')
  const [selectedTools, setSelectedTools] = useState<string[]>(['search_code', 'read_lines', 'apply_patch', 'run_test', 'open_pull_request'])
  const [systemPrompt, setSystemPrompt] = useState('')
  const [submitting, setSubmitting] = useState(false)

  // Reviews panel state
  const [reviewAgentSlug, setReviewAgentSlug] = useState('')
  const [reviews, setReviews] = useState<AgentReview[]>([])
  const [reviewRating, setReviewRating] = useState(5)
  const [reviewComment, setReviewComment] = useState('')

  const headers = { 'X-Org-Id': orgId || 'demo-org', 'Content-Type': 'application/json' }

  const loadAll = async () => {
    setLoading(true)
    try {
      const [agentsRes, toolsRes, payoutsRes] = await Promise.all([
        fetch('/api/marketplace/agents?status=ALL', { headers }),
        fetch('/api/marketplace/tools'),
        fetch('/api/marketplace/creators/payouts?days=30', { headers })
      ])
      if (agentsRes.ok) {
        const list: MarketplaceAgent[] = await agentsRes.json()
        setAgents(list)
        if (!reviewAgentSlug && list.length > 0) {
          setReviewAgentSlug(list[0].slug)
        }
      }
      if (toolsRes.ok) setToolCeiling(await toolsRes.json())
      if (payoutsRes.ok) setPayouts(await payoutsRes.json())
    } catch {
      setNotice({ text: 'Failed to load Creator Studio data.', isError: true })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadAll()
  }, [orgId])

  useEffect(() => {
    if (!reviewAgentSlug) return
    fetch(`/api/marketplace/agents/${reviewAgentSlug}/reviews`)
      .then(r => (r.ok ? r.json() : []))
      .then(setReviews)
      .catch(() => setReviews([]))
  }, [reviewAgentSlug])

  const toggleTool = (tool: string) => {
    setSelectedTools(prev =>
      prev.includes(tool) ? prev.filter(t => t !== tool) : [...prev, tool]
    )
  }

  const handleCreateAgent = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitting(true)
    setNotice(null)
    try {
      const res = await fetch('/api/marketplace/agents', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          slug: slug.trim().toLowerCase(),
          name: name.trim(),
          description: description.trim(),
          stack: stack.trim(),
          version: version.trim() || '1.0.0',
          priceInr: Number(priceInr || 0),
          pricingModel,
          executionMode,
          containerImage: executionMode === 'CONTAINER' ? containerImage.trim() : undefined,
          webhookUrl: executionMode === 'WEBHOOK' ? webhookUrl.trim() : undefined,
          allowedTools: selectedTools,
          systemPrompt: systemPrompt.trim(),
          maxIterations: 12
        })
      })
      const data = await res.json()
      if (!res.ok) {
        setNotice({ text: data.error || 'Failed to create agent.', isError: true })
        return
      }
      setNotice({ text: `Draft agent '${data.slug}' created. Run sandbox test before publishing.` })
      setSlug('')
      setName('')
      setDescription('')
      setSystemPrompt('')
      setContainerImage('')
      setWebhookUrl('')
      await loadAll()
      onAgentsChanged?.()
    } catch (err: any) {
      setNotice({ text: err.message || 'Network error creating agent.', isError: true })
    } finally {
      setSubmitting(false)
    }
  }

  const handleSandboxTest = async (agentSlug: string) => {
    setNotice(null)
    const res = await fetch(`/api/marketplace/agents/${agentSlug}/sandbox-test`, {
      method: 'POST',
      headers
    })
    const data = await res.json()
    if (res.ok) {
      setSandboxReport({ slug: agentSlug, score: data.score, report: data.report })
      await loadAll()
    } else {
      setNotice({ text: data.error || 'Sandbox test failed.', isError: true })
    }
  }

  const handleStatusChange = async (agentSlug: string, status: 'PUBLISHED' | 'SUSPENDED') => {
    setNotice(null)
    const url = status === 'PUBLISHED'
      ? `/api/marketplace/agents/${agentSlug}/publish`
      : `/api/marketplace/agents/${agentSlug}/status`
    const res = await fetch(url, {
      method: status === 'PUBLISHED' ? 'POST' : 'PATCH',
      headers,
      body: status === 'SUSPENDED' ? JSON.stringify({ status }) : undefined
    })
    const data = await res.json()
    if (res.ok) {
      setNotice({ text: `Agent '${agentSlug}' moved to ${status}.` })
      await loadAll()
      onAgentsChanged?.()
    } else {
      setNotice({ text: data.error || 'Could not update agent status.', isError: true })
    }
  }

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!reviewAgentSlug || !reviewComment.trim()) return
    const res = await fetch(`/api/marketplace/agents/${reviewAgentSlug}/reviews`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        author: currentUser || orgId || 'Creator',
        rating: reviewRating,
        comment: reviewComment.trim()
      })
    })
    if (res.ok) {
      setReviewComment('')
      const updated = await fetch(`/api/marketplace/agents/${reviewAgentSlug}/reviews`).then(r => r.json())
      setReviews(updated)
      await loadAll()
      onAgentsChanged?.()
    }
  }

  const modeIcon = (mode?: string) => {
    if (mode === 'CONTAINER') return <Box size={12} strokeWidth={1.5} />
    if (mode === 'WEBHOOK') return <Globe size={12} strokeWidth={1.5} />
    return <Terminal size={12} strokeWidth={1.5} />
  }

  return (
    <section className="section section-compact-top creator-page">
      {/* Header & Publish Form */}
      <div className="panel-card">
        <div className="pr-header-top" style={{ marginBottom: 16 }}>
          <div>
            <span className="kicker"><Plus size={14} strokeWidth={1.5} /> Multi-creator marketplace</span>
            <h2>Creator Studio &amp; Agent Publishing</h2>
            <p className="pr-header-sub">
              Publish declarative manifests, isolated Docker containers, or BYO-webhook agents with sandbox verification and ClickHouse payouts
            </p>
          </div>
          <button className="secondary compact" type="button" onClick={loadAll} disabled={loading}>
            <RefreshCw size={14} strokeWidth={1.5} className={loading ? 'animate-spin' : ''} /> Refresh
          </button>
        </div>

        {notice && (
          <div className={notice.isError ? 'banner-error' : 'banner-success'} style={{ marginBottom: 16 }}>
            {notice.text}
          </div>
        )}

        <form className="creator-form" onSubmit={handleCreateAgent}>
          <div className="creator-form-grid">
            <label className="field">
              Agent slug
              <input value={slug} onChange={e => setSlug(e.target.value)} placeholder="graphql-migrator" required />
            </label>
            <label className="field">
              Display name
              <input value={name} onChange={e => setName(e.target.value)} placeholder="GraphQL Schema Migrator" required />
            </label>
            <label className="field">
              Version
              <input value={version} onChange={e => setVersion(e.target.value)} placeholder="1.0.0" required />
            </label>
            <label className="field">
              Execution mode
              <select value={executionMode} onChange={e => setExecutionMode(e.target.value as any)}>
                <option value="DECLARATIVE">Declarative Manifest</option>
                <option value="CONTAINER">Isolated Container</option>
                <option value="WEBHOOK">External Webhook (BYO)</option>
              </select>
            </label>
            <label className="field">
              Tech stack
              <input value={stack} onChange={e => setStack(e.target.value)} placeholder="TypeScript · React · Spring Boot" />
            </label>
            <label className="field">
              Pricing model
              <select value={pricingModel} onChange={e => setPricingModel(e.target.value)}>
                <option value="per_run">Per successful PR</option>
                <option value="subscription">Monthly subscription</option>
                <option value="free">Free / Open Source</option>
              </select>
            </label>
            <label className="field">
              Price (INR)
              <input type="number" min="0" value={priceInr} onChange={e => setPriceInr(e.target.value)} />
            </label>
            {executionMode === 'CONTAINER' && (
              <label className="field">
                Container image
                <input value={containerImage} onChange={e => setContainerImage(e.target.value)} placeholder="ghcr.io/your-org/agent:1.0.0" required />
              </label>
            )}
            {executionMode === 'WEBHOOK' && (
              <label className="field">
                Webhook URL
                <input value={webhookUrl} onChange={e => setWebhookUrl(e.target.value)} placeholder="https://agent.example.com/run" required />
              </label>
            )}
          </div>

          <label className="field">
            Description
            <input value={description} onChange={e => setDescription(e.target.value)} placeholder="What this specialist agent solves and how it verifies changes" required />
          </label>

          <label className="field">
            System prompt (scanned for injection/exfiltration before publishing)
            <textarea
              rows={3}
              value={systemPrompt}
              onChange={e => setSystemPrompt(e.target.value)}
              placeholder="You are a specialized engineer that..."
              required
            />
          </label>

          <div>
            <div className="creator-tools-label">Allowed tools (intersected with platform safety ceiling)</div>
            <div className="creator-tools-grid">
              {toolCeiling.map(tool => (
                <button
                  type="button"
                  key={tool}
                  className={`pr-filter-pill ${selectedTools.includes(tool) ? 'active' : ''}`}
                  onClick={() => toggleTool(tool)}
                >
                  {tool}
                </button>
              ))}
            </div>
          </div>

          <div>
            <button className="primary compact" type="submit" disabled={submitting}>
              <Plus size={14} strokeWidth={1.5} /> {submitting ? 'Creating draft...' : 'Create Draft Agent'}
            </button>
          </div>
        </form>
      </div>

      {/* Trust & Safety Workflow Table */}
      <div className="panel-card">
        <div className="analytics-section-head">
          <div>
            <h3><ShieldCheck size={16} strokeWidth={1.5} /> Catalog &amp; Verification Workflow</h3>
            <p>Every agent must pass automated sandbox checks (score ≥ 70) before moving to <code>PUBLISHED</code></p>
          </div>
        </div>

        {sandboxReport && (
          <div className="pr-exec-summary" style={{ marginBottom: 16 }}>
            <div className="pr-exec-summary-title">
              Sandbox report: {sandboxReport.slug} ({sandboxReport.score}/100)
            </div>
            <pre className="mono" style={{ margin: 0, fontSize: 12, whiteSpace: 'pre-wrap' }}>{sandboxReport.report}</pre>
          </div>
        )}

        <div className="run-table">
          <div className="table-head creator-agents-grid">
            <span>Agent</span>
            <span>Mode</span>
            <span>Status</span>
            <span>Sandbox</span>
            <span>Rating</span>
            <span>Actions</span>
          </div>
          {agents.map(agent => (
            <div className="analytics-row creator-agents-grid" key={agent.slug}>
              <div style={{ minWidth: 0 }}>
                <b style={{ display: 'block', fontSize: 13 }}>{agent.name}</b>
                <span className="mono analytics-muted">{agent.slug} · v{agent.version} · {agent.creatorOrgId || 'forgeflow'}</span>
              </div>
              <span>
                <span className="creator-mode-badge">
                  {modeIcon(agent.executionMode)} {agent.executionMode || 'DECLARATIVE'}
                </span>
              </span>
              <span>
                <span className={`pr-severity-badge ${agent.status === 'PUBLISHED' ? '' : agent.status === 'SUSPENDED' ? 'high' : 'medium'}`}>
                  {agent.status || 'PUBLISHED'}
                </span>
              </span>
              <span className="mono tabular">{agent.lastSandboxScore != null ? `${agent.lastSandboxScore}/100` : '—'}</span>
              <span className="mono tabular">
                <Star size={12} strokeWidth={1.5} style={{ verticalAlign: 'middle', marginRight: 3 }} />
                {(agent.averageRating || 0).toFixed(1)} ({agent.ratingCount || 0})
              </span>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button className="secondary compact" type="button" style={{ height: 28, padding: '0 8px', fontSize: 11 }} onClick={() => handleSandboxTest(agent.slug)}>
                  Sandbox Test
                </button>
                {agent.status !== 'PUBLISHED' && (
                  <button className="primary compact" type="button" style={{ height: 28, padding: '0 8px', fontSize: 11 }} onClick={() => handleStatusChange(agent.slug, 'PUBLISHED')}>
                    <CheckCircle2 size={12} strokeWidth={1.5} /> Publish
                  </button>
                )}
                {agent.status === 'PUBLISHED' && !agent.verified && (
                  <button className="secondary compact" type="button" style={{ height: 28, padding: '0 8px', fontSize: 11 }} onClick={() => handleStatusChange(agent.slug, 'SUSPENDED')}>
                    Suspend
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Payouts & Reviews */}
      <div className="analytics-two-col">
        <div className="panel-card">
          <div className="analytics-section-head">
            <div>
              <h3><Coins size={16} strokeWidth={1.5} /> Creator Payouts (30d)</h3>
              <p>Revenue minus LLM token cost (ClickHouse) &amp; 20% platform fee</p>
            </div>
          </div>
          <div className="run-table">
            <div className="table-head creator-payout-grid">
              <span>Agent</span>
              <span>Calls</span>
              <span>LLM Cost</span>
              <span>Net Payout</span>
            </div>
            {payouts.map(p => (
              <div className="analytics-row creator-payout-grid" key={p.slug}>
                <span className="mono" style={{ fontSize: 12 }}>{p.slug}</span>
                <span className="tabular">{p.totalCalls}</span>
                <span className="mono tabular analytics-muted">₹{p.llmCostInr.toFixed(2)}</span>
                <span className="mono tabular" style={{ fontWeight: 500, color: 'var(--positive)' }}>₹{p.netCreatorPayoutInr.toFixed(2)}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="panel-card">
          <div className="analytics-section-head">
            <div>
              <h3><Star size={16} strokeWidth={1.5} /> Ratings &amp; Reviews</h3>
              <p>Rate published agents based on real PR outcomes</p>
            </div>
          </div>
          <form onSubmit={handleSubmitReview} className="creator-review-form">
            <div style={{ display: 'flex', gap: 8 }}>
              <select value={reviewAgentSlug} onChange={e => setReviewAgentSlug(e.target.value)} style={{ flex: 1 }}>
                {agents.map(a => (
                  <option key={a.slug} value={a.slug}>{a.name}</option>
                ))}
              </select>
              <select value={reviewRating} onChange={e => setReviewRating(Number(e.target.value))} style={{ width: 90 }}>
                {[5, 4, 3, 2, 1].map(n => <option key={n} value={n}>{n} ★</option>)}
              </select>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                value={reviewComment}
                onChange={e => setReviewComment(e.target.value)}
                placeholder="Share feedback on patch quality..."
                style={{ flex: 1 }}
              />
              <button className="primary compact" type="submit" style={{ height: 38 }}>Post</button>
            </div>
          </form>
          <div className="creator-reviews-list">
            {reviews.length === 0 ? (
              <div className="pr-autorule-empty">No reviews yet for this agent.</div>
            ) : reviews.map(r => (
              <div className="pr-autorule-item" key={r.id}>
                <div>
                  <b style={{ fontSize: 12 }}>{r.author} · {'★'.repeat(r.rating)}</b>
                  <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>{r.comment}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
