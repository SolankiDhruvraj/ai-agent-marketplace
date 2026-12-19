import { useEffect, useRef, useState } from 'react'
import {
  Activity, ArrowRight, CheckCircle2, ExternalLink, FlaskConical,
  GitFork, History, LayoutGrid, LogIn, LogOut, Plus, Server, ShieldCheck,
  Terminal, User, Wrench, X, Zap, Cpu, Award, FileSearch, BarChart3
} from 'lucide-react'
import { PrReviewView } from './PrReviewView'
import { AnalyticsView } from './AnalyticsView'
import { CreatorStudioView } from './CreatorStudioView'
import { GithubOnboardingView } from './GithubOnboardingView'
import { LiveRunActivity } from './LiveRunActivity'
import { Select } from './Select'
import { Logo } from './Logo'
import './styles.css'

type MarketplaceAgent = {
  slug: string
  name: string
  description: string
  stack: string
  price: string
  priceInr: number
  availability: string
  verifiedSuccessRate: number
  medianResolutionTime: string
  capabilities: string[]
  version: string
}

type UserSubscription = {
  id: string
  organizationId: string
  agentSlug: string
  agentName: string
  purchasedAt: string
  status: string
  priceInr: number
}

type Run = {
  id: string
  agentName: string
  agentSlug?: string
  repository: string
  issueNumber: number
  issueTitle: string
  status: string
  costInr?: number
  cost?: number
  createdAt: string
  assignedWorkerId?: string
  currentStep?: string
  diffSummary?: string
  pullRequestUrl?: string
  inputTokens?: number
  outputTokens?: number
  executionTimeMs?: number
}

type WorkerNode = {
  workerId: string
  hostname: string
  ipAddress: string
  supportedSkills: string[]
  status: 'IDLE' | 'BUSY' | 'OFFLINE'
  completedRunsCount: number
  activeRunId?: string
}

type WebhookDelivery = {
  id: string
  deliveryId: string
  eventType: string
  status: string
  repository: string
  issueNumber?: number
  action: string
  receivedAt: string
  processedAt?: string
  payloadSummary?: {
    sender?: string
    label?: string
    issueTitle?: string
  }
}

const fallbackMarketplace: MarketplaceAgent[] = [
  {
    slug: 'bug-fix',
    name: 'Bug Fix Specialist (Senior L5)',
    description: 'Autonomous software engineer with Dual-Critic review, SBFL fault localization, and automated style linting.',
    stack: 'Java · TypeScript · Python · Go',
    price: '₹320 / successful PR',
    priceInr: 320,
    availability: 'Ready',
    verifiedSuccessRate: 94.8,
    medianResolutionTime: '3m 40s',
    capabilities: ['AST Symbol Search', 'SBFL Ochiai Localization', 'Adversarial Senior Critic', 'Automated Linter Guard', 'Test Runner'],
    version: '2.0.0'
  },
  {
    slug: 'dependency-remediation',
    name: 'Dependency Remediation Specialist (Staff L6)',
    description: 'CVE security vulnerability scanner with SemVer compatibility analysis and non-destructive manifest patching.',
    stack: 'Java (Maven/Gradle) · Node.js (npm)',
    price: '₹190 / successful PR',
    priceInr: 190,
    availability: 'Ready',
    verifiedSuccessRate: 98.2,
    medianResolutionTime: '2m 10s',
    capabilities: ['CVE Advisory Scanner', 'SemVer Compatibility Analyzer', 'Manifest Modifier', 'Critic Audit', 'Regression Tests'],
    version: '2.0.0'
  },
  {
    slug: 'test-repair',
    name: 'Test Repair Specialist (Senior L5)',
    description: 'Isolates test flakiness with multi-run diagnostics, synchronizes mock contracts, and repairs assertions without masking defects.',
    stack: 'Java (JUnit 5) · TypeScript (Jest/Vitest)',
    price: '₹240 / successful PR',
    priceInr: 240,
    availability: 'Ready',
    verifiedSuccessRate: 91.5,
    medianResolutionTime: '2m 55s',
    capabilities: ['Multi-Run Flakiness Tool', 'Mock Synchronizer', 'Assertion Doctor', 'Senior Critic Audit'],
    version: '2.0.0'
  },
  {
    slug: 'pr-review',
    name: 'PR Code Review & Audit Specialist (Staff L6)',
    description: 'Multi-vector static analyzer & interactive PR auditor. Detects security flaws, bugs, performance leaks, computes risk scores, commits AI fixes, and provides live PR chat.',
    stack: 'JavaScript · TypeScript · Python · Java · Go',
    price: '₹150 / PR audit',
    priceInr: 150,
    availability: 'Ready',
    verifiedSuccessRate: 97.4,
    medianResolutionTime: '45s',
    capabilities: ['Multi-Vector Static Analyzer', 'Risk Scoring Engine', 'One-Click AI Fix Committer', 'Automated Test Suite Generator', 'Interactive Gemini PR Chat'],
    version: '2.1.0'
  }
]

const statusLabel = (status: string) => status.replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, x => x.toUpperCase())

function agentIcon(slug: string) {
  if (slug === 'bug-fix') return <Wrench size={16} strokeWidth={1.5} />
  if (slug === 'dependency-remediation') return <ShieldCheck size={16} strokeWidth={1.5} />
  if (slug === 'test-repair') return <FlaskConical size={16} strokeWidth={1.5} />
  if (slug === 'feature-builder') return <Zap size={16} strokeWidth={1.5} />
  if (slug === 'api-tester') return <FlaskConical size={16} strokeWidth={1.5} />
  if (slug === 'pr-review') return <FileSearch size={16} strokeWidth={1.5} />
  return <Activity size={16} strokeWidth={1.5} />
}

type AppTab = 'marketplace' | 'workspace' | 'pr-reviews' | 'analytics' | 'creator' | 'github'

