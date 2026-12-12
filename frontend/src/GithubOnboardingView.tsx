import { useEffect, useState } from 'react'
import {
  CheckCircle2, GitBranch, GitFork, Lock, Plus, RefreshCw,
  ShieldAlert, Sparkles, Trash2, Unlock, Zap
} from 'lucide-react'

type ConnectedRepo = {
  repoId: number
  fullName: string
  defaultBranch: string
  private: boolean
  selected: boolean
  language: string
}

type GithubInstallation = {
  id: string
  organizationId: string
  installationId: number
  accountLogin: string
  accountType: string
  avatarUrl: string
  connectionMode: string
  connectedAt: string
  lastSyncedAt: string
  repositories: ConnectedRepo[]
}

type RepoAgentRule = {
  id: string
  organizationId: string
  repository: string
  eventType: string
  matchValue: string
  agentSlug: string
  agentName: string
  enabled: boolean
  autoRun: boolean
  createdAt: string
}

type Props = {
  orgId: string
  onNotify: (msg: string) => void
  onSelectRepoForDispatch?: (repoFullName: string) => void
}

const AGENT_OPTIONS = [
  { slug: 'dependency-remediation', label: 'Dependency Remediation Specialist (Staff L6)' },
  { slug: 'bug-fix', label: 'Bug Fix Specialist (Senior L5)' },
  { slug: 'test-repair', label: 'Test Repair Specialist (Senior L5)' },
  { slug: 'pr-review', label: 'PR Code Review & Audit Specialist (Staff L6)' },
]

const EVENT_OPTIONS = [
  { value: 'dependabot_alert', label: 'Dependabot Security Alert', placeholder: 'critical,high' },
  { value: 'issues.labeled', label: 'GitHub Issue Labeled', placeholder: 'bug,ai-fix' },
  { value: 'pull_request.opened', label: 'Pull Request Opened / Updated', placeholder: '*' },
]

