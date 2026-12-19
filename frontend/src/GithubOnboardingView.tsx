import { useEffect, useState } from 'react'
import {
  CheckCircle2, GitBranch, GitFork, Lock, Plus, RefreshCw,
  ShieldAlert, Trash2, Unlock, Zap
} from 'lucide-react'
import { Select } from './Select'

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

const shortRepoName = (fullName: string) =>
  fullName.includes('/') ? fullName.split('/').slice(1).join('/') : fullName

const AGENT_OPTIONS = [
  { slug: 'dependency-remediation', label: 'Dependency Remediation Specialist (Staff L6)' },
  { slug: 'bug-fix', label: 'Bug Fix Specialist (Senior L5)' },
  { slug: 'test-repair', label: 'Test Repair Specialist (Senior L5)' },
  { slug: 'feature-builder', label: 'Feature Builder Specialist (Staff L6)' },
  { slug: 'api-tester', label: 'API Unit & Integration Test Specialist (Staff L6)' },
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
    <section className="section section-compact-top">
      <div className="section-top">
        <div>
          <span className="eyebrow"><GitFork size={14} strokeWidth={1.5} /> GitHub App onboarding</span>
          <h2>GitHub repositories &amp; automation rules</h2>
          <p style={{ color: 'var(--ink-secondary)', margin: '8px 0 0', maxWidth: 680 }}>
            Connect your GitHub organization in one click—no manual PEM keys or installation IDs required.
            Select repositories and configure per-repo triggers such as auto-running{' '}
            <code>dependency-remediation</code> on Dependabot alerts.
          </p>
        </div>

        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          {config && (
            <span className="tag ready">
              {config.oauthConfigured ? `GitHub OAuth (${config.appSlug})` : 'Sandbox OAuth'}
            </span>
          )}
          <button className="primary compact" onClick={handleOneClickConnect} disabled={connecting}>
            <GitFork size={16} strokeWidth={1.5} />
            {connecting ? 'Redirecting...' : installations.length > 0 ? 'Add Another Installation' : 'Connect GitHub App'}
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
                className="panel-card"
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <div className="agent-icon">
                      <GitFork size={18} strokeWidth={1.5} />
                    </div>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <strong style={{ fontSize: 16, fontWeight: 500 }}>{inst.accountLogin}</strong>
                        <span className="owned-badge">
                          <CheckCircle2 size={14} strokeWidth={1.5} /> Installation #{inst.installationId}
                        </span>
                        <span className="tag">{inst.connectionMode.toUpperCase()}</span>
                      </div>
                      <div className="tabular" style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 4 }}>
                        {activeCount} of {inst.repositories.length} repositories enabled
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: 8 }}>
                    <button className="ghost" onClick={() => handleSyncRepos(inst.installationId)}>
                      <RefreshCw size={14} strokeWidth={1.5} /> Sync Repos
                    </button>
                    <button
                      className="primary compact"
                      onClick={() => handleSaveSelectedRepos(inst)}
                      disabled={savingReposFor === inst.installationId}
                    >
                      {savingReposFor === inst.installationId ? 'Saving...' : 'Save Repo Selection'}
                    </button>
                    <button
                      className="ghost"
                      style={{ color: 'var(--negative)', borderColor: 'var(--negative-border)' }}
                      onClick={() => handleDisconnect(inst.installationId)}
                      title="Disconnect installation"
                    >
                      <Trash2 size={14} strokeWidth={1.5} />
                    </button>
                  </div>
                </div>

                {/* Repo Selector Grid */}
                <div className="repo-grid">
                  {inst.repositories.map(repo => {
                    const repoName = shortRepoName(repo.fullName)
                    return (
                      <label
                        key={repo.fullName}
                        className={`repo-card ${repo.selected ? 'selected' : ''}`}
                      >
                        <div className="repo-card-main">
                          <input
                            type="checkbox"
                            className="repo-card-checkbox"
                            checked={repo.selected}
                            onChange={() => handleToggleRepo(inst.installationId, repo.fullName)}
                          />
                          <div className="repo-card-info">
                            <div className="repo-card-name" title={repoName}>
                              {repoName}
                            </div>
                            <div className="repo-card-meta">
                              {repo.private ? <Lock size={12} strokeWidth={1.5} /> : <Unlock size={12} strokeWidth={1.5} />}
                              <span>{repo.language || 'Code'}</span>
                              <span>·</span>
                              <GitBranch size={12} strokeWidth={1.5} />
                              <span>{repo.defaultBranch}</span>
                            </div>
                          </div>
                        </div>

                        {repo.selected && onSelectRepoForDispatch && (
                          <button
                            type="button"
                            className="repo-use-btn"
                            onClick={e => {
                              e.preventDefault()
                              onSelectRepoForDispatch(repo.fullName)
                            }}
                          >
                            Use
                          </button>
                        )}
                      </label>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Per-Repo Agent Assignment Rules */}
      <div className="panel-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12, marginBottom: 20 }}>
          <div>
            <span className="kicker"><ShieldAlert size={14} strokeWidth={1.5} /> Per-repo agent assignment rules</span>
            <h3 style={{ margin: '4px 0 4px', fontSize: 20, fontWeight: 500 }}>Automated event-to-agent routing</h3>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-secondary)' }}>
              Define which specialist agent automatically runs when GitHub delivers Dependabot alerts, issue labels, or PR events
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="ghost"
              onClick={() => handleCreatePresetRule('dependabot_alert', 'critical,high', 'dependency-remediation')}
            >
              <Plus size={14} strokeWidth={1.5} /> Dependabot Auto-Fix Preset
            </button>
            <button
              type="button"
              className="ghost"
              onClick={() => handleCreatePresetRule('pull_request.opened', '*', 'pr-review')}
            >
              <Plus size={14} strokeWidth={1.5} /> Auto PR Review Preset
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
            background: 'var(--surface-subtle)',
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--line)',
            marginBottom: 20,
            alignItems: 'end',
          }}
        >
          <label style={{ margin: 0 }}>
            Repository
            <Select
              value={ruleRepo}
              onChange={setRuleRepo}
              options={[
                { value: '*', label: 'All connected repos (*)' },
                ...selectedRepos.map(r => ({
                  value: r.fullName,
                  label: shortRepoName(r.fullName),
                  hint: r.defaultBranch
                }))
              ]}
            />
          </label>

          <label style={{ margin: 0 }}>
            GitHub Event
            <Select
              value={ruleEvent}
              onChange={val => {
                setRuleEvent(val)
                const found = EVENT_OPTIONS.find(o => o.value === val)
                if (found) setRuleMatch(found.placeholder)
              }}
              options={EVENT_OPTIONS.map(o => ({
                value: o.value,
                label: o.label,
                hint: o.value
              }))}
            />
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
            <Select
              value={ruleAgent}
              onChange={setRuleAgent}
              options={AGENT_OPTIONS.map(a => ({
                value: a.slug,
                label: a.label,
                hint: a.slug
              }))}
            />
          </label>

          <button className="primary compact" type="submit" disabled={creatingRule} style={{ height: 40 }}>
            <Plus size={16} strokeWidth={1.5} /> {creatingRule ? 'Adding...' : 'Add Rule'}
          </button>
        </form>

        {/* Active Rules Table */}
        <div className="run-table">
          <div className="table-head rule-grid">
            <span>Repository</span>
            <span>Trigger Event</span>
            <span>Match</span>
            <span>Assigned Agent</span>
            <span>Actions</span>
          </div>
          {rules.length > 0 ? (
            rules.map(rule => (
              <div
                className="run-row rule-grid"
                key={rule.id}
                style={{ opacity: rule.enabled ? 1 : 0.55 }}
              >
                <div>
                  <b>{rule.repository === '*' ? 'All connected repos (*)' : shortRepoName(rule.repository)}</b>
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
