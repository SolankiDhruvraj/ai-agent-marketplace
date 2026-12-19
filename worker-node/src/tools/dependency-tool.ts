import * as fs from 'fs';
import * as path from 'path';
import { execFileSync } from 'child_process';

export type Ecosystem = 'npm' | 'maven';

export interface BreakingChangeNote {
  summary: string;
  searchHint: string;
  migrationGuide: string;
  autoMigratable?: boolean;
}

export interface AdvisoryItem {
  ecosystem: Ecosystem;
  manifestFile: string;
  library: string;
  currentVersion: string;
  recommendedVersion: string;
  cveId: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  breakingChangeRisk: 'NONE' | 'LOW' | 'MEDIUM' | 'HIGH';
  source: 'npm-audit' | 'builtin-kb';
  description?: string;
  breakingChanges: BreakingChangeNote[];
}

export interface UpgradeResult {
  success: boolean;
  manifestFile: string;
  library: string;
  previousVersion?: string;
  newVersion?: string;
  message: string;
  breakingChanges: BreakingChangeNote[];
}

export interface MigrationResult {
  success: boolean;
  filesChanged: string[];
  replacements: number;
  details: string[];
}

interface KnownVulnRule {
  ecosystem: Ecosystem;
  library: string;
  fixedIn: string;
  cveId: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  breakingChangeRisk: 'NONE' | 'LOW' | 'MEDIUM' | 'HIGH';
  description: string;
  breakingChanges?: BreakingChangeNote[];
}

/**
 * Curated CVE & upgrade knowledge base for React (npm) and Spring Boot (Maven) ecosystems.
 * Used alongside live `npm audit --json` when available.
 */