const VALID_TABS = new Set<AppTab>(['marketplace', 'workspace', 'pr-reviews', 'analytics', 'creator', 'github'])

function getTabFromLocation(): AppTab {
  const seg = window.location.pathname.replace(/^\/+|\/+$/g, '').split('/')[0] as AppTab
  if (VALID_TABS.has(seg)) return seg
  const saved = sessionStorage.getItem('forgeflow_active_tab') as AppTab | null
  if (saved && VALID_TABS.has(saved)) return saved
  return 'marketplace'
}

function App() {
  // Navigation synced with URL pathname so refresh & back/forward preserve route
  const [activeTab, setActiveTabState] = useState<AppTab>(() => {
    const initial = getTabFromLocation()
    const hasAuth = Boolean(localStorage.getItem('forgeflow_token') || localStorage.getItem('forgeflow_user'))
    if (initial === 'workspace' && !hasAuth) return 'marketplace'
    return initial
  })

  const setActiveTab = (tab: AppTab) => {
    setActiveTabState(tab)
    sessionStorage.setItem('forgeflow_active_tab', tab)
    const nextPath = tab === 'marketplace' ? '/' : `/${tab}`
    if (window.location.pathname !== nextPath) {
      window.history.pushState({ tab }, '', nextPath)
    }
  }

  useEffect(() => {
    const onPopState = () => {
      const next = getTabFromLocation()
      setActiveTabState(next)
      sessionStorage.setItem('forgeflow_active_tab', next)
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  const [connectedRepos, setConnectedRepos] = useState<string[]>([])

  // Authentication State persisted in localStorage
  const [authToken, setAuthToken] = useState<string>(() => localStorage.getItem('forgeflow_token') || '')
  const [currentUser, setCurrentUser] = useState<string>(() => localStorage.getItem('forgeflow_user') || '')
  const [currentOrg, setCurrentOrg] = useState<string>(() => localStorage.getItem('forgeflow_org') || '')
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => Boolean(localStorage.getItem('forgeflow_token') || localStorage.getItem('forgeflow_user')))
  const [authModalMode, setAuthModalMode] = useState<'login' | 'signup'>('login')
  const [loginModalOpen, setLoginModalOpen] = useState<boolean>(false)
  const [authForm, setAuthForm] = useState({ username: '', orgId: '', password: '' })
  const [authError, setAuthError] = useState<string>('')

  // Data
  const [marketplaceAgents, setMarketplaceAgents] = useState<MarketplaceAgent[]>(fallbackMarketplace)
  const [mySubscriptions, setMySubscriptions] = useState<UserSubscription[]>([])
  const [runs, setRuns] = useState<Run[]>([])
  const [runsPage, setRunsPage] = useState(0)
  const [runsHasMore, setRunsHasMore] = useState(false)
  const [runsLoadingMore, setRunsLoadingMore] = useState(false)
  const [runsTotal, setRunsTotal] = useState(0)
  const runsSentinelRef = useRef<HTMLDivElement | null>(null)
  const runsLoadingMoreRef = useRef(false)
  const runsPageRef = useRef(0)
  const RUNS_PAGE_SIZE = 15
  const [workers, setWorkers] = useState<WorkerNode[]>([])
  const [webhooks, setWebhooks] = useState<WebhookDelivery[]>([])
  const [budgetInfo, setBudgetInfo] = useState<{ availableBalanceInr: number; recentLedger: any[] }>({
    availableBalanceInr: 15000,
    recentLedger: []
  })

  // Modals & Forms
  const [openDispatchModal, setOpenDispatchModal] = useState(false)
  const [selectedAgentForDispatch, setSelectedAgentForDispatch] = useState('bug-fix')
  const [expandedLogRuns, setExpandedLogRuns] = useState<Record<string, boolean>>({})
  const [profileMenuOpen, setProfileMenuOpen] = useState(false)
  const profileMenuRef = useRef<HTMLDivElement | null>(null)
  const [notice, setNotice] = useState('')
  const [form, setForm] = useState({
    repository: '',
    issueNumber: '',
    issueTitle: ''
  })

  // Real Authentication handler (Login & Signup)
  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setAuthError('')
    if (!authForm.username.trim() || !authForm.password) {
      setAuthError('Username and password are required.')
      return
    }

    const endpoint = authModalMode === 'signup' ? '/api/auth/signup' : '/api/auth/login'
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: authForm.username.trim(),
          password: authForm.password,
          orgId: authForm.orgId.trim()
        })
      })

      const data = await res.json()
      if (res.ok) {
        setAuthToken(data.token)
        setCurrentUser(data.username)
        setCurrentOrg(data.orgId)
        setIsAuthenticated(true)
        localStorage.setItem('forgeflow_token', data.token)
        localStorage.setItem('forgeflow_user', data.username)
        localStorage.setItem('forgeflow_org', data.orgId)
        setLoginModalOpen(false)
        setAuthError('')
        setNotice(authModalMode === 'signup' ? `Account created for ${data.username}` : `Signed in as ${data.username}`)
        setActiveTab('workspace')
      } else {
        setAuthError(data.error || 'Authentication failed. Please check your credentials.')
      }
    } catch {
      setAuthError('Authentication server unreachable. Please check backend.')
    }
  }

  const handleLogout = () => {
    setProfileMenuOpen(false)
    setIsAuthenticated(false)
    setCurrentUser('')
    setCurrentOrg('')
    setAuthToken('')
    localStorage.removeItem('forgeflow_token')
    localStorage.removeItem('forgeflow_user')
    localStorage.removeItem('forgeflow_org')
    setMySubscriptions([])
    setRuns([])
    setActiveTab('marketplace')
    setNotice('Signed out')
  }

  // Fetch Public Marketplace (No auth needed)
  const loadMarketplace = async () => {
    try {
      const res = await fetch('/api/marketplace/agents')
      if (res.ok) setMarketplaceAgents(await res.json())
    } catch {
      setMarketplaceAgents(fallbackMarketplace)
    }
  }

  // Merge incoming page of runs without wiping older pages loaded via infinite scroll
  const mergeRunsPage = (incoming: Run[], isFirstPage: boolean) => {
    setRuns(prev => {
      if (prev.length === 0) return incoming
      if (isFirstPage) {
        const incomingIds = new Set(incoming.map(r => r.id))
        const older = prev.filter(r => !incomingIds.has(r.id))
        return [...incoming, ...older]
      }
      const existingIds = new Set(prev.map(r => r.id))
      const uniqueNew = incoming.filter(r => !existingIds.has(r.id))
      return uniqueNew.length > 0 ? [...prev, ...uniqueNew] : prev
    })
  }

  // Fetch User's Private Workspace Data (Only for authenticated user)
  const loadUserData = async () => {
    if (!isAuthenticated) return
    try {
      const [profileRes, runsRes, workersRes, webhooksRes, budgetRes] = await Promise.all([
        fetch('/api/user/me', { headers: { 'X-Org-Id': currentOrg } }),
        fetch(`/api/user/runs/paged?page=0&size=${RUNS_PAGE_SIZE}`, { headers: { 'X-Org-Id': currentOrg } }),
        fetch('/api/worker/nodes'),
        fetch('/api/webhooks/deliveries'),
        fetch('/api/orchestration/budget', { headers: { 'X-Org-Id': currentOrg } })
      ])

      if (profileRes.ok) {
        const profile = await profileRes.json()
        setMySubscriptions(profile.activeAgents || [])
      }
      if (runsRes.ok) {
        const data = await runsRes.json()
        const items: Run[] = Array.isArray(data) ? data : (data.items || [])
        mergeRunsPage(items, true)
        if (!Array.isArray(data)) {
          setRunsTotal(typeof data.totalElements === 'number' ? data.totalElements : items.length)
          if (runsPageRef.current === 0) {
            setRunsHasMore(Boolean(data.hasNext))
          }
        }
      }
      if (workersRes.ok) setWorkers(await workersRes.json())
      if (webhooksRes.ok) setWebhooks(await webhooksRes.json())
      if (budgetRes.ok) setBudgetInfo(await budgetRes.json())
      const reposRes = await fetch('/api/github/repos', { headers: { 'X-Org-Id': currentOrg || 'demo-org' } })
      if (reposRes.ok) {
        const repoObjs = await reposRes.json()
        setConnectedRepos(repoObjs.map((r: any) => r.fullName))
      }
    } catch {
      // Fallback
    }
  }

  const loadMoreRuns = async () => {
    if (!isAuthenticated || !runsHasMore || runsLoadingMoreRef.current) return
    runsLoadingMoreRef.current = true
    setRunsLoadingMore(true)
    const nextPage = runsPage + 1
    try {
      const res = await fetch(`/api/user/runs/paged?page=${nextPage}&size=${RUNS_PAGE_SIZE}`, {
        headers: { 'X-Org-Id': currentOrg }
      })
      if (res.ok) {
        const data = await res.json()
        const items: Run[] = data.items || []
        mergeRunsPage(items, false)
        runsPageRef.current = nextPage
        setRunsPage(nextPage)
        setRunsHasMore(Boolean(data.hasNext))
        if (typeof data.totalElements === 'number') {
          setRunsTotal(data.totalElements)
        }
      }
    } catch {
      // Ignore transient network error; user can scroll again
    } finally {
      runsLoadingMoreRef.current = false
      setRunsLoadingMore(false)
    }
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const installationIdParam = params.get('installation_id')
    const codeParam = params.get('code')
    const setupAction = params.get('setup_action')
    const stateParam = params.get('state')

    if (installationIdParam || codeParam) {
      window.history.replaceState({}, document.title, window.location.pathname)
      const targetOrg = stateParam || currentOrg || 'demo-org'
      fetch('/api/github/callback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Org-Id': targetOrg },
        body: JSON.stringify({
          code: codeParam,
          installationId: installationIdParam ? Number(installationIdParam) : null,
          setupAction,
          state: targetOrg
        })
      })
        .then(r => (r.ok ? r.json() : Promise.reject()))
        .then(inst => {
          setActiveTab('github')
          setNotice(`Connected GitHub App installation #${inst.installationId} (${inst.accountLogin})`)
          loadUserData()
        })
        .catch(() => {
          setNotice('GitHub OAuth callback failed. Please try connecting again.')
        })
    }
  }, [])

  useEffect(() => {
    setRuns([])
    runsPageRef.current = 0
    setRunsPage(0)
    setRunsHasMore(false)
    setRunsTotal(0)
    runsLoadingMoreRef.current = false
    loadMarketplace()
    loadUserData()
    const timer = setInterval(() => {
      loadUserData()
    }, 3000)

    let es: EventSource | null = null
    if (isAuthenticated) {
      es = new EventSource(`/api/stream/runs?orgId=${encodeURIComponent(currentOrg || 'demo-org')}`)
      es.addEventListener('run-update', (e: MessageEvent) => {
        try {
          const updated = JSON.parse(e.data) as Run
          setRuns(prev => {
            const idx = prev.findIndex(r => r.id === updated.id)
            if (idx === -1) return [updated, ...prev]
            const next = [...prev]
            next[idx] = updated
            return next
          })
        } catch {
          // Ignore malformed SSE payload
        }
      })
    }

    return () => {
      clearInterval(timer)
      if (es) es.close()
    }
  }, [isAuthenticated, currentOrg])

  useEffect(() => {
    const sentinel = runsSentinelRef.current
    if (!sentinel || !runsHasMore || activeTab !== 'workspace') return
    const observer = new IntersectionObserver(
      entries => {
        if (entries[0]?.isIntersecting) {
          loadMoreRuns()
        }
      },
      { rootMargin: '200px' }
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [runsHasMore, runsPage, activeTab, isAuthenticated, currentOrg])

  useEffect(() => {
    if (!profileMenuOpen) return
    const handleClickOutside = (e: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false)
      }
    }
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setProfileMenuOpen(false)
    }
    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleEscape)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleEscape)
    }
  }, [profileMenuOpen])

  // Check if a specific agent is owned/purchased
  const isAgentOwned = (slug: string) => {
    return mySubscriptions.some(sub => sub.agentSlug.toLowerCase() === slug.toLowerCase())
  }

  // Handle purchasing an agent from public marketplace
  const handlePurchase = async (agent: MarketplaceAgent) => {
    if (!isAuthenticated) {
      setNotice('Sign in to hire agents for your engineering team')
      return
    }

    try {
      const res = await fetch('/api/user/purchase', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Org-Id': currentOrg
        },
        body: JSON.stringify({ agentSlug: agent.slug })
      })

      if (res.status === 201) {
        setNotice(`Hired ${agent.name} — now available in your workspace`)
        await loadUserData()
        setActiveTab('workspace')
      } else if (res.status === 409) {
        setNotice(`${agent.name} is already in your workforce`)
        setActiveTab('workspace')
      } else {
        const err = await res.json().catch(() => null)
        setNotice(err?.detail || err?.error || `Failed to hire ${agent.name} (HTTP ${res.status})`)
      }
    } catch {
      setNotice('Failed to hire agent. Check that the backend server is running')
    }
  }

  // Handle dispatching a run to a purchased agent
  const handleDispatch = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!isAgentOwned(selectedAgentForDispatch)) {
      setNotice('Hire this agent from the marketplace before deploying it')
      return
    }

    try {
      const res = await fetch('/api/user/runs', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Org-Id': currentOrg
        },
        body: JSON.stringify({
          agentSlug: selectedAgentForDispatch,
          repository: form.repository,
          issueNumber: Number(form.issueNumber),
          issueTitle: form.issueTitle
        })
      })

      if (res.ok) {
        setOpenDispatchModal(false)
        setNotice('Task queued. A specialized worker will claim it shortly')
        loadUserData()
      } else {
        const err = await res.json()
        setNotice(err.detail || 'Could not queue task')
      }
    } catch {
      setNotice('API server unreachable')
    }
  }

  return (
    <main>
      {/* Top Navbar */}
      <nav>
        <div className="nav-inner">
          <a
            className="brand"
            href="#top"
            onClick={() => setActiveTab('marketplace')}
          >
            <Logo />
          </a>

          {/* Tab Navigation */}
          <div className="nav-links" role="tablist" aria-label="Primary navigation">
            <button
              role="tab"
              aria-selected={activeTab === 'marketplace'}
              className={`nav-tab-btn ${activeTab === 'marketplace' ? 'active' : ''}`}
              onClick={() => setActiveTab('marketplace')}
            >
              <LayoutGrid size={16} strokeWidth={1.5} /> Marketplace
            </button>
            <button
              role="tab"
              aria-selected={activeTab === 'workspace'}
              className={`nav-tab-btn ${activeTab === 'workspace' ? 'active' : ''}`}
              onClick={() => {
                if (!isAuthenticated) {
                  setNotice('Sign in to access your workspace')
                  setLoginModalOpen(true)
                } else {
                  setActiveTab('workspace')
                }
              }}
            >
              <Cpu size={16} strokeWidth={1.5} /> Workspace
              {mySubscriptions.length > 0 && (
                <span className="nav-count">{mySubscriptions.length}</span>
              )}
            </button>
            <button
              role="tab"
              aria-selected={activeTab === 'pr-reviews'}
              className={`nav-tab-btn ${activeTab === 'pr-reviews' ? 'active' : ''}`}
              onClick={() => setActiveTab('pr-reviews')}
            >
              <FileSearch size={16} strokeWidth={1.5} /> PR Review
            </button>
            <button
              role="tab"
              aria-selected={activeTab === 'analytics'}
              className={`nav-tab-btn ${activeTab === 'analytics' ? 'active' : ''}`}
              onClick={() => setActiveTab('analytics')}
            >
              <BarChart3 size={16} strokeWidth={1.5} /> Analytics
            </button>
            <button
              role="tab"
              aria-selected={activeTab === 'creator'}
              className={`nav-tab-btn ${activeTab === 'creator' ? 'active' : ''}`}
              onClick={() => setActiveTab('creator')}
            >
              <Plus size={16} strokeWidth={1.5} /> Publish Agent
            </button>
            <button
              role="tab"
              aria-selected={activeTab === 'github'}
              className={`nav-tab-btn ${activeTab === 'github' ? 'active' : ''}`}
              onClick={() => setActiveTab('github')}
            >
              <GitFork size={16} strokeWidth={1.5} /> GitHub
              {connectedRepos.length > 0 && (
                <span className="nav-count">{connectedRepos.length}</span>
              )}
            </button>
          </div>

          {/* Auth status & controls */}
          <div className="nav-actions">
            {isAuthenticated ? (
              <div className="profile-menu" ref={profileMenuRef}>
                <button
                  type="button"
                  className={`profile-trigger ${profileMenuOpen ? 'open' : ''}`}
                  onClick={() => setProfileMenuOpen(prev => !prev)}
                  aria-label="Account menu"
                  aria-expanded={profileMenuOpen}
                  aria-haspopup="menu"
                >
                  <User size={16} strokeWidth={1.5} />
                </button>
                {profileMenuOpen && (
                  <div className="profile-dropdown" role="menu">
                    <div className="profile-email" title={currentUser || 'User'}>
                      {currentUser || 'User'}
                    </div>
                    <button
                      type="button"
                      role="menuitem"
                      className="profile-signout"
                      onClick={handleLogout}
                    >
                      <LogOut size={14} strokeWidth={1.5} /> Sign out
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <button
                className="primary compact"
                onClick={() => setLoginModalOpen(true)}
              >
                <LogIn size={16} strokeWidth={1.5} /> Sign in
              </button>
            )}
          </div>
        </div>
      </nav>

      {/* ========================================================================= */}
      {/* TAB 1: PUBLIC MARKETPLACE VIEW (NO AUTH REQUIRED)                         */}
      {/* ========================================================================= */}
      {activeTab === 'marketplace' && (
        <div className="tab-panel" key="marketplace">
          <section id="top" className="hero">
            <div className="hero-copy">
              <div className="eyebrow">
                <span className="status-dot live" />
                Engineering agent marketplace
              </div>
              <h1>Hire specialized AI engineers. Pay only for accepted PRs</h1>
              <p>
                Discover verified, task-specialized agents that investigate GitHub issues,
                patch private repositories in isolated sandboxes, run test suites, and open clean pull requests.
              </p>
              <div className="hero-actions">
                <a className="primary" href="#catalog">
                  Explore available agents <ArrowRight size={16} strokeWidth={1.5} />
                </a>
                {isAuthenticated ? (
                  <button className="secondary" onClick={() => setActiveTab('workspace')}>
                    Open workforce ({mySubscriptions.length}) <ArrowRight size={16} strokeWidth={1.5} />
                  </button>
                ) : (
                  <button className="secondary" onClick={() => setActiveTab('github')}>
                    Connect GitHub <GitFork size={16} strokeWidth={1.5} />
                  </button>
                )}
              </div>
              <div className="trust-row">
                <span><Award size={16} strokeWidth={1.5} /> Verified resolution benchmarks</span>
                <span><ShieldCheck size={16} strokeWidth={1.5} /> Isolated sandbox execution</span>
              </div>
            </div>

            <div className="hero-preview" aria-label="Sample agent execution preview">
              <div className="hero-preview-header">
                <div className="hero-preview-title">
                  <span className="status-dot live" />
                  <span>#142 · NullPointerException in PaymentRetryService</span>
                </div>
                <span className="tag ready">PR opened</span>
              </div>
              <div className="hero-preview-meta mono">
                <span>acme/payments-core</span>
                <span>3m 40s · ₹320</span>
              </div>
              <div className="hero-preview-terminal">
                <div className="hero-preview-line">
                  <span className="dim">01</span>
                  <span>sbfl.ochiai → PaymentRetryService.java:84 (0.94)</span>
                </div>
                <div className="hero-preview-line">
                  <span className="dim">02</span>
                  <span>ast.slice → 3 callers, 128 tokens</span>
                </div>
                <div className="hero-preview-line">
                  <span className="dim">03</span>
                  <span>critic.audit → assertions preserved, build green</span>
                </div>
                <div className="hero-preview-diff">
                  <div className="diff-del">- final String key = receipt.getIdempotencyKey().trim();</div>
                  <div className="diff-add">+ final String key = Objects.requireNonNullElse(receipt.getIdempotencyKey(), "").trim();<span className="terminal-cursor" aria-hidden="true" /></div>
                </div>
              </div>
              <div className="hero-preview-footer">
                <span>Bug Fix Specialist</span>
                <span className="mono">94.8% test resolution</span>
              </div>
            </div>
          </section>

          {/* Catalog Section */}
          <section id="catalog" className="section section-compact-top">
            <div className="section-top">
              <div>
                <span className="kicker">First-party specialist catalog</span>
                <h2>Discover & hire AI employees</h2>
              </div>
              <span className="text-button mono">
                {marketplaceAgents.length} verified specialists
              </span>
            </div>

            <div className="agent-grid">
              {marketplaceAgents.map((agent) => {
                const owned = isAgentOwned(agent.slug)
                return (
                  <article className="agent-card" key={agent.slug}>
                    <div className="card-top">
                      <div className="card-identity">
                        <div className="agent-icon">{agentIcon(agent.slug)}</div>
                        <div>
                          <h3>{agent.name}</h3>
                          <span className="version-tag">v{agent.version}</span>
                        </div>
                      </div>
                      {owned ? (
                        <span className="owned-badge"><CheckCircle2 size={14} strokeWidth={1.5} /> Hired</span>
                      ) : (
                        <span className="tag ready">{agent.availability}</span>
                      )}
                    </div>

                    <p>{agent.description}</p>

                    <div className="card-stats">
                      <div className="card-stat">
                        <b>{agent.verifiedSuccessRate}%</b>
                        <span>Test resolution rate</span>
                      </div>
                      <div className="card-stat">
                        <b>{agent.medianResolutionTime}</b>
                        <span>Median time</span>
                      </div>
                    </div>

                    <div className="capabilities-list">
                      {agent.capabilities.map(cap => (
                        <span className="cap-item" key={cap}>{cap}</span>
                      ))}
                    </div>

                    <div className="card-meta">
                      <span>{agent.stack}</span>
                      <strong>{agent.price}</strong>
                    </div>

                    {owned ? (
                      <button
                        className="outline agent-card-cta"
                        onClick={() => {
                          setSelectedAgentForDispatch(agent.slug)
                          setActiveTab('workspace')
                          setOpenDispatchModal(true)
                        }}
                      >
                        Deploy from Workspace <ArrowRight size={16} strokeWidth={1.5} />
                      </button>
                    ) : (
                      <button
                        className="primary agent-card-cta"
                        onClick={() => handlePurchase(agent)}
                      >
                        Hire Agent ({agent.price.split('/')[0].trim()}) <ArrowRight size={16} strokeWidth={1.5} />
                      </button>
                    )}
                  </article>
                )
              })}
            </div>
          </section>

          {/* Trust & Architecture Guardrails */}
          <section id="trust" className="trust-section">
            <div className="trust-inner">
              <div className="trust-copy">
                <span className="kicker">Architecture & safety</span>
                <h2>Why prompted wrappers fail and Forgeflow holds</h2>
                <p>
                  Every agent run slices the repository graph, checks historical verified patches,
                  and passes an AST safety gate before opening a pull request.
                </p>
                <button className="secondary compact" onClick={() => setActiveTab('pr-reviews')}>
                  Inspect PR Review <ArrowRight size={14} strokeWidth={1.5} />
                </button>
              </div>
              <div className="guardrails">
                <div className="guardrail-card">
                  <div className="guardrail-head">
                    <Zap size={16} strokeWidth={1.5} />
                    <span>Voyage AI Code RAG</span>
                  </div>
                  <p>Dense voyage-code-3 embeddings indexed in MongoDB locate relevant symbols across large repositories</p>
                </div>
                <div className="guardrail-card">
                  <div className="guardrail-head">
                    <Server size={16} strokeWidth={1.5} />
                    <span>Compiler AST Graph Slicing</span>
                  </div>
                  <p>Traces class hierarchies and call sites to cut prompt tokens by 90% without losing context</p>
                </div>
                <div className="guardrail-card">
                  <div className="guardrail-head">
                    <Activity size={16} strokeWidth={1.5} />
                    <span>Vector Episodic Memory</span>
                  </div>
                  <p>Recalls verified PR patches from similar historical bugs before generating a candidate fix</p>
                </div>
                <div className="guardrail-card">
                  <div className="guardrail-head">
                    <ShieldCheck size={16} strokeWidth={1.5} />
                    <span>AST Diff Safety Gate</span>
                  </div>
                  <p>Blocks diffs that delete test assertions, weaken checks, or break public API contracts</p>
                </div>
              </div>
            </div>
          </section>

          {/* Marketplace Footer */}
          <footer className="site-footer">
            <div className="site-footer-inner">
              <div className="site-footer-brand">
                <a className="brand" href="#top" onClick={() => setActiveTab('marketplace')}>
                  <Logo />
                </a>
                <p>
                  Task-specialized engineering agents for GitHub issues, dependency remediation, test repair, and PR audits.
                </p>
              </div>
              <div className="site-footer-links">
                <a href="#catalog">Catalog</a>
                <a href="#trust">Architecture</a>
                <button
                  type="button"
                  onClick={() => {
                    if (!isAuthenticated) {
                      setLoginModalOpen(true)
                    } else {
                      setActiveTab('workspace')
                    }
                  }}
                >
                  Workspace
                </button>
                <button type="button" onClick={() => setActiveTab('pr-reviews')}>
                  PR Review
                </button>
                <button type="button" onClick={() => setActiveTab('github')}>
                  GitHub App
                </button>
              </div>
            </div>
            <div className="site-footer-bottom">
              <span>© 2026 Forgeflow</span>
              <span className="mono">Sandboxed execution · Pay per accepted PR</span>
            </div>
          </footer>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: PRIVATE CUSTOMER WORKSPACE (AUTH REQUIRED)                        */}
      {/* ========================================================================= */}
      {activeTab === 'workspace' && (
        <div className="tab-panel" key="workspace">
          {/* Customer Organization Banner */}
          <section className="metrics">
            <div>
              <b>{mySubscriptions.length}</b>
              <span>Hired specialized agents</span>
            </div>
            <div>
              <b>{runs.length}</b>
              <span>Backlog issues resolved</span>
            </div>
            <div>
              <b>₹{budgetInfo.availableBalanceInr.toFixed(0)}</b>
              <span>Available ledger balance</span>
            </div>
          </section>

          {/* Section: Hired Workforce */}
          <section className="section section-compact-bottom">
            <div className="section-top">
              <div>
                <span className="kicker">Your hired workforce</span>
                <h2>Active AI employees</h2>
              </div>
              <button
                className="primary compact"
                onClick={() => setOpenDispatchModal(true)}
                disabled={mySubscriptions.length === 0}
              >
                <Plus size={16} strokeWidth={1.5} /> Dispatch issue to agent
              </button>
            </div>

            {mySubscriptions.length > 0 ? (
              <div className="agent-grid">
                {mySubscriptions.map(sub => {
                  const meta = marketplaceAgents.find(a => a.slug === sub.agentSlug)
                  return (
                    <article className="agent-card workspace-card" key={sub.id}>
                      <div className="card-top">
                        <div className="agent-icon"><Cpu size={18} strokeWidth={1.5} /></div>
                        <span className="owned-badge"><CheckCircle2 size={14} strokeWidth={1.5} /> Ready for work</span>
                      </div>
                      <h3>{sub.agentName}</h3>
                      <p>{meta?.description || 'Hired AI specialist'}</p>
                      <div className="card-meta">
                        <span>Hired: {new Date(sub.purchasedAt).toLocaleDateString()}</span>
                        <strong>{meta?.stack || 'Java · TypeScript'}</strong>
                      </div>
                      <button
                        className="outline"
                        onClick={() => {
                          setSelectedAgentForDispatch(sub.agentSlug)
                          setOpenDispatchModal(true)
                        }}
                      >
                        Assign GitHub Issue <ArrowRight size={16} strokeWidth={1.5} />
                      </button>
                    </article>
                  )
                })}
              </div>
            ) : (
              <div className="empty-state-card">
                  <h3>No agents hired yet</h3>
                  <p>Browse the public marketplace to hire an agent for your tech stack</p>
                <button
                  className="primary"
                    style={{ marginTop: 16 }}
                  onClick={() => setActiveTab('marketplace')}
                >
                    Browse Marketplace <ArrowRight size={16} strokeWidth={1.5} />
                </button>
              </div>
            )}
          </section>

          {/* Section: Distributed Workers */}
          <section className="section section-flush-top section-compact-bottom">
            <div className="section-top">
              <div>
                <span className="kicker">Execution fleet</span>
                <h2>Dedicated worker nodes</h2>
              </div>
              <span className="text-button mono">
                {workers.filter(w => w.status !== 'OFFLINE').length || 1} online
              </span>
            </div>

            <div className="worker-grid">
              {workers.length > 0 ? workers.map(w => (
                <div className="worker-card" key={w.workerId}>
                  <div className="worker-card-header">
                    <h4><Server size={16} strokeWidth={1.5} /> {w.workerId}</h4>
                    <span className={`worker-pill ${w.status === 'BUSY' ? 'busy' : ''}`}>{w.status}</span>
                  </div>
                  <p>Host: {w.hostname} ({w.ipAddress})</p>
                  <p className="tabular">Jobs processed: {w.completedRunsCount}</p>
                  <div className="skill-tags">
                    {w.supportedSkills.map(s => <span className="skill-tag" key={s}>{s}</span>)}
                  </div>
                </div>
              )) : (
                <div className="worker-card">
                  <div className="worker-card-header">
                      <h4><Server size={16} strokeWidth={1.5} /> worker-node-daemon-1</h4>
                    <span className="worker-pill">STANDBY</span>
                  </div>
                  <p>Host: srv-remote-us.forgeflow.net (192.168.1.12)</p>
                  <p>Specialization: Bug Fixer, Dependency Remediation, Test Repair</p>
                  <div className="skill-tags">
                    <span className="skill-tag">bug-fix</span>
                    <span className="skill-tag">dependency-remediation</span>
                    <span className="skill-tag">test-repair</span>
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* Section: Task Run History & Diffs */}
          <section className="section runs">
            <div className="section-top">
              <div>
                <span className="kicker">Work queue and audit trail</span>
                <h2>Execution history & pull requests</h2>
              </div>
              {runs.length > 0 && (
                <span className="run-count-meta tabular">
                  Showing {runs.length}{runsTotal > runs.length ? ` of ${runsTotal}` : ''} run{runs.length === 1 ? '' : 's'}
                </span>
              )}
            </div>

            <div className="run-table">
              <div className="table-head">
                <span>Issue & Repository</span>
                <span>Assigned Agent</span>
                <span>Status & Worker</span>
                <span>Tokens & Spend</span>
                <span>PR & Diff</span>
              </div>

              {runs.length ? runs.map(run => {
                const isActive = ['QUEUED', 'RUNNING', 'INVESTIGATING', 'PATCHING', 'VERIFYING'].includes(run.status)
                const showLiveLog = isActive || Boolean(expandedLogRuns[run.id])
                return (
                  <div className="run-row" key={run.id}>
                    <div className="run-row-grid">
                  <div>
                        <b className="tabular">#{run.issueNumber} · {run.issueTitle}</b>
                    <small>{run.repository}</small>
                    {run.currentStep && (
                      <div className="run-step-badge">
                            <Terminal size={12} strokeWidth={1.5} />
                        {run.currentStep}
                      </div>
                    )}
                  </div>

                  <span>{run.agentName}</span>

                  <div>
                    <span className={'status ' + run.status.toLowerCase()}><i/>{statusLabel(run.status)}</span>
                        <small>
                      {run.assignedWorkerId ? `Node: ${run.assignedWorkerId}` : 'Awaiting worker'}
                    </small>
                  </div>

                  <div>
                        <b className="tabular">₹{(run.costInr || run.cost || 0).toFixed(0)}</b>
                    {(run.inputTokens || run.outputTokens) ? (
                      <div className="token-stat">{run.inputTokens} in / {run.outputTokens} out</div>
                    ) : <div className="token-stat">Budget Capped</div>}
                  </div>

                  <div>
                    {run.pullRequestUrl ? (
                      <a href={run.pullRequestUrl} target="_blank" rel="noreferrer" className="pr-link">
                            Review PR <ExternalLink size={14} strokeWidth={1.5} />
                      </a>
                    ) : (
                            <span className="mono" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>{isActive ? 'In progress' : 'Finished'}</span>
                    )}
                    {!isActive && (
                      <button
                        type="button"
                            className="text-action-btn"
                            onClick={() => setExpandedLogRuns(prev => ({ ...prev, [run.id]: !prev[run.id] }))}
                      >
                        {showLiveLog ? 'Hide Live Log' : 'View Step Log'}
                      </button>
                    )}
                    {run.diffSummary && (
                          <details style={{ marginTop: 8, fontSize: 12 }}>
                            <summary style={{ cursor: 'pointer', color: 'var(--accent-ink)' }}>Inspect Patch</summary>
                        <div className="diff-box">{run.diffSummary}</div>
                      </details>
                    )}
                  </div>
                  </div>
                  {showLiveLog && <LiveRunActivity runId={run.id} isActive={isActive} />}
                </div>
              )}) : (
                <div className="empty">
                    <History size={20} strokeWidth={1.5} />
                    <span>No tasks run yet. Click "Dispatch issue to agent" to initiate work</span>
                </div>
              )}

              {runs.length > 0 && (
                <div ref={runsSentinelRef} className="run-scroll-sentinel">
                  {runsLoadingMore ? (
                    <span>Loading more executions...</span>
                  ) : runsHasMore ? (
                    <button type="button" className="text-action-btn" onClick={loadMoreRuns}>
                      Load more ({Math.max(0, runsTotal - runs.length)} remaining)
                    </button>
                  ) : (
                    <span>All {runsTotal || runs.length} execution{runs.length === 1 ? '' : 's'} loaded</span>
                  )}
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 3: PR INSIGHTS & CODE REVIEW (INTEGRATED PR-ANALYSIS)                 */}
      {/* ========================================================================= */}
      {activeTab === 'pr-reviews' && (
        <div className="tab-panel" key="pr-reviews">
          <PrReviewView orgId={currentOrg} />
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 3B: CLICKHOUSE ANALYTICS (LLM SPEND & PR SECURITY TRENDS)             */}
      {/* ========================================================================= */}
      {activeTab === 'analytics' && (
        <div className="tab-panel" key="analytics">
          <AnalyticsView orgId={currentOrg} />
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 3C: CREATOR STUDIO (MULTI-CREATOR MARKETPLACE PUBLISHING & PAYOUTS)   */}
      {/* ========================================================================= */}
      {activeTab === 'creator' && (
        <div className="tab-panel" key="creator">
          <CreatorStudioView
            orgId={currentOrg}
            currentUser={currentUser}
            onAgentsChanged={loadMarketplace}
          />
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 4: 1-CLICK GITHUB APP ONBOARDING & PER-REPO AUTOMATION RULES          */}
      {/* ========================================================================= */}
      {activeTab === 'github' && (
        <div className="tab-panel" key="github">
          <GithubOnboardingView
            orgId={currentOrg || 'demo-org'}
            onNotify={msg => setNotice(msg)}
            onSelectRepoForDispatch={repoFullName => {
              setForm(f => ({ ...f, repository: repoFullName }))
              setActiveTab('workspace')
              setOpenDispatchModal(true)
            }}
          />
        </div>
      )}

      {/* Toast Notification */}
      {notice && (
        <div className="toast">
          {notice}
          <button onClick={() => setNotice('')}><X size={16}/></button>
        </div>
      )}

      {/* Modal: Sign In / Workspace Login & Signup */}
      {loginModalOpen && (
        <div className="modal-backdrop" onMouseDown={() => setLoginModalOpen(false)}>
          <form className="modal" onSubmit={handleAuthSubmit} onMouseDown={e => e.stopPropagation()}>
            <button type="button" className="close" onClick={() => setLoginModalOpen(false)}>
              <X size={16} strokeWidth={1.5} />
            </button>
            <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
              <button
                type="button"
                className={authModalMode === 'login' ? 'primary compact' : 'ghost compact'}
                onClick={() => { setAuthModalMode('login'); setAuthError(''); }}
              >
                Sign In
              </button>
              <button
                type="button"
                className={authModalMode === 'signup' ? 'primary compact' : 'ghost compact'}
                onClick={() => { setAuthModalMode('signup'); setAuthError(''); }}
              >
                Create Account
              </button>
            </div>

            <span className="kicker">Workspace access</span>
            <h2>{authModalMode === 'signup' ? 'Create a new account' : 'Sign in to your workspace'}</h2>
            <p>{authModalMode === 'signup' ? 'Register your username and password to secure your workspace' : 'Enter your credentials to access your hired AI employees'}</p>

            {authError && (
              <div className="banner-error" style={{ marginBottom: 16 }}>
                {authError}
              </div>
            )}

            <label>
              Username / Email
              <input
                type="text"
                placeholder="e.g. dhruvrajsolanki"
                value={authForm.username}
                onChange={e => setAuthForm({ ...authForm, username: e.target.value })}
                required
                autoFocus
              />
            </label>

            {authModalMode === 'signup' && (
              <label>
                Organization / Team ID
                <input
                  type="text"
                  placeholder="e.g. acme-payments (optional)"
                  value={authForm.orgId}
                  onChange={e => setAuthForm({ ...authForm, orgId: e.target.value })}
                />
              </label>
            )}

            <label>
              Password
              <input
                type="password"
                placeholder="Min 6 characters"
                value={authForm.password}
                onChange={e => setAuthForm({ ...authForm, password: e.target.value })}
                required
              />
            </label>

            <button className="primary full" type="submit" style={{ marginTop: 10 }}>
              {authModalMode === 'signup' ? 'Create Account & Allocate Balance' : 'Sign In'} <ArrowRight size={17}/>
            </button>
          </form>
        </div>
      )}

      {/* Modal: Dispatch Issue to Hired Agent */}
      {openDispatchModal && (
        <div className="modal-backdrop" onMouseDown={() => setOpenDispatchModal(false)}>
          <form className="modal" onSubmit={handleDispatch} onMouseDown={e => e.stopPropagation()}>
            <button type="button" className="close" onClick={() => setOpenDispatchModal(false)}>
              <X size={16} strokeWidth={1.5} />
            </button>
            <span className="kicker">Dispatch to hired agent</span>
            <h2>Queue an engineering issue</h2>
            <p>Select which hired agent will investigate, apply patches, and run tests</p>

            <label>
              Select Hired Agent
              <Select
                value={selectedAgentForDispatch}
                onChange={setSelectedAgentForDispatch}
                options={mySubscriptions.map(sub => ({
                  value: sub.agentSlug,
                  label: sub.agentName,
                  hint: sub.agentSlug
                }))}
                placeholder="Choose an agent"
              />
            </label>

            <label>
              Repository (Owner/Name)
              <input
                list="connected-repos-list"
                value={form.repository}
                onChange={e => setForm({ ...form, repository: e.target.value })}
                placeholder="owner/repo"
                required
              />
              <datalist id="connected-repos-list">
                {connectedRepos.map(repo => (
                  <option key={repo} value={repo} />
                ))}
              </datalist>
            </label>

            <label>
              Issue Number
              <input
                type="number"
                min="1"
                value={form.issueNumber}
                onChange={e => setForm({ ...form, issueNumber: e.target.value })}
                required
              />
            </label>

            <label>
              Issue Title / Bug Description
              <input
                value={form.issueTitle}
                onChange={e => setForm({ ...form, issueTitle: e.target.value })}
                required
              />
            </label>

            <button className="primary full" type="submit">
              Dispatch to Isolated Worker <ArrowRight size={17}/>
            </button>
          </form>
        </div>
      )}
    </main>
  )
}

export default App
