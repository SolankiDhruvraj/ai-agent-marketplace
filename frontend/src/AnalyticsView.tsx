import { useEffect, useMemo, useState } from 'react'
import { BarChart3, RefreshCw, ShieldAlert, Zap } from 'lucide-react'

interface LlmDailyRow {
  day: string
  agent_slug: string
  model: string
  calls: number
  input_tokens: number
  output_tokens: number
  total_cost_inr: number
}

interface PrFindingTrendRow {
  day: string
  severity: 'HIGH' | 'MEDIUM' | 'LOW' | string
  category: string
  findings_count: number
}

interface TopCweRow {
  cwe: string
  issue_type: string
  severity: 'HIGH' | 'MEDIUM' | 'LOW' | string
  count: number
}

interface AnalyticsViewProps {
  orgId?: string
}

const DAY_OPTIONS = [7, 14, 30, 90] as const

function formatCompact(num: number) {
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`
  return String(num)
}

export function AnalyticsView({ orgId = 'demo-org' }: AnalyticsViewProps) {
  const [days, setDays] = useState<number>(30)
  const [repoFilter, setRepoFilter] = useState('')
  const [loading, setLoading] = useState(false)
  const [llmRows, setLlmRows] = useState<LlmDailyRow[]>([])
  const [trendRows, setTrendRows] = useState<PrFindingTrendRow[]>([])
  const [topCwes, setTopCwes] = useState<TopCweRow[]>([])
  const [error, setError] = useState<string | null>(null)

  const fetchAnalytics = async () => {
    setLoading(true)
    setError(null)
    try {
      const headers = { 'X-Org-Id': orgId || 'demo-org' }
      const repoParam = repoFilter.trim() ? `&repo=${encodeURIComponent(repoFilter.trim())}` : ''
      const [llmRes, prRes] = await Promise.all([
        fetch(`/api/analytics/llm-usage/daily?days=${days}`, { headers }),
        fetch(`/api/analytics/pr-findings/summary?days=${days}${repoParam}`, { headers })
      ])

      if (llmRes.ok) {
        const data = await llmRes.json()
        setLlmRows(Array.isArray(data) ? data : [])
      }
      if (prRes.ok) {
        const data = await prRes.json()
        setTrendRows(Array.isArray(data?.dailyTrends) ? data.dailyTrends : [])
        setTopCwes(Array.isArray(data?.topCwes) ? data.topCwes : [])
      }
      if (!llmRes.ok && !prRes.ok) {
        setError('Unable to load analytics right now. Ensure ClickHouse and the backend are running.')
      }
    } catch {
      setError('Network error loading analytics.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchAnalytics()
  }, [orgId, days])

  const totals = useMemo(() => {
    const spend = llmRows.reduce((sum, r) => sum + Number(r.total_cost_inr || 0), 0)
    const calls = llmRows.reduce((sum, r) => sum + Number(r.calls || 0), 0)
    const inputTokens = llmRows.reduce((sum, r) => sum + Number(r.input_tokens || 0), 0)
    const outputTokens = llmRows.reduce((sum, r) => sum + Number(r.output_tokens || 0), 0)
    const totalFindings = trendRows.reduce((sum, r) => sum + Number(r.findings_count || 0), 0)
    const highFindings = trendRows
      .filter(r => r.severity === 'HIGH')
      .reduce((sum, r) => sum + Number(r.findings_count || 0), 0)
    return { spend, calls, inputTokens, outputTokens, totalFindings, highFindings }
  }, [llmRows, trendRows])

  const llmByDay = useMemo(() => {
    const map = new Map<string, { day: string; spend: number; tokens: number }>()
    for (const r of llmRows) {
      const curr = map.get(r.day) || { day: r.day, spend: 0, tokens: 0 }
      curr.spend += Number(r.total_cost_inr || 0)
      curr.tokens += Number(r.input_tokens || 0) + Number(r.output_tokens || 0)
      map.set(r.day, curr)
    }
    return Array.from(map.values()).sort((a, b) => a.day.localeCompare(b.day))
  }, [llmRows])

  const maxDailySpend = useMemo(
    () => Math.max(0.01, ...llmByDay.map(d => d.spend)),
    [llmByDay]
  )

  const findingsByDay = useMemo(() => {
    const map = new Map<string, { day: string; high: number; medium: number; low: number; total: number }>()
    for (const r of trendRows) {
      const curr = map.get(r.day) || { day: r.day, high: 0, medium: 0, low: 0, total: 0 }
      const count = Number(r.findings_count || 0)
      if (r.severity === 'HIGH') curr.high += count
      else if (r.severity === 'MEDIUM') curr.medium += count
      else curr.low += count
      curr.total += count
      map.set(r.day, curr)
    }
    return Array.from(map.values()).sort((a, b) => a.day.localeCompare(b.day))
  }, [trendRows])

  const maxDailyFindings = useMemo(
    () => Math.max(1, ...findingsByDay.map(d => d.total)),
    [findingsByDay]
  )

  const categoryTotals = useMemo(() => {
    const map = new Map<string, number>()
    for (const r of trendRows) {
      map.set(r.category, (map.get(r.category) || 0) + Number(r.findings_count || 0))
    }
    return Array.from(map.entries())
      .map(([category, count]) => ({ category, count }))
      .sort((a, b) => b.count - a.count)
  }, [trendRows])

  const maxCategoryCount = useMemo(
    () => Math.max(1, ...categoryTotals.map(c => c.count)),
    [categoryTotals]
  )

  const maxCweCount = useMemo(
    () => Math.max(1, ...topCwes.map(c => Number(c.count || 0))),
    [topCwes]
  )

  return (
    <section className="section section-compact-top analytics-page">
      {/* Header */}
      <div className="panel-card">
        <div className="pr-header-top" style={{ marginBottom: 16 }}>
          <div>
            <span className="kicker"><BarChart3 size={14} strokeWidth={1.5} /> ClickHouse OLAP analytics</span>
            <h2>LLM spend &amp; PR security trends</h2>
            <p className="pr-header-sub">
              Real-time token usage, INR spend rollups, severity trends, and recurring CWEs across repositories
            </p>
          </div>
          <button className="secondary compact" type="button" onClick={fetchAnalytics} disabled={loading}>
            <RefreshCw size={14} strokeWidth={1.5} className={loading ? 'animate-spin' : ''} /> Refresh
          </button>
        </div>

        <div className="analytics-controls" style={{ marginBottom: 16 }}>
          <div className="pr-filter-pills">
            {DAY_OPTIONS.map(d => (
              <button
                key={d}
                type="button"
                className={`pr-filter-pill ${days === d ? 'active' : ''}`}
                onClick={() => setDays(d)}
              >
                {d}d
              </button>
            ))}
          </div>
          <input
            className="pr-filter-search"
            placeholder="Filter repo (optional)"
            value={repoFilter}
            onChange={e => setRepoFilter(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') fetchAnalytics() }}
          />
        </div>

        {error && (
          <div className="banner-error" style={{ marginBottom: 16 }}>{error}</div>
        )}

        <div className="report-stats-grid" style={{ marginBottom: 0 }}>
          <div className="stat-box">
            <div className="stat-box-label">Total spend ({days}d)</div>
            <div className="stat-box-value tabular">₹{totals.spend.toFixed(2)}</div>
          </div>
          <div className="stat-box">
            <div className="stat-box-label">Tokens (in / out)</div>
            <div className="stat-box-value tabular">
              {formatCompact(totals.inputTokens)} / {formatCompact(totals.outputTokens)}
            </div>
          </div>
          <div className="stat-box">
            <div className="stat-box-label">LLM calls</div>
            <div className="stat-box-value tabular">{formatCompact(totals.calls)}</div>
          </div>
          <div className="stat-box">
            <div className="stat-box-label">PR findings</div>
            <div className="stat-box-value tabular" style={{ color: totals.highFindings > 0 ? 'var(--negative)' : undefined }}>
              {formatCompact(totals.totalFindings)}
              {totals.highFindings > 0 && (
                <span className="analytics-sub-stat"> ({totals.highFindings} high)</span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 1. Daily LLM token usage & INR spend */}
      <div className="panel-card">
        <div className="analytics-section-head">
          <div>
            <h3><Zap size={16} strokeWidth={1.5} /> Daily LLM token usage &amp; INR spend by agent/model</h3>
            <p>Aggregated from <code>forgeflow.org_daily_llm_spend</code></p>
          </div>
        </div>

        {llmRows.length === 0 ? (
          <div className="pr-empty-detail" style={{ padding: '28px 16px' }}>
            No LLM usage events recorded in the last {days} days. Run an agent or PR review to populate this chart.
          </div>
        ) : (
          <>
            <div className="analytics-bar-chart" aria-label="Daily LLM spend chart">
              {llmByDay.map(d => (
                <div className="analytics-bar-col" key={d.day} title={`${d.day}: ₹${d.spend.toFixed(2)} · ${formatCompact(d.tokens)} tokens`}>
                  <div className="analytics-bar-track">
                    <div
                      className="analytics-bar-fill accent"
                      style={{ height: `${Math.max(4, (d.spend / maxDailySpend) * 100)}%` }}
                    />
                  </div>
                  <span className="analytics-bar-label mono">{d.day.slice(5)}</span>
                </div>
              ))}
            </div>

            <div className="run-table" style={{ marginTop: 16 }}>
              <div className="table-head analytics-llm-grid">
                <span>Day</span>
                <span>Agent</span>
                <span>Model</span>
                <span>Calls</span>
                <span>Tokens (in / out)</span>
                <span>Spend</span>
              </div>
              {llmRows.map((row, idx) => (
                <div className="analytics-row analytics-llm-grid" key={`${row.day}-${row.agent_slug}-${row.model}-${idx}`}>
                  <span className="mono">{row.day}</span>
                  <span>{row.agent_slug}</span>
                  <span className="mono analytics-muted">{row.model}</span>
                  <span className="tabular">{row.calls}</span>
                  <span className="mono tabular">
                    {formatCompact(Number(row.input_tokens || 0))} / {formatCompact(Number(row.output_tokens || 0))}
                  </span>
                  <span className="mono tabular" style={{ fontWeight: 500 }}>
                    ₹{Number(row.total_cost_inr || 0).toFixed(2)}
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {/* 2. PR Review Findings Trend & Category Breakdown */}
      <div className="analytics-two-col">
        <div className="panel-card">
          <div className="analytics-section-head">
            <div>
              <h3><ShieldAlert size={16} strokeWidth={1.5} /> PR findings trend by severity</h3>
              <p>Stacked daily findings from <code>forgeflow.repo_daily_pr_findings</code></p>
            </div>
            <div className="analytics-legend">
              <span><i className="dot high" /> High</span>
              <span><i className="dot medium" /> Med</span>
              <span><i className="dot low" /> Low</span>
            </div>
          </div>

          {findingsByDay.length === 0 ? (
            <div className="pr-empty-detail" style={{ padding: '28px 16px' }}>
              No PR findings recorded in the last {days} days.
            </div>
          ) : (
            <div className="analytics-bar-chart" aria-label="PR findings severity trend">
              {findingsByDay.map(d => (
                <div
                  className="analytics-bar-col"
                  key={d.day}
                  title={`${d.day}: ${d.high} High, ${d.medium} Med, ${d.low} Low`}
                >
                  <div className="analytics-bar-track stacked">
                    {d.high > 0 && (
                      <div className="analytics-bar-fill high" style={{ height: `${(d.high / maxDailyFindings) * 100}%` }} />
                    )}
                    {d.medium > 0 && (
                      <div className="analytics-bar-fill medium" style={{ height: `${(d.medium / maxDailyFindings) * 100}%` }} />
                    )}
                    {d.low > 0 && (
                      <div className="analytics-bar-fill low" style={{ height: `${(d.low / maxDailyFindings) * 100}%` }} />
                    )}
                  </div>
                  <span className="analytics-bar-label mono">{d.day.slice(5)}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="panel-card">
          <div className="analytics-section-head">
            <div>
              <h3>Findings by category</h3>
              <p>Breakdown across security, bugs, and optimization rules</p>
            </div>
          </div>

          {categoryTotals.length === 0 ? (
            <div className="pr-empty-detail" style={{ padding: '28px 16px' }}>
              No category data yet.
            </div>
          ) : (
            <div className="analytics-hbars">
              {categoryTotals.map(item => (
                <div className="analytics-hbar-row" key={item.category}>
                  <div className="analytics-hbar-meta">
                    <span className="mono">{item.category}</span>
                    <b className="tabular">{item.count}</b>
                  </div>
                  <div className="analytics-hbar-track">
                    <div
                      className="analytics-hbar-fill"
                      style={{ width: `${Math.max(3, (item.count / maxCategoryCount) * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 3. Top Recurring CWEs */}
      <div className="panel-card">
        <div className="analytics-section-head">
          <div>
            <h3>Top recurring CWEs across repositories</h3>
            <p>Most frequent security weaknesses from <code>forgeflow.pr_review_findings</code></p>
          </div>
        </div>

        {topCwes.length === 0 ? (
          <div className="pr-empty-detail" style={{ padding: '28px 16px' }}>
            No CWE findings detected in the last {days} days.
          </div>
        ) : (
          <div className="run-table">
            <div className="table-head analytics-cwe-grid">
              <span>CWE</span>
              <span>Rule / Issue Type</span>
              <span>Severity</span>
              <span>Occurrences</span>
            </div>
            {topCwes.map((row, idx) => {
              const sevClass = row.severity === 'HIGH' ? 'high' : row.severity === 'MEDIUM' ? 'medium' : ''
              return (
                <div className="analytics-row analytics-cwe-grid" key={`${row.cwe}-${row.issue_type}-${idx}`}>
                  <span><span className="pr-cwe-badge">{row.cwe}</span></span>
                  <span className="mono">{row.issue_type}</span>
                  <span><span className={`pr-severity-badge ${sevClass}`}>{row.severity}</span></span>
                  <div className="analytics-count-cell">
                    <div className="analytics-hbar-track" style={{ flex: 1 }}>
                      <div
                        className="analytics-hbar-fill negative"
                        style={{ width: `${Math.max(5, (Number(row.count) / maxCweCount) * 100)}%` }}
                      />
                    </div>
                    <b className="mono tabular">{row.count}</b>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </section>
  )
}