const KNOWN_VULNS: KnownVulnRule[] = [
  // ── Spring Boot / Java (Maven) ──
  {
    ecosystem: 'maven',
    library: 'spring-boot-starter-parent',
    fixedIn: '3.4.3',
    cveId: 'CVE-2024-38820 / SB-SECURITY',
    severity: 'HIGH',
    breakingChangeRisk: 'HIGH',
    description: 'Upgrade Spring Boot parent to a supported patched line (3.4.x) to remediate Spring Framework, Security, and Tomcat CVEs.',
    breakingChanges: [
      {
        summary: 'Spring Boot 2.x -> 3.x requires Jakarta EE namespace',
        searchHint: 'javax.servlet|javax.persistence|javax.validation',
        migrationGuide: 'Replace javax.servlet.*, javax.persistence.*, javax.validation.* imports with jakarta.* (use migrate_code).',
        autoMigratable: true
      },
      {
        summary: 'Spring Security 6 removed WebSecurityConfigurerAdapter and antMatchers',
        searchHint: 'WebSecurityConfigurerAdapter|antMatchers',
        migrationGuide: 'Expose a SecurityFilterChain @Bean and replace .antMatchers(...) with .requestMatchers(...).'
      }
    ]
  },
  {
    ecosystem: 'maven',
    library: 'spring-webmvc',
    fixedIn: '6.1.14',
    cveId: 'CVE-2024-38819',
    severity: 'HIGH',
    breakingChangeRisk: 'MEDIUM',
    description: 'Path traversal vulnerability in functional web frameworks serving static resources.',
    breakingChanges: [
      {
        summary: 'Spring 6 uses PathPatternParser and Jakarta Servlet API',
        searchHint: 'javax.servlet',
        migrationGuide: 'Ensure jakarta.servlet.* imports and verify WebMvcConfigurer path matching.',
        autoMigratable: true
      }
    ]
  },
  {
    ecosystem: 'maven',
    library: 'spring-web',
    fixedIn: '6.1.14',
    cveId: 'CVE-2024-38816',
    severity: 'HIGH',
    breakingChangeRisk: 'MEDIUM',
    description: 'Path traversal / DoS vulnerability in Spring Web resource handling.'
  },
  {
    ecosystem: 'maven',
    library: 'spring-core',
    fixedIn: '6.1.14',
    cveId: 'CVE-2022-22965',
    severity: 'CRITICAL',
    breakingChangeRisk: 'MEDIUM',
    description: 'Spring4Shell / RCE in vulnerable Spring Core versions.'
  },
  {
    ecosystem: 'maven',
    library: 'spring-security-core',
    fixedIn: '6.3.4',
    cveId: 'CVE-2024-38821',
    severity: 'HIGH',
    breakingChangeRisk: 'MEDIUM',
    description: 'Authorization bypass risk in Spring Security versions prior to 6.3.4.',
    breakingChanges: [
      {
        summary: 'Spring Security 6 authorizeRequests/antMatchers replaced',
        searchHint: 'authorizeRequests|antMatchers|csrf\\(\\)\\.disable\\(\\)',
        migrationGuide: 'Use authorizeHttpRequests + requestMatchers and lambda DSL: .csrf(csrf -> csrf.disable()).'
      }
    ]
  },
  {
    ecosystem: 'maven',
    library: 'jackson-databind',
    fixedIn: '2.17.2',
    cveId: 'CVE-2022-42003',
    severity: 'HIGH',
    breakingChangeRisk: 'LOW',
    description: 'Deep wrapper array nesting DoS and unsafe deserialization hardening in jackson-databind.'
  },
  {
    ecosystem: 'maven',
    library: 'snakeyaml',
    fixedIn: '2.2',
    cveId: 'CVE-2022-1471',
    severity: 'CRITICAL',
    breakingChangeRisk: 'MEDIUM',
    description: 'Arbitrary code execution via Constructor deserialization in SnakeYAML < 2.0.',
    breakingChanges: [
      {
        summary: 'SnakeYAML 2.x requires explicit LoaderOptions in new Yaml(new Constructor(...))',
        searchHint: 'new Constructor\\(',
        migrationGuide: 'Pass new LoaderOptions() to new Constructor(Type.class, new LoaderOptions()) or use SafeConstructor.'
      }
    ]
  },
  {
    ecosystem: 'maven',
    library: 'log4j-core',
    fixedIn: '2.23.1',
    cveId: 'CVE-2021-44228',
    severity: 'CRITICAL',
    breakingChangeRisk: 'LOW',
    description: 'Log4Shell JNDI lookup remote code execution vulnerability.'
  },
  {
    ecosystem: 'maven',
    library: 'tomcat-embed-core',
    fixedIn: '10.1.31',
    cveId: 'CVE-2024-38286',
    severity: 'HIGH',
    breakingChangeRisk: 'LOW',
    description: 'Embedded Apache Tomcat denial of service / request smuggling fix.'
  },
  {
    ecosystem: 'maven',
    library: 'netty-handler',
    fixedIn: '4.1.115.Final',
    cveId: 'CVE-2024-47535',
    severity: 'HIGH',
    breakingChangeRisk: 'NONE',
    description: 'Netty SSL/HTTP2 DoS protection upgrade.'
  },
  {
    ecosystem: 'maven',
    library: 'commons-text',
    fixedIn: '1.12.0',
    cveId: 'CVE-2022-42889',
    severity: 'CRITICAL',
    breakingChangeRisk: 'NONE',
    description: 'Text4Shell arbitrary code execution via variable interpolation.'
  },
  {
    ecosystem: 'maven',
    library: 'logback-classic',
    fixedIn: '1.5.13',
    cveId: 'CVE-2024-12798',
    severity: 'HIGH',
    breakingChangeRisk: 'LOW',
    description: 'JaninoEventEvaluator arbitrary code execution fix in Logback.'
  },
  {
    ecosystem: 'maven',
    library: 'jjwt-api',
    fixedIn: '0.12.6',
    cveId: 'GHSA-JJWT-HARDENING',
    severity: 'MEDIUM',
    breakingChangeRisk: 'MEDIUM',
    description: 'JJWT 0.12.x API upgrade with stronger algorithm & parser enforcement.',
    breakingChanges: [
      {
        summary: 'JJWT 0.11 -> 0.12 parser API changed',
        searchHint: 'parserBuilder\\(\\)\\.setSigningKey|parseClaimsJws',
        migrationGuide: 'Use Jwts.parser().verifyWith(secretKey).build().parseSignedClaims(token).'
      }
    ]
  },

  // ── React / Frontend (npm) ──
  {
    ecosystem: 'npm',
    library: 'react',
    fixedIn: '18.3.1',
    cveId: 'REACT-SEC-UPGRADE',
    severity: 'MEDIUM',
    breakingChangeRisk: 'MEDIUM',
    description: 'Ensure React 18.3.x patched line for XSS/hydration safety and React DOM compatibility.',
    breakingChanges: [
      {
        summary: 'React 17 -> 18 replaced ReactDOM.render with createRoot',
        searchHint: 'ReactDOM\\.render\\(',
        migrationGuide: 'Import { createRoot } from "react-dom/client" and use createRoot(container).render(<App />).'
      }
    ]
  },
  {
    ecosystem: 'npm',
    library: 'react-dom',
    fixedIn: '18.3.1',
    cveId: 'REACT-DOM-UPGRADE',
    severity: 'MEDIUM',
    breakingChangeRisk: 'MEDIUM',
    description: 'Keep react-dom aligned with react 18.3.x.',
    breakingChanges: [
      {
        summary: 'ReactDOM.render deprecated/removed in React 18+',
        searchHint: 'ReactDOM\\.render\\(',
        migrationGuide: 'Use createRoot from "react-dom/client".'
      }
    ]
  },
  {
    ecosystem: 'npm',
    library: 'react-router-dom',
    fixedIn: '6.28.0',
    cveId: 'CVE-2024-51178',
    severity: 'HIGH',
    breakingChangeRisk: 'HIGH',
    description: 'Open redirect / XSS hardening in react-router-dom.',
    breakingChanges: [
      {
        summary: 'react-router-dom v5 -> v6 replaced Switch/Redirect/useHistory',
        searchHint: '<Switch|<Redirect|useHistory',
        migrationGuide: 'Replace <Switch> with <Routes>, component={} with element={<Comp />}, <Redirect> with <Navigate>, and useHistory() with useNavigate().'
      }
    ]
  },
  {
    ecosystem: 'npm',
    library: 'axios',
    fixedIn: '1.7.9',
    cveId: 'CVE-2024-39338',
    severity: 'HIGH',
    breakingChangeRisk: 'MEDIUM',
    description: 'SSRF and prototype pollution / CSRF token leakage fixes in axios.',
    breakingChanges: [
      {
        summary: 'axios 0.x -> 1.x changed AxiosHeaders & error typing',
        searchHint: 'AxiosRequestHeaders|axios\\.isAxiosError',
        migrationGuide: 'Use AxiosHeaders or headers.set(...) instead of mutating plain header objects in interceptors.'
      }
    ]
  },
  {
    ecosystem: 'npm',
    library: 'lodash',
    fixedIn: '4.17.21',
    cveId: 'CVE-2021-23337',
    severity: 'HIGH',
    breakingChangeRisk: 'NONE',
    description: 'Command injection in lodash template function and prototype pollution fixes.'
  },
  {
    ecosystem: 'npm',
    library: 'vite',
    fixedIn: '6.0.0',
    cveId: 'CVE-2024-45811',
    severity: 'MEDIUM',
    breakingChangeRisk: 'MEDIUM',
    description: 'Dev server path traversal / fs.deny bypass fixes in Vite.'
  },
  {
    ecosystem: 'npm',
    library: 'dompurify',
    fixedIn: '3.2.4',
    cveId: 'CVE-2025-26791',
    severity: 'HIGH',
    breakingChangeRisk: 'NONE',
    description: 'mXSS bypass vulnerability fix in DOMPurify.'
  },
  {
    ecosystem: 'npm',
    library: 'semver',
    fixedIn: '7.6.3',
    cveId: 'CVE-2022-25883',
    severity: 'HIGH',
    breakingChangeRisk: 'LOW',
    description: 'ReDoS vulnerability in semver regex handling.'
  },
  {
    ecosystem: 'npm',
    library: 'follow-redirects',
    fixedIn: '1.15.9',
    cveId: 'CVE-2024-28849',
    severity: 'MEDIUM',
    breakingChangeRisk: 'NONE',
    description: 'Proxy-Authorization header leakage on cross-origin redirect.'
  },
  {
    ecosystem: 'npm',
    library: 'ws',
    fixedIn: '8.18.0',
    cveId: 'CVE-2024-37890',
    severity: 'HIGH',
    breakingChangeRisk: 'NONE',
    description: 'DoS vulnerability when handling requests with many HTTP headers.'
  },
  {
    ecosystem: 'npm',
    library: 'express',
    fixedIn: '4.21.2',
    cveId: 'CVE-2024-43796',
    severity: 'MEDIUM',
    breakingChangeRisk: 'NONE',
    description: 'XSS vulnerability in response.redirect and path handling.'
  },
  {
    ecosystem: 'npm',
    library: 'qs',
    fixedIn: '6.13.1',
    cveId: 'CVE-2022-24999',
    severity: 'HIGH',
    breakingChangeRisk: 'NONE',
    description: 'Prototype pollution / DoS in qs query string parser.'
  }
];

