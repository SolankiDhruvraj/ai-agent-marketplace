import * as fs from 'fs';
import * as path from 'path';

export interface RepoConventions {
  reusableComponents: string[];
  cssTokens: string[];
  cssFiles: string[];
  backendLayers: {
    controllers: string[];
    services: string[];
    repositories: string[];
    models: string[];
  };
  styleProfile: {
    primaryLanguages: string[];
    indentation: '2-space' | '4-space' | 'tab' | 'mixed';
    quotes: 'single' | 'double' | 'mixed';
    semicolons: boolean;
    moduleSystem: 'ESM' | 'CJS' | 'mixed' | 'n/a';
    stylingApproach: string;
    testFramework: string;
  };
  summary: string;
}

const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'target', '.next', 'coverage', 'out', 'vendor'
]);

/**
 * Inspects a repository to discover existing UI components, CSS design tokens,
 * backend architecture layers, and coding style conventions so the Feature Builder
 * agent reuses existing components and matches repo style accurately.
 */
export class ConventionsTool {
  constructor(private workspaceDir: string) {}

  inspect(): RepoConventions {
    const files = this.listFiles(450);

    const reusableComponents: string[] = [];
    const cssFiles: string[] = [];
    const cssTokenSet = new Set<string>();
    const backendLayers = {
      controllers: [] as string[],
      services: [] as string[],
      repositories: [] as string[],
      models: [] as string[]
    };

    let twoSpace = 0;
    let fourSpace = 0;
    let tabIndent = 0;
    let singleQuotes = 0;
    let doubleQuotes = 0;
    let semiLines = 0;
    let nonSemiLines = 0;
    let esmCount = 0;
    let cjsCount = 0;
    let hasTs = false;
    let hasJsx = false;
    let hasJava = false;
    let hasPy = false;
    let hasTailwind = false;
    let testFramework = 'unknown';

    for (const rel of files) {
      const full = path.join(this.workspaceDir, rel);
      const lower = rel.toLowerCase();

      if (lower.endsWith('.ts') || lower.endsWith('.tsx')) hasTs = true;
      if (lower.endsWith('.tsx') || lower.endsWith('.jsx')) hasJsx = true;
      if (lower.endsWith('.java')) hasJava = true;
      if (lower.endsWith('.py')) hasPy = true;

      // Detect backend architecture layers (Java / Spring Boot)
      if (lower.endsWith('.java')) {
        if (/controller\.java$/.test(lower)) backendLayers.controllers.push(rel);
        else if (/service\.java$/.test(lower)) backendLayers.services.push(rel);
        else if (/repository\.java$/.test(lower)) backendLayers.repositories.push(rel);
        else if (/(document|entity|model)\.java$/.test(lower)) backendLayers.models.push(rel);
      }

      // Detect reusable UI components
      if (/\.(tsx|jsx)$/.test(lower) && !/\.(test|spec)\./.test(lower)) {
        try {
          const src = fs.readFileSync(full, 'utf8');
          const exports = src.match(/export\s+(?:default\s+)?function\s+([A-Z][A-Za-z0-9_]*)/g) || [];
          const constExports = src.match(/export\s+const\s+([A-Z][A-Za-z0-9_]*)\s*[=:]/g) || [];
          const names = [...exports, ...constExports]
            .map(m => m.replace(/.*?(?:function|const)\s+/, '').replace(/[=:].*/, '').trim())
            .filter(Boolean);
          if (names.length > 0 && reusableComponents.length < 30) {
            reusableComponents.push(`${rel} (${[...new Set(names)].slice(0, 4).join(', ')})`);
          }
        } catch {}
      }

      // Detect CSS files & design tokens (--var-name)
      if (/\.css$/.test(lower) && cssFiles.length < 10) {
        cssFiles.push(rel);
        try {
          const css = fs.readFileSync(full, 'utf8');
          if (/@tailwind|@import\s+["']tailwindcss/.test(css)) hasTailwind = true;
          const varMatches = css.match(/--[a-zA-Z0-9-]+(?=\s*:)/g) || [];
          for (const v of varMatches) {
            if (cssTokenSet.size < 40) cssTokenSet.add(v);
          }
        } catch {}
      }

      // Detect test framework & Tailwind from package.json / pom.xml
      if (lower.endsWith('package.json')) {
        try {
          const pkg = JSON.parse(fs.readFileSync(full, 'utf8'));
          const allDeps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
          if (allDeps.tailwindcss) hasTailwind = true;
          if (allDeps.vitest) testFramework = 'vitest';
          else if (allDeps.jest) testFramework = 'jest';
        } catch {}
      }
      if (lower.endsWith('pom.xml') && testFramework === 'unknown') {
        testFramework = 'junit5 / maven';
      }

      // Sample JS/TS style signals (first 60 files)
      if (/\.(ts|tsx|js|jsx|mjs)$/.test(lower) && (singleQuotes + doubleQuotes) < 400) {
        try {
          const src = fs.readFileSync(full, 'utf8');
          const lines = src.split('\n').slice(0, 80);
          for (const line of lines) {
            if (/^\t\S/.test(line)) tabIndent++;
            else if (/^    \S/.test(line)) fourSpace++;
            else if (/^  \S/.test(line)) twoSpace++;

            const trimmed = line.trim();
            if (/^import\s+/.test(trimmed)) esmCount++;
            if (/require\s*\(/.test(trimmed)) cjsCount++;
            if (trimmed.length > 8 && !trimmed.startsWith('//') && !trimmed.startsWith('*') && !/[{}:,]$/.test(trimmed)) {
              if (trimmed.endsWith(';')) semiLines++;
              else nonSemiLines++;
            }
          }
          singleQuotes += (src.match(/'[^'\n]{1,30}'/g) || []).length;
          doubleQuotes += (src.match(/"[^"\n]{1,30}"/g) || []).length;
        } catch {}
      }
    }

    const primaryLanguages: string[] = [];
    if (hasTs) primaryLanguages.push('TypeScript');
    if (hasJsx) primaryLanguages.push('React JSX/TSX');
    if (hasJava) primaryLanguages.push('Java (Spring Boot)');
    if (hasPy) primaryLanguages.push('Python');

    const indentation =
      tabIndent > twoSpace && tabIndent > fourSpace ? 'tab'
        : fourSpace > twoSpace ? '4-space'
          : twoSpace > 0 ? '2-space' : 'mixed';

    const quotes =
      singleQuotes > doubleQuotes * 1.3 ? 'single'
        : doubleQuotes > singleQuotes * 1.3 ? 'double' : 'mixed';

    const moduleSystem =
      esmCount > 0 && cjsCount === 0 ? 'ESM'
        : cjsCount > 0 && esmCount === 0 ? 'CJS'
          : esmCount > 0 && cjsCount > 0 ? 'mixed' : 'n/a';

    const stylingApproach = hasTailwind
      ? 'Tailwind CSS'
      : cssTokenSet.size > 0
        ? `CSS with custom variables (${cssFiles.slice(0, 2).join(', ')})`
        : cssFiles.length > 0
          ? `Plain CSS (${cssFiles.slice(0, 2).join(', ')})`
          : 'none detected';

    const cssTokens = Array.from(cssTokenSet);
    const semicolons = semiLines >= nonSemiLines;

    const lines = [
      '=== REPOSITORY CONVENTIONS & REUSABLE ASSETS ===',
      `Languages: ${primaryLanguages.join(', ') || 'Unknown'}`,
      `Style: ${indentation} indent, ${quotes} quotes, semicolons=${semicolons}, modules=${moduleSystem}`,
      `Styling: ${stylingApproach}`,
      `Test framework: ${testFramework}`,
      cssTokens.length > 0 ? `CSS Variables (reuse these!): ${cssTokens.slice(0, 25).join(', ')}` : '',
      reusableComponents.length > 0
        ? `Reusable UI Components:\n  - ${reusableComponents.slice(0, 15).join('\n  - ')}`
        : '',
      backendLayers.controllers.length > 0
        ? `Backend Controllers: ${backendLayers.controllers.slice(0, 10).join(', ')}`
        : '',
      backendLayers.services.length > 0
        ? `Backend Services: ${backendLayers.services.slice(0, 10).join(', ')}`
        : '',
      backendLayers.repositories.length > 0
        ? `Backend Repositories: ${backendLayers.repositories.slice(0, 10).join(', ')}`
        : '',
      '================================================'
    ].filter(Boolean);

    return {
      reusableComponents,
      cssTokens,
      cssFiles,
      backendLayers,
      styleProfile: {
        primaryLanguages,
        indentation,
        quotes,
        semicolons,
        moduleSystem,
        stylingApproach,
        testFramework
      },
      summary: lines.join('\n')
    };
  }

  private listFiles(maxCount: number, maxDepth = 6): string[] {
    const out: string[] = [];
    const walk = (dir: string, depth: number) => {
      if (depth > maxDepth || out.length >= maxCount || !fs.existsSync(dir)) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (out.length >= maxCount) return;
        if (entry.isDirectory()) {
          if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.')) {
            walk(path.join(dir, entry.name), depth + 1);
          }
        } else if (entry.isFile()) {
          out.push(path.relative(this.workspaceDir, path.join(dir, entry.name)));
        }
      }
    };
    walk(this.workspaceDir, 0);
    return out;
  }
}
