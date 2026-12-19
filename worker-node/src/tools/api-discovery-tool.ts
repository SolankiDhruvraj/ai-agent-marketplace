import * as fs from 'fs';
import * as path from 'path';

export interface DiscoveredEndpoint {
  method: string;
  path: string;
  handler: string;
  file: string;
  framework: 'spring-boot' | 'express';
  hasPathVar: boolean;
  hasBody: boolean;
  scenarios: string[];
}

export interface ApiDiscoveryReport {
  endpoints: DiscoveredEndpoint[];
  existingTestFiles: string[];
  detectedTestFrameworks: string[];
  summary: string;
}

const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'target', '.next', 'coverage', 'out'
]);

/**
 * Automatically discovers API endpoints across Spring Boot (@RestController) and
 * Express/Node routers, along with existing test files and a comprehensive
 * unit + integration test scenario matrix for each endpoint.
 */
export class ApiDiscoveryTool {
  constructor(private workspaceDir: string) {}

  discover(): ApiDiscoveryReport {
    const files = this.listFiles(500);
    const endpoints: DiscoveredEndpoint[] = [];
    const existingTestFiles: string[] = [];
    const frameworks = new Set<string>();

    for (const rel of files) {
      const full = path.join(this.workspaceDir, rel);
      const lower = rel.toLowerCase();

      if (this.isTestFile(lower)) {
        existingTestFiles.push(rel);
      }

      if (lower.endsWith('.java') && !lower.includes('/test/')) {
        try {
          const src = fs.readFileSync(full, 'utf8');
          if (src.includes('@RestController') || src.includes('@Controller')) {
            frameworks.add('JUnit 5 / MockMvc');
            endpoints.push(...this.parseSpringController(src, rel));
          }
        } catch {}
      }

      if (/\.(ts|js|mjs|cjs)$/.test(lower) && !this.isTestFile(lower)) {
        try {
          const src = fs.readFileSync(full, 'utf8');
          if (/\b(app|router)\.(get|post|put|patch|delete)\s*\(/.test(src)) {
            frameworks.add('Supertest / Vitest or Jest');
            endpoints.push(...this.parseExpressRoutes(src, rel));
          }
        } catch {}
      }
    }

    const detectedTestFrameworks = Array.from(frameworks);
    const lines = [
      '=== API ENDPOINT INVENTORY & SCENARIO MATRIX ===',
      `Total endpoints discovered: ${endpoints.length}`,
      `Existing test files: ${existingTestFiles.length}`,
      `Recommended test frameworks: ${detectedTestFrameworks.join(', ') || 'JUnit 5 / Jest / Vitest'}`,
      ''
    ];

    for (const ep of endpoints.slice(0, 40)) {
      lines.push(`• ${ep.method} ${ep.path}  [${ep.framework}] (${ep.file} -> ${ep.handler})`);
      lines.push(`    Scenarios: ${ep.scenarios.join(' | ')}`);
    }
    if (endpoints.length > 40) {
      lines.push(`... and ${endpoints.length - 40} more endpoint(s).`);
    }
    lines.push('================================================');

    return {
      endpoints,
      existingTestFiles,
      detectedTestFrameworks,
      summary: lines.join('\n')
    };
  }

  private parseSpringController(src: string, relFile: string): DiscoveredEndpoint[] {
    const out: DiscoveredEndpoint[] = [];
    const baseMatch = src.match(/@RequestMapping\s*\(\s*(?:value\s*=\s*|path\s*=\s*)?"([^"]*)"/);
    const basePath = baseMatch ? baseMatch[1].replace(/\/+$/, '') : '';

    const mappingRe = /@(GetMapping|PostMapping|PutMapping|PatchMapping|DeleteMapping)(?:\s*\(\s*(?:value\s*=\s*|path\s*=\s*)?(?:"([^"]*)")?[^)]*\))?[\s\S]{0,180}?(?:public|private|protected)?\s+[\w<>,\s\[\]?]+\s+(\w+)\s*\(([^)]*)\)/g;
    let m: RegExpExecArray | null;
    while ((m = mappingRe.exec(src)) !== null) {
      const ann = m[1];
      const method = ann.replace('Mapping', '').toUpperCase();
      const subPath = m[2] || '';
      const handler = m[3];
      const params = m[4] || '';
      const fullPath = `${basePath}${subPath.startsWith('/') || !subPath ? subPath : '/' + subPath}` || '/';
      const hasPathVar = params.includes('@PathVariable') || fullPath.includes('{');
      const hasBody = params.includes('@RequestBody');

      out.push({
        method,
        path: fullPath,
        handler,
        file: relFile,
        framework: 'spring-boot',
        hasPathVar,
        hasBody,
        scenarios: buildScenarios(method, hasPathVar, hasBody)
      });
    }
    return out;
  }

  private parseExpressRoutes(src: string, relFile: string): DiscoveredEndpoint[] {
    const out: DiscoveredEndpoint[] = [];
    const routeRe = /\b(?:app|router)\.(get|post|put|patch|delete)\s*\(\s*['"`]([^'"`]+)['"`]/g;
    let m: RegExpExecArray | null;
    while ((m = routeRe.exec(src)) !== null) {
      const method = m[1].toUpperCase();
      const routePath = m[2];
      const hasPathVar = routePath.includes(':');
      const hasBody = method === 'POST' || method === 'PUT' || method === 'PATCH';

      out.push({
        method,
        path: routePath,
        handler: `${method.toLowerCase()} ${routePath}`,
        file: relFile,
        framework: 'express',
        hasPathVar,
        hasBody,
        scenarios: buildScenarios(method, hasPathVar, hasBody)
      });
    }
    return out;
  }

  private isTestFile(lowerPath: string): boolean {
    return (
      lowerPath.includes('/test/') ||
      lowerPath.includes('/__tests__/') ||
      /\.(test|spec)\.[jt]sx?$/.test(lowerPath) ||
      /test\.java$/.test(lowerPath)
    );
  }

  private listFiles(maxCount: number, maxDepth = 7): string[] {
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

function buildScenarios(method: string, hasPathVar: boolean, hasBody: boolean): string[] {
  const s: string[] = ['happy_path_2xx'];
  if (hasBody) {
    s.push('invalid_or_missing_body_400');
    s.push('malformed_json_400');
  }
  if (hasPathVar) {
    s.push('nonexistent_id_404');
    s.push('boundary_or_invalid_id_400');
  }
  if (method === 'POST') {
    s.push('duplicate_resource_409');
  }
  if (method === 'GET' && !hasPathVar) {
    s.push('empty_result_200');
    s.push('pagination_bounds');
  }
  s.push('unauthorized_401_or_403');
  s.push('integration_service_roundtrip');
  return s;
}