function stripVersionPrefix(v: string): string {
  return (v || '').trim().replace(/^[\^~>=<v\s]+/, '').split(/\s+/)[0];
}

function parseVersionParts(v: string): number[] {
  const clean = stripVersionPrefix(v).replace(/[-+].*$/, '');
  return clean.split('.').map(p => {
    const n = parseInt(p, 10);
    return Number.isNaN(n) ? 0 : n;
  });
}

function isVersionLessThan(current: string, target: string): boolean {
  if (!current || current.includes('${') || current === 'latest' || current === '*') return false;
  const a = parseVersionParts(current);
  const b = parseVersionParts(target);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const av = a[i] || 0;
    const bv = b[i] || 0;
    if (av < bv) return true;
    if (av > bv) return false;
  }
  return false;
}

function normalizeSeverity(sev: string): AdvisoryItem['severity'] {
  const s = (sev || '').toUpperCase();
  if (s === 'CRITICAL') return 'CRITICAL';
  if (s === 'HIGH') return 'HIGH';
  if (s === 'MEDIUM' || s === 'MODERATE') return 'MEDIUM';
  return 'LOW';
}

function findManifestFiles(rootDir: string, targetName: string, maxDepth = 3): string[] {
  const found: string[] = [];
  const skipDirs = new Set(['node_modules', '.git', 'dist', 'build', 'target', '.next', 'coverage']);

  const walk = (dir: string, depth: number) => {
    if (depth > maxDepth || !fs.existsSync(dir)) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!skipDirs.has(entry.name)) {
          walk(path.join(dir, entry.name), depth + 1);
        }
      } else if (entry.name === targetName) {
        found.push(path.join(dir, entry.name));
      }
    }
  };

  walk(rootDir, 0);
  return found;
}