export function GithubOnboardingView({ orgId, onNotify, onSelectRepoForDispatch }: Props) {
  const [config, setConfig] = useState<{ oauthConfigured: boolean; mode: string; appSlug: string } | null>(null)
  const [installations, setInstallations] = useState<GithubInstallation[]>([])
  const [rules, setRules] = useState<RepoAgentRule[]>([])
  const [loading, setLoading] = useState(true)
  const [connecting, setConnecting] = useState(false)
  const [savingReposFor, setSavingReposFor] = useState<number | null>(null)

  // New Rule Form State
  const [ruleRepo, setRuleRepo] = useState('*')
  const [ruleEvent, setRuleEvent] = useState('dependabot_alert')
  const [ruleMatch, setRuleMatch] = useState('critical,high')
  const [ruleAgent, setRuleAgent] = useState('dependency-remediation')
  const [creatingRule, setCreatingRule] = useState(false)

  const headers = { 'X-Org-Id': orgId || 'demo-org', 'Content-Type': 'application/json' }

  const loadAll = async () => {
    setLoading(true)
    try {
      const [cfgRes, instRes, rulesRes] = await Promise.all([
        fetch('/api/github/config'),
        fetch('/api/github/installations', { headers }),
        fetch('/api/github/rules', { headers }),
      ])
      if (cfgRes.ok) setConfig(await cfgRes.json())
      if (instRes.ok) setInstallations(await instRes.json())
      if (rulesRes.ok) setRules(await rulesRes.json())
    } catch {
      onNotify('Failed to load GitHub onboarding status.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadAll()
  }, [orgId])

  const handleOneClickConnect = async () => {
    setConnecting(true)
    try {
      const redirectUri = window.location.origin + window.location.pathname
      const res = await fetch(`/api/github/install-url?redirectUri=${encodeURIComponent(redirectUri)}`, { headers })
      if (!res.ok) throw new Error('Failed to get install URL')
      const { installUrl } = await res.json()
      window.location.href = installUrl
    } catch {
      onNotify('Could not initiate GitHub App installation.')
      setConnecting(false)
    }
  }

  const handleToggleRepo = (installationId: number, fullName: string) => {
    setInstallations(prev =>
      prev.map(inst =>
        inst.installationId !== installationId
          ? inst
          : {
              ...inst,
              repositories: inst.repositories.map(r =>
                r.fullName === fullName ? { ...r, selected: !r.selected } : r
              ),
            }
      )
    )
  }

  const handleSaveSelectedRepos = async (inst: GithubInstallation) => {
    setSavingReposFor(inst.installationId)
    try {
      const selectedRepos = inst.repositories.filter(r => r.selected).map(r => r.fullName)
      const res = await fetch(`/api/github/installations/${inst.installationId}/repos`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ selectedRepos }),
      })
      if (!res.ok) throw new Error('Save failed')
      const updated = await res.json()
      setInstallations(prev => prev.map(i => (i.installationId === inst.installationId ? updated : i)))
      onNotify(`Saved ${selectedRepos.length} active repositories for ${inst.accountLogin}.`)
    } catch {
      onNotify('Failed to save repository selection.')
    } finally {
      setSavingReposFor(null)
    }
  }

  const handleSyncRepos = async (installationId: number) => {
    try {
      const res = await fetch(`/api/github/installations/${installationId}/repos/sync`, {
        method: 'POST',
        headers,
      })
      if (!res.ok) throw new Error('Sync failed')
      const updated = await res.json()
      setInstallations(prev => prev.map(i => (i.installationId === installationId ? updated : i)))
      onNotify('Repositories synced from GitHub.')
    } catch {
      onNotify('Failed to sync repositories.')
    }
  }

  const handleDisconnect = async (installationId: number) => {
    try {
      await fetch(`/api/github/installations/${installationId}`, {
        method: 'DELETE',
        headers,
      })
      setInstallations(prev => prev.filter(i => i.installationId !== installationId))
      onNotify('Disconnected GitHub App installation.')
    } catch {
      onNotify('Failed to disconnect installation.')
    }
  }

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault()
    setCreatingRule(true)
    try {
      const res = await fetch('/api/github/rules', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          repository: ruleRepo,
          eventType: ruleEvent,
          matchValue: ruleMatch || '*',
          agentSlug: ruleAgent,
          enabled: true,
          autoRun: true,
        }),
      })
      if (!res.ok) throw new Error('Failed to create rule')
      const created = await res.json()
      setRules(prev => [created, ...prev])
      onNotify(`Rule created: ${created.eventType} → ${created.agentSlug}`)
    } catch {
      onNotify('Could not create assignment rule.')
    } finally {
      setCreatingRule(false)
    }
  }

  const handleCreatePresetRule = async (
    eventType: string,
    matchValue: string,
    agentSlug: string
  ) => {
    try {
      const targetRepo = selectedRepos[0]?.fullName || '*'
      const res = await fetch('/api/github/rules', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          repository: targetRepo,
          eventType,
          matchValue,
          agentSlug,
          enabled: true,
          autoRun: true,
        }),
      })
      if (!res.ok) throw new Error('Failed')
      const created = await res.json()
      setRules(prev => [created, ...prev])
      onNotify(`Added preset rule for ${targetRepo}: ${eventType} → ${agentSlug}`)
    } catch {
      onNotify('Failed to add preset rule.')
    }
  }

  const handleToggleRule = async (rule: RepoAgentRule) => {
    try {
      const res = await fetch(`/api/github/rules/${rule.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ enabled: !rule.enabled }),
      })
      if (!res.ok) throw new Error('Failed')
      const updated = await res.json()
      setRules(prev => prev.map(r => (r.id === rule.id ? updated : r)))
    } catch {
      onNotify('Failed to update rule.')
    }
  }

  const handleDeleteRule = async (ruleId: string) => {
    try {
      await fetch(`/api/github/rules/${ruleId}`, { method: 'DELETE', headers })
      setRules(prev => prev.filter(r => r.id !== ruleId))
      onNotify('Rule removed.')
    } catch {
      onNotify('Failed to delete rule.')
    }
  }

  const selectedRepos = installations.flatMap(i => i.repositories.filter(r => r.selected))

  return (
    <section className="section" style={{ paddingTop: 42 }}>
      <div className="section-top" style={{ marginBottom: 24 }}>
        <div>
          <span className="eyebrow"><GitFork size={13} /> 1-CLICK GITHUB APP ONBOARDING</span>
          <h2>GitHub Repositories &amp; Automation Rules</h2>
          <p style={{ color: 'var(--muted)', margin: '8px 0 0', maxWidth: 680 }}>
            Connect your GitHub organization in one click—no manual PEM keys or installation IDs required.
            Select repositories and configure per-repo triggers such as auto-running{' '}
            <code>dependency-remediation</code> on Dependabot alerts.
          </p>
        </div>

        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          {config && (
            <span className="tag ready">
              {config.oauthConfigured ? `GitHub OAuth (${config.appSlug})` : 'Sandbox OAuth Mode'}
            </span>
          )}
          <button className="primary" onClick={handleOneClickConnect} disabled={connecting}>
            <GitFork size={16} />
            {connecting ? 'Redirecting…' : installations.length > 0 ? 'Add Another Installation' : 'Connect GitHub App'}
          </button>
        </div>
      </div>

      {/* Connected Installations & Repo Selector */}
      {loading ? (
        <div className="empty-state-card">Loading GitHub installations…</div>
      ) : installations.length === 0 ? (
        <div className="empty-state-card" style={{ marginBottom: 32 }}>
          <GitFork size={28} style={{ color: 'var(--green)', marginBottom: 8 }} />
          <h3 style={{ margin: '6px 0' }}>No GitHub App Installation Connected</h3>
          <p style={{ maxWidth: 480, margin: '0 auto 18px', fontSize: 14 }}>
            Click <strong>Connect GitHub App</strong> to authorize Forgeflow via OAuth, select which repositories
            AI agents can access, and enable automated Dependabot &amp; issue workflows.
          </p>
          <button className="primary" onClick={handleOneClickConnect} disabled={connecting}>
            <Zap size={15} /> 1-Click Connect GitHub App
          </button>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 18, marginBottom: 36 }}>
          {installations.map(inst => {
            const activeCount = inst.repositories.filter(r => r.selected).length
            return (
              <div
                key={inst.installationId}
                style={{
                  background: 'white',
                  border: '1px solid var(--line)',
                  borderRadius: 10,
                  padding: 22,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <div className="agent-icon">
                      <GitFork size={20} />
                    </div>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <strong style={{ fontSize: 16 }}>{inst.accountLogin}</strong>
                        <span className="owned-badge">
                          <CheckCircle2 size={12} /> Installation #{inst.installationId}
                        </span>
                        <span className="tag">{inst.connectionMode.toUpperCase()}</span>
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>
                        {activeCount} of {inst.repositories.length} repositories enabled for Forgeflow agents
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: 8 }}>
                    <button className="ghost" onClick={() => handleSyncRepos(inst.installationId)}>
                      <RefreshCw size={14} /> Sync Repos
                    </button>
                    <button
                      className="primary compact"
                      onClick={() => handleSaveSelectedRepos(inst)}
                      disabled={savingReposFor === inst.installationId}
                    >
                      {savingReposFor === inst.installationId ? 'Saving…' : 'Save Repo Selection'}
                    </button>
                    <button
                      className="ghost"
                      style={{ color: '#b4432c', borderColor: '#e4c2ba' }}
                      onClick={() => handleDisconnect(inst.installationId)}
                      title="Disconnect installation"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                {/* Repo Selector Grid */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 10 }}>
                  {inst.repositories.map(repo => (
                    <label
                      key={repo.fullName}
                      style={{
                        margin: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        padding: '10px 12px',
                        borderRadius: 8,
                        border: repo.selected ? '1px solid #4e8c79' : '1px solid var(--line)',
                        background: repo.selected ? '#f3faf6' : '#fafaf8',
                        cursor: 'pointer',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                        <input
                          type="checkbox"
                          checked={repo.selected}
                          onChange={() => handleToggleRepo(inst.installationId, repo.fullName)}
                          style={{ width: 16, height: 16, margin: 0 }}
                        />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {repo.fullName}
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}>
                            {repo.private ? <Lock size={10} /> : <Unlock size={10} />}
                            <span>{repo.language || 'Code'}</span>
                            <span>·</span>
                            <GitBranch size={10} />
                            <span>{repo.defaultBranch}</span>
                          </div>
                        </div>
                      </div>

                      {repo.selected && onSelectRepoForDispatch && (
                        <button
                          type="button"
                          className="skill-tag"
                          style={{ border: '1px solid #bfd8ce', color: '#1b5847' }}
                          onClick={e => {
                            e.preventDefault()
                            onSelectRepoForDispatch(repo.fullName)
                          }}
                        >
                          Use
                        </button>
                      )}
                    </label>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Per-Repo Agent Assignment Rules */}
      <div
        style={{
          background: 'white',
          border: '1px solid var(--line)',
          borderRadius: 10,
          padding: 24,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12, marginBottom: 18 }}>
          <div>
            <span className="kicker"><ShieldAlert size={13} /> PER-REPO AGENT ASSIGNMENT RULES</span>
            <h3 style={{ margin: '6px 0 4px', fontSize: 22 }}>Automated Event-to-Agent Routing</h3>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--muted)' }}>
              Define which specialist agent automatically runs when GitHub delivers Dependabot alerts, issue labels, or PR events.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="ghost"
              onClick={() => handleCreatePresetRule('dependabot_alert', 'critical,high', 'dependency-remediation')}
            >
              <Sparkles size={14} /> + Dependabot Auto-Fix Preset
            </button>
            <button
              type="button"
              className="ghost"
              onClick={() => handleCreatePresetRule('pull_request.opened', '*', 'pr-review')}
            >
              <Sparkles size={14} /> + Auto PR Review Preset
            </button>
          </div>
        </div>

        {/* Rule Builder Form */}
        <form
          onSubmit={handleCreateRule}
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
            gap: 12,
            padding: 16,
            background: '#f7f8f5',
            borderRadius: 8,
            border: '1px solid var(--line)',
            marginBottom: 20,
            alignItems: 'end',
          }}
        >
          <label style={{ margin: 0 }}>
            Repository
            <select value={ruleRepo} onChange={e => setRuleRepo(e.target.value)}>
              <option value="*">* (All Connected Repos)</option>
              {selectedRepos.map(r => (
                <option key={r.fullName} value={r.fullName}>
                  {r.fullName}
                </option>
              ))}
            </select>
          </label>

          <label style={{ margin: 0 }}>
            GitHub Event
            <select
              value={ruleEvent}
              onChange={e => {
                const val = e.target.value
                setRuleEvent(val)
                const found = EVENT_OPTIONS.find(o => o.value === val)
                if (found) setRuleMatch(found.placeholder)
              }}
            >
              {EVENT_OPTIONS.map(o => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>

          <label style={{ margin: 0 }}>
            Match Condition (comma-sep or *)
            <input
              type="text"
              value={ruleMatch}
              onChange={e => setRuleMatch(e.target.value)}
              placeholder="critical,high or bug,ai-fix"
            />
          </label>

          <label style={{ margin: 0 }}>
            Assigned Specialist Agent
            <select value={ruleAgent} onChange={e => setRuleAgent(e.target.value)}>
              {AGENT_OPTIONS.map(a => (
                <option key={a.slug} value={a.slug}>
                  {a.label}
                </option>
              ))}
            </select>
          </label>

          <button className="primary compact" type="submit" disabled={creatingRule} style={{ height: 41 }}>
            <Plus size={15} /> {creatingRule ? 'Adding…' : 'Add Rule'}
          </button>
        </form>

        {/* Active Rules Table */}
        <div className="run-table">
          <div className="table-head" style={{ gridTemplateColumns: '1.4fr 1.1fr 0.9fr 1.4fr 0.7fr' }}>
            <span>Repository</span>
            <span>Trigger Event</span>
            <span>Match</span>
            <span>Assigned Agent</span>
            <span>Actions</span>
          </div>
          {rules.length > 0 ? (
            rules.map(rule => (
              <div
                className="run-row"
                key={rule.id}
                style={{ gridTemplateColumns: '1.4fr 1.1fr 0.9fr 1.4fr 0.7fr', opacity: rule.enabled ? 1 : 0.55 }}
              >
                <div>
                  <b>{rule.repository === '*' ? 'All Connected Repos (*)' : rule.repository}</b>
                </div>
                <div>
                  <span className="skill-tag">{rule.eventType}</span>
                </div>
                <div>
                  <code>{rule.matchValue}</code>
                </div>
                <div>
                  <b>{rule.agentName || rule.agentSlug}</b>
                  <small>{rule.agentSlug}</small>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <button
                    type="button"
                    className={rule.enabled ? 'owned-badge' : 'tag'}
                    onClick={() => handleToggleRule(rule)}
                    title="Toggle rule"
                  >
                    {rule.enabled ? 'Active' : 'Paused'}
                  </button>
                  <button
                    type="button"
                    className="ghost"
                    style={{ padding: '4px 7px', color: '#b4432c' }}
                    onClick={() => handleDeleteRule(rule.id)}
                    title="Delete rule"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))
          ) : (
            <div className="empty">
              <span>No per-repo rules configured yet. Add one above or click a preset.</span>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