function getBreakingNotesForLibrary(library: string): BreakingChangeNote[] {
  const rule = KNOWN_VULNS.find(r => r.library.toLowerCase() === library.toLowerCase());
  return rule?.breakingChanges || [];
}

/**
 * Domain-Specific Tool: React & Spring Boot Dependency Vulnerability Scanner & Patcher.
 * Supports monorepos (root, frontend/, backend/), live `npm audit --json`,
 * Maven `pom.xml` version parsing/upgrading, breaking-change detection,
 * and deterministic code migrations (e.g. javax.* -> jakarta.*).
 */
export class DependencyTool {
  constructor(private workspaceDir: string) {}

  /**
   * Scans all package.json and pom.xml manifests in the workspace for CVEs and safe upgrades.
   */
  scanDependencies(): { foundAdvisories: AdvisoryItem[]; summary: string } {
    const advisories: AdvisoryItem[] = [];
    const seen = new Set<string>();

    const addUnique = (item: AdvisoryItem) => {
      const key = `${item.ecosystem}:${item.manifestFile}:${item.library}`;
      if (seen.has(key)) return;
      seen.add(key);
      advisories.push(item);
    };

    // 1. Scan all Maven pom.xml files
    const pomFiles = findManifestFiles(this.workspaceDir, 'pom.xml');
    for (const pomPath of pomFiles) {
      const relFile = path.relative(this.workspaceDir, pomPath);
      const pomContent = fs.readFileSync(pomPath, 'utf8');
      this.scanPomXml(pomContent, relFile).forEach(addUnique);
    }

    // 2. Scan all npm package.json files (KB + live npm audit)
    const pkgFiles = findManifestFiles(this.workspaceDir, 'package.json');
    for (const pkgPath of pkgFiles) {
      const relFile = path.relative(this.workspaceDir, pkgPath);
      this.scanPackageJson(pkgPath, relFile).forEach(addUnique);
      this.runLiveNpmAudit(path.dirname(pkgPath), relFile).forEach(addUnique);
    }

    const sevRank = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
    advisories.sort((a, b) => sevRank[b.severity] - sevRank[a.severity]);

    if (advisories.length === 0) {
      return {
        foundAdvisories: [],
        summary: `Scanned ${pomFiles.length} pom.xml and ${pkgFiles.length} package.json file(s): no known vulnerabilities detected.`
      };
    }

    const lines = advisories.map(a => {
      const migrateHint = a.breakingChanges.length > 0
        ? `\n    Breaking changes: ${a.breakingChanges.map(b => b.summary).join('; ')}`
        : '';
      return `• [${a.severity}] (${a.ecosystem}) ${a.manifestFile} -> ${a.library}: ${a.currentVersion} -> ${a.recommendedVersion} | ${a.cveId} | Risk: ${a.breakingChangeRisk}${migrateHint}`;
    });

    return {
      foundAdvisories: advisories,
      summary: `Found ${advisories.length} advisory item(s) across ${pomFiles.length} pom.xml and ${pkgFiles.length} package.json file(s):\n${lines.join('\n')}`
    };
  }

  /**
   * Surgically upgrade a vulnerable package in package.json or pom.xml.
   */
  upgradeDependency(params: {
    ecosystem: Ecosystem;
    file: string;
    library: string;
    targetVersion: string;
  }): UpgradeResult {
    const absPath = path.resolve(this.workspaceDir, params.file);
    if (!absPath.startsWith(path.resolve(this.workspaceDir))) {
      return {
        success: false,
        manifestFile: params.file,
        library: params.library,
        message: 'Security Error: target file path is outside workspace.',
        breakingChanges: []
      };
    }
    if (!fs.existsSync(absPath)) {
      return {
        success: false,
        manifestFile: params.file,
        library: params.library,
        message: `Manifest file not found: ${params.file}`,
        breakingChanges: []
      };
    }

    const breakingChanges = getBreakingNotesForLibrary(params.library);

    if (params.ecosystem === 'npm') {
      return this.upgradePackageJson(absPath, params.file, params.library, params.targetVersion, breakingChanges);
    }
    return this.upgradePomXml(absPath, params.file, params.library, params.targetVersion, breakingChanges);
  }

  /**
   * Apply safe, deterministic breaking-change code migrations after upgrades
   * (currently Spring Boot 2 -> 3 javax.* -> jakarta.* namespace migration).
   */
  applyCodeMigrations(mode: 'jakarta' | 'all' = 'jakarta'): MigrationResult {
    const result: MigrationResult = {
      success: true,
      filesChanged: [],
      replacements: 0,
      details: []
    };

    if (mode !== 'jakarta' && mode !== 'all') {
      return { ...result, success: false, details: [`Unsupported migration mode: ${mode}`] };
    }

    const javaFiles = this.findSourceFiles(/\.(java|kt)$/i);
    const rules: Array<[RegExp, string, string]> = [
      [/\bjavax\.servlet\./g, 'jakarta.servlet.', 'javax.servlet -> jakarta.servlet'],
      [/\bjavax\.persistence\./g, 'jakarta.persistence.', 'javax.persistence -> jakarta.persistence'],
      [/\bjavax\.validation\./g, 'jakarta.validation.', 'javax.validation -> jakarta.validation'],
      [/\bjavax\.annotation\./g, 'jakarta.annotation.', 'javax.annotation -> jakarta.annotation'],
      [/\bjavax\.transaction\./g, 'jakarta.transaction.', 'javax.transaction -> jakarta.transaction']
    ];

    for (const filePath of javaFiles) {
      let content = fs.readFileSync(filePath, 'utf8');
      let fileReplacements = 0;
      const appliedLabels: string[] = [];

      for (const [pattern, replacement, label] of rules) {
        const matches = content.match(pattern);
        if (matches && matches.length > 0) {
          content = content.replace(pattern, replacement);
          fileReplacements += matches.length;
          appliedLabels.push(`${label} (${matches.length})`);
        }
      }

      if (fileReplacements > 0) {
        fs.writeFileSync(filePath, content, 'utf8');
        const rel = path.relative(this.workspaceDir, filePath);
        result.filesChanged.push(rel);
        result.replacements += fileReplacements;
        result.details.push(`${rel}: ${appliedLabels.join(', ')}`);
      }
    }

    return result;
  }

  private scanPomXml(content: string, relFile: string): AdvisoryItem[] {
    const advisories: AdvisoryItem[] = [];
    const props = this.extractPomProperties(content);

    // Check Spring Boot parent version
    const parentMatch = content.match(
      /<parent>[\s\S]*?<artifactId>\s*(spring-boot-starter-parent)\s*<\/artifactId>[\s\S]*?<version>\s*([^<\s]+)\s*<\/version>[\s\S]*?<\/parent>/i
    );
    if (parentMatch) {
      const rule = KNOWN_VULNS.find(r => r.ecosystem === 'maven' && r.library === 'spring-boot-starter-parent');
      if (rule && isVersionLessThan(parentMatch[2], rule.fixedIn)) {
        advisories.push({
          ecosystem: 'maven',
          manifestFile: relFile,
          library: rule.library,
          currentVersion: parentMatch[2],
          recommendedVersion: rule.fixedIn,
          cveId: rule.cveId,
          severity: rule.severity,
          breakingChangeRisk: rule.breakingChangeRisk,
          source: 'builtin-kb',
          description: rule.description,
          breakingChanges: rule.breakingChanges || []
        });
      }
    }

    // Check explicit <dependency> blocks
    const depBlockRe = /<dependency>([\s\S]*?)<\/dependency>/gi;
    let depMatch: RegExpExecArray | null;
    while ((depMatch = depBlockRe.exec(content)) !== null) {
      const block = depMatch[1];
      const artifactMatch = block.match(/<artifactId>\s*([^<\s]+)\s*<\/artifactId>/i);
      const versionMatch = block.match(/<version>\s*([^<\s]+)\s*<\/version>/i);
      if (!artifactMatch || !versionMatch) continue;

      const artifactId = artifactMatch[1];
      let version = versionMatch[1];
      const propRef = version.match(/^\$\{([^}]+)\}$/);
      if (propRef && props[propRef[1]]) {
        version = props[propRef[1]];
      }

      const rule = KNOWN_VULNS.find(r => r.ecosystem === 'maven' && r.library === artifactId);
      if (rule && isVersionLessThan(version, rule.fixedIn)) {
        advisories.push({
          ecosystem: 'maven',
          manifestFile: relFile,
          library: artifactId,
          currentVersion: version,
          recommendedVersion: rule.fixedIn,
          cveId: rule.cveId,
          severity: rule.severity,
          breakingChangeRisk: rule.breakingChangeRisk,
          source: 'builtin-kb',
          description: rule.description,
          breakingChanges: rule.breakingChanges || []
        });
      }
    }

    return advisories;
  }

  private extractPomProperties(content: string): Record<string, string> {
    const props: Record<string, string> = {};
    const propsBlock = content.match(/<properties>([\s\S]*?)<\/properties>/i);
    if (!propsBlock) return props;
    const tagRe = /<([a-zA-Z0-9._-]+)>\s*([^<\s]+)\s*<\/\1>/g;
    let m: RegExpExecArray | null;
    while ((m = tagRe.exec(propsBlock[1])) !== null) {
      props[m[1]] = m[2];
    }
    return props;
  }

  private scanPackageJson(pkgPath: string, relFile: string): AdvisoryItem[] {
    const advisories: AdvisoryItem[] = [];
    let pkg: any;
    try {
      pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    } catch {
      return advisories;
    }

    const allDeps: Record<string, string> = {
      ...(pkg.dependencies || {}),
      ...(pkg.devDependencies || {})
    };

    for (const [depName, rawVersion] of Object.entries(allDeps)) {
      const rule = KNOWN_VULNS.find(r => r.ecosystem === 'npm' && r.library === depName);
      if (rule && isVersionLessThan(rawVersion, rule.fixedIn)) {
        advisories.push({
          ecosystem: 'npm',
          manifestFile: relFile,
          library: depName,
          currentVersion: rawVersion,
          recommendedVersion: rule.fixedIn,
          cveId: rule.cveId,
          severity: rule.severity,
          breakingChangeRisk: rule.breakingChangeRisk,
          source: 'builtin-kb',
          description: rule.description,
          breakingChanges: rule.breakingChanges || []
        });
      }
    }
    return advisories;
  }

  private runLiveNpmAudit(pkgDir: string, relFile: string): AdvisoryItem[] {
    const lockExists = fs.existsSync(path.join(pkgDir, 'package-lock.json'));
    if (!lockExists) return [];

    let rawJson = '';
    try {
      rawJson = execFileSync('npm', ['audit', '--json', '--omit=dev'], {
        cwd: pkgDir,
        encoding: 'utf8',
        timeout: 20000,
        stdio: ['ignore', 'pipe', 'ignore']
      });
    } catch (err: any) {
      // `npm audit` exits non-zero when vulnerabilities are found, while still printing valid JSON on stdout.
      rawJson = typeof err?.stdout === 'string' ? err.stdout : '';
    }

    if (!rawJson.trim()) return [];
    let audit: any;
    try {
      audit = JSON.parse(rawJson);
    } catch {
      return [];
    }

    const advisories: AdvisoryItem[] = [];
    const vulns = audit?.vulnerabilities;
    if (!vulns || typeof vulns !== 'object') return advisories;

    for (const [name, info] of Object.entries<any>(vulns)) {
      if (!info || !info.fixAvailable) continue;
      const fixObj = typeof info.fixAvailable === 'object' ? info.fixAvailable : null;
      const targetVersion = fixObj?.version || 'latest';
      const isMajor = Boolean(fixObj?.isSemVerMajor);
      const viaItem = Array.isArray(info.via) ? info.via.find((v: any) => typeof v === 'object' && v.url) : null;
      const cveId = viaItem?.url ? viaItem.url.split('/').pop() : `NPM-AUDIT-${name.toUpperCase()}`;

      advisories.push({
        ecosystem: 'npm',
        manifestFile: relFile,
        library: name,
        currentVersion: info.range || 'vulnerable',
        recommendedVersion: targetVersion,
        cveId,
        severity: normalizeSeverity(info.severity),
        breakingChangeRisk: isMajor ? 'HIGH' : 'LOW',
        source: 'npm-audit',
        description: viaItem?.title || `Vulnerability reported by npm audit for ${name}.`,
        breakingChanges: getBreakingNotesForLibrary(name)
      });
    }

    return advisories;
  }

  private upgradePackageJson(
    absPath: string,
    relFile: string,
    library: string,
    targetVersion: string,
    breakingChanges: BreakingChangeNote[]
  ): UpgradeResult {
    let pkg: any;
    try {
      pkg = JSON.parse(fs.readFileSync(absPath, 'utf8'));
    } catch (e: any) {
      return {
        success: false,
        manifestFile: relFile,
        library,
        message: `Failed to parse ${relFile}: ${e.message}`,
        breakingChanges
      };
    }

    const sections = ['dependencies', 'devDependencies', 'overrides'] as const;
    let previousVersion: string | undefined;
    let updatedSection: string | undefined;

    for (const section of sections) {
      if (pkg[section] && Object.prototype.hasOwnProperty.call(pkg[section], library)) {
        previousVersion = pkg[section][library];
        const prefixMatch = String(previousVersion).match(/^([\^~])/);
        const prefix = prefixMatch ? prefixMatch[1] : '^';
        const cleanTarget = stripVersionPrefix(targetVersion);
        pkg[section][library] = `${prefix}${cleanTarget}`;
        updatedSection = section;
        break;
      }
    }

    if (!updatedSection) {
      // Add to overrides for transitive dependency patching
      pkg.overrides = pkg.overrides || {};
      pkg.overrides[library] = stripVersionPrefix(targetVersion);
      updatedSection = 'overrides';
    }

    fs.writeFileSync(absPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');

    const newVersion = pkg[updatedSection][library];
    return {
      success: true,
      manifestFile: relFile,
      library,
      previousVersion: previousVersion || '(transitive)',
      newVersion,
      message: `Updated ${library} in ${relFile} (${updatedSection}): ${previousVersion || 'transitive'} -> ${newVersion}.`,
      breakingChanges
    };
  }

  private upgradePomXml(
    absPath: string,
    relFile: string,
    library: string,
    targetVersion: string,
    breakingChanges: BreakingChangeNote[]
  ): UpgradeResult {
    let xml = fs.readFileSync(absPath, 'utf8');
    const cleanTarget = stripVersionPrefix(targetVersion);

    // 1. Check <parent> block (e.g. spring-boot-starter-parent)
    const parentRe = new RegExp(
      `(<parent>[\\s\\S]*?<artifactId>\\s*${escapeRegex(library)}\\s*<\\/artifactId>[\\s\\S]*?<version>)([^<]+)(<\\/version>[\\s\\S]*?<\\/parent>)`,
      'i'
    );
    const parentMatch = xml.match(parentRe);
    if (parentMatch) {
      const prev = parentMatch[2].trim();
      xml = xml.replace(parentRe, `$1${cleanTarget}$3`);
      fs.writeFileSync(absPath, xml, 'utf8');
      return {
        success: true,
        manifestFile: relFile,
        library,
        previousVersion: prev,
        newVersion: cleanTarget,
        message: `Upgraded Maven parent ${library} in ${relFile}: ${prev} -> ${cleanTarget}.`,
        breakingChanges
      };
    }

    // 2. Check explicit <dependency> block
    const depRe = new RegExp(
      `(<dependency>[\\s\\S]*?<artifactId>\\s*${escapeRegex(library)}\\s*<\\/artifactId>[\\s\\S]*?<version>)([^<]+)(<\\/version>[\\s\\S]*?<\\/dependency>)`,
      'i'
    );
    const depMatch = xml.match(depRe);
    if (depMatch) {
      const prev = depMatch[2].trim();
      // If version references a <property>, update that property directly
      const propRef = prev.match(/^\$\{([^}]+)\}$/);
      if (propRef) {
        const propRe = new RegExp(`(<${escapeRegex(propRef[1])}>)([^<]+)(<\\/${escapeRegex(propRef[1])}>)`);
        const propMatch = xml.match(propRe);
        if (propMatch) {
          const prevProp = propMatch[2].trim();
          xml = xml.replace(propRe, `$1${cleanTarget}$3`);
          fs.writeFileSync(absPath, xml, 'utf8');
          return {
            success: true,
            manifestFile: relFile,
            library,
            previousVersion: `${prev} (${prevProp})`,
            newVersion: cleanTarget,
            message: `Upgraded Maven property <${propRef[1]}> for ${library} in ${relFile}: ${prevProp} -> ${cleanTarget}.`,
            breakingChanges
          };
        }
      }

      xml = xml.replace(depRe, `$1${cleanTarget}$3`);
      fs.writeFileSync(absPath, xml, 'utf8');
      return {
        success: true,
        manifestFile: relFile,
        library,
        previousVersion: prev,
        newVersion: cleanTarget,
        message: `Upgraded Maven dependency ${library} in ${relFile}: ${prev} -> ${cleanTarget}.`,
        breakingChanges
      };
    }

    return {
      success: false,
      manifestFile: relFile,
      library,
      message: `Could not locate ${library} with an explicit version in ${relFile}. Add a <dependencyManagement> override via apply_patch if it is transitive.`,
      breakingChanges
    };
  }

  private findSourceFiles(extRe: RegExp, maxDepth = 6): string[] {
    const found: string[] = [];
    const skipDirs = new Set(['node_modules', '.git', 'dist', 'build', 'target', '.next']);

    const walk = (dir: string, depth: number) => {
      if (depth > maxDepth || !fs.existsSync(dir)) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (!skipDirs.has(entry.name)) walk(full, depth + 1);
        } else if (extRe.test(entry.name)) {
          found.push(full);
        }
      }
    };

    walk(this.workspaceDir, 0);
    return found;
  }
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
