import * as parser from '@babel/parser';
import traverseModule from '@babel/traverse';
import * as t from '@babel/types';

// Handle ESM/CJS interop for @babel/traverse
const traverse = (traverseModule && traverseModule.default && typeof traverseModule.default === 'function')
  ? traverseModule.default
  : ((traverseModule && typeof traverseModule === 'function') ? traverseModule : traverseModule?.default?.default);

const SEVERITY = {
  LOW: 'LOW',
  MEDIUM: 'MEDIUM',
  HIGH: 'HIGH'
};

const SEVERITY_WEIGHT = {
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1
};

const MAX_ANALYZABLE_PATCH_CHARS = parseInt(process.env.MAX_PATCH_CHARS || '200000', 10);
const MAX_DUPLICATION_LINES_PER_FILE = 1500;
const MAX_ISSUES_PER_FILE = parseInt(process.env.MAX_ISSUES_PER_FILE || '25', 10);

const SKIP_DIR_PATTERNS = [
  /(^|\/)node_modules\//,
  /(^|\/)dist\//,
  /(^|\/)build\//,
  /(^|\/)out\//,
  /(^|\/)\.next\//,
  /(^|\/)coverage\//,
  /(^|\/)vendor\//,
  /(^|\/)target\//,
  /(^|\/)__snapshots__\//
];

const SKIP_EXT_PATTERN = /\.(min\.js|min\.css|map|svg|png|jpg|jpeg|gif|webp|ico|woff2?|ttf|eot|pdf|zip|tar|gz|mp4|mp3|lock|snap|sum)$/i;
const JS_TS_EXT_PATTERN = /\.(js|jsx|ts|tsx|mjs|cjs)$/i;
const TEST_FILE_PATTERN = /(\.(test|spec)\.[jt]sx?$)|((^|\/)__tests__\/)|((^|\/)tests?\/)/i;
const DEPENDENCY_FILES = ['package.json', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'pom.xml', 'requirements.txt'];

const SECRET_PLACEHOLDER_PATTERN = /(your[_-]|example|placeholder|changeme|dummy|sample|xxx+|replace[_-]|<[^>]+>|\$\{)/i;
const SECRET_VALUE_PATTERN = /^(sk-[a-zA-Z0-9_-]{16,}|ghp_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,}|AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[a-zA-Z0-9-]{16,})/;

const SAFE_ROOT_OBJECTS = new Set([
  'console', 'Math', 'Object', 'Array', 'JSON', 'Promise', 'Error',
  'Symbol', 'Number', 'String', 'Boolean', 'Date', 'RegExp', 'Map',
  'Set', 'WeakMap', 'WeakSet', 'Proxy', 'Reflect', 'Intl', 'globalThis',
  'process', 'module', 'exports', 'require', 'Buffer', '__dirname', '__filename',
  'fs', 'path', 'http', 'https', 'url', 'os', 'crypto', 'stream', 'events',
  'child_process', 'util', 'querystring', 'readline',
  'app', 'router', 'express', 'req', 'res', 'next', 'server',
  'prisma', 'db', 'sequelize', 'mongoose', 'knex', 'redis',
  'octokit', 'axios', 'fetch', 'graphql', 'apollo',
  'describe', 'it', 'test', 'expect', 'jest', 'vi', 'beforeEach', 'afterEach',
  'window', 'document', 'navigator', 'localStorage', 'sessionStorage', 'React'
]);

const VALIDATION_LIBRARIES = ['zod', 'joi', 'yup', 'celebrate', 'express-validator', 'ajv', 'valibot'];
const SYNC_FS_METHODS = new Set(['readFileSync', 'writeFileSync', 'appendFileSync', 'existsSync', 'readdirSync', 'statSync', 'execSync', 'spawnSync']);
const SQL_METHODS = new Set(['query', 'execute', 'raw', 'prepare', 'exec']);
const HTTP_CLIENT_NAMES = new Set(['fetch', 'axios', 'got', 'superagent', 'request']);
const WEAK_HASH_ALGOS = new Set(['md5', 'sha1', 'ripemd160']);

function normalizeFileStatus(status) {
  return status === 'removed' ? 'deleted' : status;
}

function shouldAnalyzeFile(file) {
  return normalizeFileStatus(file.status) !== 'deleted';
}

function isDependencyFile(filename = '') {
  return DEPENDENCY_FILES.some((dep) => filename === dep || filename.endsWith(`/${dep}`));
}

function isTestFile(filename = '') {
  return TEST_FILE_PATTERN.test(filename);
}

function isJsTsFile(filename = '') {
  return JS_TS_EXT_PATTERN.test(filename);
}

function getSkipReason(file) {
  if (!file?.filename) return 'missing_filename';
  if (!shouldAnalyzeFile(file)) return 'deleted';
  const name = file.filename;

  if (isDependencyFile(name)) return null; // Still inspect for dependency changes
  if (SKIP_DIR_PATTERNS.some((re) => re.test(name))) return 'generated_or_vendor_dir';
  if (SKIP_EXT_PATTERN.test(name)) return 'binary_or_generated_asset';
  if ((file.patch && file.patch.length > MAX_ANALYZABLE_PATCH_CHARS)) return 'oversized_patch';
  if (!file.patch && !file.content) return 'no_diff_or_content';
  return null;
}

/**
 * Check if a regex source has nested quantifiers prone to ReDoS (catastrophic backtracking).
 */
function isPotentiallyReDoS(pattern) {
  if (!pattern || pattern.length < 4) return false;
  return /(\([^()]*[+*][^()]*\))[+*?{]|\([^()]*\|[^()]*\)[+*]{2,}|(\.\*){3,}/.test(pattern);
}

/**
 * Parse unified diff patch once and cache hunks + line entries.
 */
function parseDiffHunks(patch) {
  if (!patch) return { removed: [], added: [], hunks: [], entries: [] };

  const lines = patch.split('\n');
  const hunks = [];
  let currentHunk = null;
  const allRemoved = [];
  const allAdded = [];
  const entries = [];
  let oldLine = 0;
  let newLine = 0;

  for (const line of lines) {
    const hunkMatch = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (hunkMatch) {
      if (currentHunk) hunks.push(currentHunk);
      oldLine = parseInt(hunkMatch[1], 10);
      newLine = parseInt(hunkMatch[3], 10);
      currentHunk = {
        oldStart: oldLine,
        oldLines: parseInt(hunkMatch[2] ?? '1', 10),
        newStart: newLine,
        newLines: parseInt(hunkMatch[4] ?? '1', 10),
        removed: [],
        added: []
      };
      continue;
    }

    if (!currentHunk) continue;

    if (line.startsWith('-') && !line.startsWith('---')) {
      const content = line.slice(1);
      currentHunk.removed.push(content);
      allRemoved.push(content);
      entries.push({ lineNumber: oldLine, side: 'LEFT', text: content });
      oldLine += 1;
    } else if (line.startsWith('+') && !line.startsWith('+++')) {
      const content = line.slice(1);
      currentHunk.added.push(content);
      allAdded.push(content);
      entries.push({ lineNumber: newLine, side: 'RIGHT', text: content });
      newLine += 1;
    } else if (!line.startsWith('\\')) {
      entries.push({ lineNumber: newLine, side: 'RIGHT', text: line.startsWith(' ') ? line.slice(1) : line });
      oldLine += 1;
      newLine += 1;
    }
  }

  if (currentHunk) hunks.push(currentHunk);
  return { removed: allRemoved, added: allAdded, hunks, entries };
}

function getRelevantLinesFromParsed(file, parsedDiff) {
  if (!shouldAnalyzeFile(file)) return [];
  if (parsedDiff?.added?.length > 0) return parsedDiff.added;
  if (file.content) return file.content.split('\n');
  return [];
}

/**
 * Robust Babel AST Parser with tolerant fallback for TSX/JSX/ESNext.
 */
function parseAst(content, filename = '') {
  if (!content || !content.trim()) return null;
  const isTypeScript = filename.endsWith('.ts') || filename.endsWith('.tsx');
  const isJsx = filename.endsWith('.jsx') || filename.endsWith('.tsx');

  try {
    return parser.parse(content, {
      sourceType: 'unambiguous',
      errorRecovery: true,
      plugins: [
        isTypeScript ? 'typescript' : 'flow',
        ...(isJsx ? ['jsx'] : []),
        'asyncGenerators',
        'classProperties',
        'classPrivateProperties',
        'classPrivateMethods',
        'dynamicImport',
        'exportDefaultFrom',
        'exportNamespaceFrom',
        'nullishCoalescingOperator',
        'optionalChaining',
        'objectRestSpread',
        'topLevelAwait',
        'decorators-legacy'
      ]
    });
  } catch {
    try {
      return parser.parse(`async function __wrap() {\n${content}\n}`, {
        sourceType: 'module',
        errorRecovery: true,
        plugins: ['typescript', 'jsx', 'optionalChaining', 'nullishCoalescingOperator']
      });
    } catch {
      return null;
    }
  }
}

/**
 * Extract clean snippet around a specific line number or AST node.
 */
function extractAstSnippet(lines, nodeOrLine, contextLines = 4) {
  if (!lines || !lines.length) return null;

  let targetLine = 1;
  if (typeof nodeOrLine === 'number') {
    targetLine = nodeOrLine;
  } else if (nodeOrLine && nodeOrLine.loc) {
    targetLine = nodeOrLine.loc.start.line;
  }

  const startIdx = Math.max(0, targetLine - 2);
  const endIdx = Math.min(lines.length, startIdx + contextLines);
  return lines.slice(startIdx, endIdx).join('\n').trim() || null;
}

function generateFixCode(type, snippet) {
  const s = (snippet || '').trim();

  switch (type) {
    case 'POTENTIAL_NULL_UNDEFINED_ACCESS':
      if (!s) return `// Before (unsafe)\nconst value = obj.property;\n\n// After (safe)\nconst value = obj?.property;`;
      return `// Before\n${s}\n\n// After (optional chaining)\n${s.replace(/([a-zA-Z_$][\w$]*)\.([a-zA-Z_$][\w$]*)/g, '$1?.$2')}`;

    case 'OFF_BY_ONE_LOOP_BOUND':
      if (!s) return `// Before (off-by-one)\nfor (let i = 0; i <= arr.length; i++) {}\n\n// After\nfor (let i = 0; i < arr.length; i++) {}`;
      return `// Before\n${s}\n\n// After\n${s.replace(/<=/g, '<')}`;

    case 'UNHANDLED_PROMISE':
      if (!s) return `// Before\nfetch(url).then(res => process(res));\n\n// After\nfetch(url)\n  .then(res => process(res))\n  .catch(err => console.error('Error:', err));`;
      return `// Before\n${s}\n\n// After\n${s}\n  .catch(err => console.error('Error:', err));`;

    case 'LOOSE_EQUALITY':
      if (!s) return `// Before\nif (a == b) {}\n\n// After (strict equality)\nif (a === b) {}`;
      return `// Before\n${s}\n\n// After (strict equality)\n${s.replace(/([^!=])==([^=])/g, '$1===$2').replace(/!=([^=])/g, '!==$1')}`;

    case 'MUTABLE_VAR_DECLARATION':
      if (!s) return `// Before\nvar count = 0;\n\n// After\nlet count = 0; // or const if never reassigned`;
      return `// Before\n${s}\n\n// After\n${s.replace(/\bvar\s+/g, 'const ')}`;

    case 'CONSOLE_LOG_LEFT':
      return `// Remove debug console.log or replace with structured logger:\nlogger.debug({ context }, 'Event message');`;

    case 'UNSAFE_EVAL':
    case 'DYNAMIC_NEW_FUNCTION':
      return `// Before (dangerous dynamic execution)\neval(userInput);\n\n// After (safe alternatives)\nconst data = JSON.parse(userInput); // for JSON\n// OR use an explicit allowlisted lookup map`;

    case 'COMMAND_INJECTION_RISK':
      return `// Before (vulnerable shell string)\nimport { exec } from 'child_process';\nexec(\`ls \${userInput}\`);\n\n// After (argument array — no shell)\nimport { execFile } from 'child_process';\nexecFile('ls', [sanitizedPath], (err, stdout) => {\n  if (err) throw err;\n  console.log(stdout);\n});`;

    case 'SQL_INJECTION_RISK':
      return `// Before (vulnerable)\ndb.query(\`SELECT * FROM users WHERE id = \${userId}\`);\n\n// After (parameterized)\ndb.query('SELECT * FROM users WHERE id = $1', [userId]);`;

    case 'HARDCODED_SECRET':
      return `// Before (never commit secrets)\nconst apiKey = 'sk-abc123secret';\n\n// After\nconst apiKey = process.env.API_KEY;\nif (!apiKey) throw new Error('API_KEY env var is not set');`;

    case 'XSS_RISK':
      return `// Before (XSS risk)\nelement.innerHTML = userContent;\n\n// After — use textContent for plain text\nelement.textContent = userContent;\n\n// OR sanitize if HTML is required\nimport DOMPurify from 'dompurify';\nelement.innerHTML = DOMPurify.sanitize(userContent);`;

    case 'PATH_TRAVERSAL_RISK':
      return `// Before (path traversal risk)\nconst filePath = path.join(BASE_DIR, req.params.file);\n\n// After (resolve & enforce boundary)\nconst resolved = path.resolve(BASE_DIR, path.basename(req.params.file));\nif (!resolved.startsWith(path.resolve(BASE_DIR) + path.sep)) {\n  return res.status(400).json({ error: 'Invalid path' });\n}`;

    case 'SSRF_RISK':
      return `// Before (SSRF risk)\nconst resp = await fetch(req.query.url);\n\n// After (allowlist trusted hosts)\nconst parsed = new URL(req.query.url);\nif (!ALLOWED_HOSTS.has(parsed.hostname)) {\n  return res.status(400).json({ error: 'Host not allowed' });\n}\nconst resp = await fetch(parsed.toString());`;

    case 'PROTOTYPE_POLLUTION_RISK':
      return `// Before (prototype pollution risk)\ntarget[key] = value;\n\n// After (guard dangerous keys or use Map)\nif (key === '__proto__' || key === 'constructor' || key === 'prototype') {\n  throw new Error('Disallowed key');\n}\n// Or better: use new Map() for dynamic key-value storage.`;

    case 'WEAK_CRYPTO':
      return `// Before (weak algorithm)\ncrypto.createHash('md5').update(data).digest('hex');\n\n// After (modern cryptographic hash / CSPRNG)\ncrypto.createHash('sha256').update(data).digest('hex');\n// For tokens: crypto.randomBytes(32).toString('hex');`;

    case 'INSECURE_TLS_CONFIG':
      return `// Before (disables TLS verification — MITM risk)\n{ rejectUnauthorized: false }\n\n// After (enforce valid certificates)\n{ rejectUnauthorized: true }`;

    case 'INSECURE_JWT_USAGE':
      return `// Before (does NOT verify signature)\nconst payload = jwt.decode(token);\n\n// After (verify signature & algorithms)\nconst payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });`;

    case 'UNSAFE_REGEX_REDOS':
      return `// Avoid nested quantifiers like (a+)+ that cause exponential backtracking.\n// Simplify the pattern or use a linear-time engine (e.g. re2) / input length cap.`;

    case 'AWAIT_IN_LOOP':
      return `// Before (sequential — O(n) latency)\nfor (const item of items) {\n  const res = await fetchItem(item.id);\n  results.push(res);\n}\n\n// After (concurrent with Promise.all)\nconst results = await Promise.all(items.map(item => fetchItem(item.id)));`;

    case 'DEEP_NESTED_LOOPS':
      return `// Before (O(n³))\nfor (const a of listA)\n  for (const b of listB)\n    for (const c of listC)\n      process(a, b, c);\n\n// After — index with a Set/Map to flatten\nconst bSet = new Set(listB.map(b => b.id));\nfor (const a of listA)\n  for (const c of listC)\n    if (bSet.has(c.bId)) process(a, c);`;

    case 'BLOCKING_CALL_IN_LOOP':
      return `// Before (blocking per item)\nfor (const item of items) {\n  const data = fs.readFileSync(item.path);\n  process(data);\n}\n\n// After (batch async)\nconst buffers = await Promise.all(\n  items.map(item => fs.promises.readFile(item.path))\n);\nbuffers.forEach(data => process(data));`;

    case 'LARGE_FUNCTION':
      return `// Before: one large function (60+ lines)\n// After: extract cohesive helpers\nfunction validate(data) { /* … */ }\nfunction transform(data) { /* … */ }\nfunction persist(result) { /* … */ }`;

    case 'DEEP_NESTING':
      return `// Before (deeply nested)\nif (a) {\n  if (b) {\n    if (c) { doWork(); }\n  }\n}\n\n// After (early returns)\nif (!a) return;\nif (!b) return;\nif (!c) return;\ndoWork();`;

    case 'MANY_FUNCTION_PARAMETERS':
      return `// Before\nfunction createUser(name, email, age, role, status, orgId) { /* … */ }\n\n// After (options object)\nfunction createUser({ name, email, age, role, status, orgId }) { /* … */ }`;

    case 'HIGH_CYCLOMATIC_COMPLEXITY':
      return `// Before (many branches)\n// After (strategy/lookup map)\nconst handlers = { A: handleA, B: handleB };\nconst fn = handlers[type] || defaultHandler;\nreturn fn();`;

    case 'DEPENDENCY_CHANGES':
      return `# Run before merging:\nnpm audit --audit-level=high\n# Or Snyk:\nnpx snyk test`;

    case 'MISSING_INPUT_VALIDATION':
      return `import { z } from 'zod';\nconst schema = z.object({ id: z.string(), email: z.string().email() });\nconst parsed = schema.safeParse(req.body);\nif (!parsed.success) return res.status(400).json(parsed.error);`;

    case 'MISSING_TRY_CATCH':
      if (!s) {
        return `// Before\nasync function load(url) {\n  const res = await fetch(url);\n  return res.json();\n}\n\n// After\nasync function load(url) {\n  try {\n    const res = await fetch(url);\n    return await res.json();\n  } catch (err) {\n    console.error('load() failed:', err);\n    throw err;\n  }\n}`;
      }
      return `try {\n  ${s}\n} catch (err) {\n  console.error('Operation failed:', err);\n  throw err;\n}`;

    case 'SILENT_CATCH':
      return `// Before\ntry { riskyOp(); } catch () {}\n\n// After\ntry {\n  riskyOp();\n} catch (err) {\n  console.error('riskyOp failed:', err);\n}`;

    case 'CODE_DUPLICATION':
      return `// Before (duplicated logic)\nfunction calcTaxA(p) { return p * 0.18; }\nfunction calcTaxB(a) { return a * 0.18; }\n\n// After (reusable function)\nconst calcTax = (val, rate = 0.18) => val * rate;`;

    default:
      return s ? `// Detected code:\n${s}\n\n// TODO: apply fix for ${type}` : null;
  }
}

function createIssueFactory() {
  let counter = 1;
  return function makeIssue(partial) {
    const base = {
      id: `ISSUE_${counter++}`,
      severity: SEVERITY.LOW,
      codeSnippet: null,
      ...partial
    };

    if (!Object.prototype.hasOwnProperty.call(partial, 'fixCode')) {
      base.fixCode = generateFixCode(base.type, base.codeSnippet);
    }

    return base;
  };
}

function isLoopPath(path) {
  return Boolean(
    path.isFor?.() ||
    path.isWhile?.() ||
    path.isDoWhile?.() ||
    path.isForStatement?.() ||
    path.isForOfStatement?.() ||
    path.isForInStatement?.() ||
    path.isWhileStatement?.() ||
    path.isDoWhileStatement?.()
  );
}

function isInsideLoop(path) {
  return Boolean(path.findParent((p) => {
    // Stop at function boundaries so callbacks in outer loops aren't misattributed
    if (p.isFunction?.()) return false;
    return isLoopPath(p);
  }));
}

function nodeReferencesReqInput(node) {
  if (!node) return false;
  if (t.isMemberExpression(node) && t.isIdentifier(node.object, { name: 'req' })) {
    return t.isIdentifier(node.property) && ['body', 'query', 'params', 'headers'].includes(node.property.name);
  }
  if (t.isMemberExpression(node)) return nodeReferencesReqInput(node.object);
  if (t.isTemplateLiteral(node)) return node.expressions.some(nodeReferencesReqInput);
  if (t.isBinaryExpression(node)) return nodeReferencesReqInput(node.left) || nodeReferencesReqInput(node.right);
  if (t.isCallExpression(node)) return node.arguments.some(nodeReferencesReqInput);
  return false;
}

function isStringConcatWithDynamic(node) {
  if (!t.isBinaryExpression(node, { operator: '+' })) return false;
  const hasSqlKeyword = (n) =>
    t.isStringLiteral(n) && /\b(SELECT|INSERT|UPDATE|DELETE|FROM|WHERE)\b/i.test(n.value);
  const left = node.left;
  const right = node.right;
  if (hasSqlKeyword(left) && !t.isStringLiteral(right)) return true;
  if (hasSqlKeyword(right) && !t.isStringLiteral(left)) return true;
  return isStringConcatWithDynamic(left);
}

/**
 * Single-pass AST analyzer combining:
 * - Bug & Logic checks
 * - Security checks (with CWE metadata)
 * - Performance & Optimization checks
 * - Code Smells & Cyclomatic Complexity
 * - Input Validation & Error Handling
 */
function analyzeFileAst(file, lines, makeIssue) {
  const issues = [];
  const content = lines.join('\n').trim();
  if (!content || !isJsTsFile(file.filename)) {
    return { issues, parsed: false };
  }

  const ast = parseAst(content, file.filename);
  if (!ast) {
    return { issues, parsed: false };
  }

  const isTest = isTestFile(file.filename);
  let nullDerefCount = 0;
  let unhandledPromiseReported = false;
  let offByOneReported = false;
  let looseEqReported = false;
  let varReported = false;
  let consoleLogReported = false;
  let usesReqPayload = false;
  let hasValidationLibrary = false;
  let reqTargetNode = null;
  let awaitInLoopReported = false;

  const push = (partial) => {
    if (issues.length < MAX_ISSUES_PER_FILE) {
      issues.push(makeIssue(partial));
    }
  };

  traverse(ast, {
    ImportDeclaration(path) {
      const src = (path.node.source?.value || '').toLowerCase();
      if (VALIDATION_LIBRARIES.some((lib) => src.includes(lib))) {
        hasValidationLibrary = true;
      }
    },

    VariableDeclaration(path) {
      if (!varReported && !isTest && path.node.kind === 'var') {
        varReported = true;
        push({
          category: 'CODE_SMELL',
          type: 'MUTABLE_VAR_DECLARATION',
          severity: SEVERITY.LOW,
          file: file.filename,
          message: '`var` declaration is function-scoped and prone to hoisting bugs.',
          suggestion: 'Use `const` by default or `let` when reassignment is required.',
          codeSnippet: extractAstSnippet(lines, path.node, 3)
        });
      }
    },

    VariableDeclarator(path) {
      if (t.isIdentifier(path.node.id) && t.isStringLiteral(path.node.init)) {
        const varName = path.node.id.name.toLowerCase();
        const value = path.node.init.value;
        const isSecretName = ['secret', 'password', 'passwd', 'token', 'apikey', 'api_key', 'private_key', 'privatekey', 'client_secret'].some((s) => varName.includes(s));
        const looksLikeKey = SECRET_VALUE_PATTERN.test(value);

        if ((isSecretName && value.length >= 10) || looksLikeKey) {
          if (!SECRET_PLACEHOLDER_PATTERN.test(value) && !value.startsWith('process.env')) {
            push({
              category: 'SECURITY',
              type: 'HARDCODED_SECRET',
              severity: SEVERITY.HIGH,
              cwe: 'CWE-798',
              file: file.filename,
              message: `Potential hardcoded secret or credential detected in '${path.node.id.name}'.`,
              suggestion: 'Move secrets to environment variables or a dedicated secret manager.',
              codeSnippet: extractAstSnippet(lines, path.node, 3)
            });
          }
        }
      }
    },

    ObjectProperty(path) {
      if (
        t.isIdentifier(path.node.key, { name: 'rejectUnauthorized' }) &&
        t.isBooleanLiteral(path.node.value, { value: false })
      ) {
        push({
          category: 'SECURITY',
          type: 'INSECURE_TLS_CONFIG',
          severity: SEVERITY.HIGH,
          cwe: 'CWE-295',
          file: file.filename,
          message: 'TLS certificate verification disabled (`rejectUnauthorized: false`). Exposes traffic to MITM attacks.',
          suggestion: 'Remove `rejectUnauthorized: false` or configure proper CA certificates.',
          codeSnippet: extractAstSnippet(lines, path.node, 3)
        });
      }
    },

    RegExpLiteral(path) {
      if (isPotentiallyReDoS(path.node.pattern)) {
        push({
          category: 'SECURITY',
          type: 'UNSAFE_REGEX_REDOS',
          severity: SEVERITY.MEDIUM,
          cwe: 'CWE-1333',
          file: file.filename,
          message: 'Regex contains nested quantifiers that may cause catastrophic backtracking (ReDoS).',
          suggestion: 'Simplify the regex pattern, cap input length, or use a linear-time engine like `re2`.',
          codeSnippet: extractAstSnippet(lines, path.node, 3)
        });
      }
    },

    NewExpression(path) {
      const callee = path.node.callee;
      if (t.isIdentifier(callee, { name: 'Function' })) {
        push({
          category: 'SECURITY',
          type: 'DYNAMIC_NEW_FUNCTION',
          severity: SEVERITY.HIGH,
          cwe: 'CWE-95',
          file: file.filename,
          message: '`new Function()` dynamically executes strings as code, enabling code injection.',
          suggestion: 'Replace with static functions or an explicit safe lookup table.',
          codeSnippet: extractAstSnippet(lines, path.node, 3)
        });
      }

      if (t.isIdentifier(callee, { name: 'RegExp' })) {
        const firstArg = path.node.arguments[0];
        if (t.isStringLiteral(firstArg) && isPotentiallyReDoS(firstArg.value)) {
          push({
            category: 'SECURITY',
            type: 'UNSAFE_REGEX_REDOS',
            severity: SEVERITY.MEDIUM,
            cwe: 'CWE-1333',
            file: file.filename,
            message: '`new RegExp()` pattern contains nested quantifiers prone to ReDoS.',
            suggestion: 'Simplify the pattern or validate input length before matching.',
            codeSnippet: extractAstSnippet(lines, path.node, 3)
          });
        }
      }
    },

    BinaryExpression(path) {
      if (
        !looseEqReported &&
        !isTest &&
        (path.node.operator === '==' || path.node.operator === '!=')
      ) {
        const isNullCheck = t.isNullLiteral(path.node.right) || t.isNullLiteral(path.node.left);
        if (!isNullCheck) {
          looseEqReported = true;
          push({
            category: 'BUG_LOGIC',
            type: 'LOOSE_EQUALITY',
            severity: SEVERITY.LOW,
            file: file.filename,
            message: `Loose equality operator \`${path.node.operator}\` performs implicit type coercion.`,
            suggestion: 'Use strict equality (`===` / `!==`) to avoid subtle coercion bugs.',
            codeSnippet: extractAstSnippet(lines, path.node, 3)
          });
        }
      }
    },

    MemberExpression(path) {
      // Input validation tracking
      if (
        t.isIdentifier(path.node.object, { name: 'req' }) &&
        t.isIdentifier(path.node.property) &&
        ['body', 'query', 'params'].includes(path.node.property.name)
      ) {
        usesReqPayload = true;
        if (!reqTargetNode) reqTargetNode = path.node;
      }

      // Chained property access without optional chaining (cap at 2 per file to avoid noise)
      if (nullDerefCount < 2 && !path.node.optional && t.isMemberExpression(path.node.object) && !path.node.object.optional) {
        let current = path.node.object;
        while (t.isMemberExpression(current)) {
          current = current.object;
        }
        if (t.isIdentifier(current) && !SAFE_ROOT_OBJECTS.has(current.name)) {
          nullDerefCount++;
          push({
            category: 'BUG_LOGIC',
            type: 'POTENTIAL_NULL_UNDEFINED_ACCESS',
            severity: SEVERITY.MEDIUM,
            file: file.filename,
            message: `Potential null/undefined dereference on chained property '${current.name}.${path.node.property.name || 'property'}'.`,
            suggestion: 'Use optional chaining (`obj?.prop`) or explicit guard checks.',
            codeSnippet: extractAstSnippet(lines, path.node, 4)
          });
        }
      }
    },

    ForStatement(path) {
      if (!offByOneReported) {
        const test = path.node.test;
        if (
          t.isBinaryExpression(test, { operator: '<=' }) &&
          t.isMemberExpression(test.right) &&
          t.isIdentifier(test.right.property, { name: 'length' })
        ) {
          offByOneReported = true;
          push({
            category: 'BUG_LOGIC',
            type: 'OFF_BY_ONE_LOOP_BOUND',
            severity: SEVERITY.MEDIUM,
            file: file.filename,
            message: 'Loop condition uses `<= length` and may access an out-of-bounds index.',
            suggestion: 'Use `< length` instead of `<= length` for zero-based arrays.',
            codeSnippet: extractAstSnippet(lines, path.node, 4)
          });
        }
      }
      checkNestedLoop(path, file, lines, push);
    },

    ForOfStatement(path) {
      checkNestedLoop(path, file, lines, push);
    },

    WhileStatement(path) {
      checkNestedLoop(path, file, lines, push);
    },

    AwaitExpression(path) {
      if (!awaitInLoopReported && isInsideLoop(path)) {
        awaitInLoopReported = true;
        push({
          category: 'OPTIMIZATION',
          type: 'AWAIT_IN_LOOP',
          severity: SEVERITY.MEDIUM,
          file: file.filename,
          message: '`await` executed sequentially inside a loop — latency scales linearly with collection size.',
          suggestion: 'Batch independent async calls using `Promise.all` (or bounded concurrency) outside the loop.',
          optimizationImpact: 'Can reduce total I/O latency from O(n) round-trips to O(1) batched round-trips.',
          codeSnippet: extractAstSnippet(lines, path.node, 4)
        });
      }
    },

    AssignmentExpression(path) {
      const left = path.node.left;
      if (t.isMemberExpression(left) && t.isIdentifier(left.property)) {
        if (left.property.name === 'innerHTML' || left.property.name === 'outerHTML') {
          push({
            category: 'SECURITY',
            type: 'XSS_RISK',
            severity: SEVERITY.HIGH,
            cwe: 'CWE-79',
            file: file.filename,
            message: `Direct assignment to \`${left.property.name}\` risks Cross-Site Scripting (XSS).`,
            suggestion: 'Use `textContent` or sanitize HTML via DOMPurify before assigning.',
            codeSnippet: extractAstSnippet(lines, path.node, 3)
          });
        }
      }

      // Prototype pollution: dynamic bracket assignment obj[key] = req.body... or without guard
      if (
        t.isMemberExpression(left) &&
        left.computed &&
        !t.isStringLiteral(left.property) &&
        !t.isNumericLiteral(left.property) &&
        nodeReferencesReqInput(path.node.right)
      ) {
        push({
          category: 'SECURITY',
          type: 'PROTOTYPE_POLLUTION_RISK',
          severity: SEVERITY.HIGH,
          cwe: 'CWE-1321',
          file: file.filename,
          message: 'Dynamic property assignment with untrusted request data may allow prototype pollution.',
          suggestion: 'Block `__proto__`, `constructor`, and `prototype` keys, or use a `Map`.',
          codeSnippet: extractAstSnippet(lines, path.node, 3)
        });
      }
    },

    CallExpression(path) {
      const callee = path.node.callee;
      const args = path.node.arguments;

      // 1. eval()
      if (t.isIdentifier(callee, { name: 'eval' })) {
        push({
          category: 'SECURITY',
          type: 'UNSAFE_EVAL',
          severity: SEVERITY.HIGH,
          cwe: 'CWE-95',
          file: file.filename,
          message: 'Direct invocation of `eval()` enables arbitrary remote code execution.',
          suggestion: 'Avoid `eval()`. Use `JSON.parse` or strict function lookup maps.',
          codeSnippet: extractAstSnippet(lines, path.node, 3)
        });
      }

      // 2. Command injection (smart check: avoid flagging execFile with static literal array)
      if (t.isIdentifier(callee) && ['exec', 'execSync', 'spawn', 'execFile'].includes(callee.name)) {
        const isSafeExecFile =
          callee.name === 'execFile' &&
          args.length >= 2 &&
          t.isStringLiteral(args[0]) &&
          t.isArrayExpression(args[1]);

        if (!isSafeExecFile) {
          push({
            category: 'SECURITY',
            type: 'COMMAND_INJECTION_RISK',
            severity: SEVERITY.HIGH,
            cwe: 'CWE-78',
            file: file.filename,
            message: `Use of \`${callee.name}\` with dynamic or shell input can lead to command injection.`,
            suggestion: 'Use `execFile` with a literal command and argument array (no shell interpolation).',
            codeSnippet: extractAstSnippet(lines, path.node, 4)
          });
        }
      }

      // 3. Member call checks
      if (t.isMemberExpression(callee) && t.isIdentifier(callee.property)) {
        const propName = callee.property.name;

        // SQL injection (template literals + string concatenation)
        if (SQL_METHODS.has(propName) && args.length > 0) {
          const firstArg = args[0];
          const isTemplateSql = t.isTemplateLiteral(firstArg) && firstArg.expressions.length > 0 &&
            firstArg.quasis.some((q) => /\b(SELECT|INSERT|UPDATE|DELETE|WHERE|FROM)\b/i.test(q.value.raw));
          const isConcatSql = isStringConcatWithDynamic(firstArg);

          if (isTemplateSql || isConcatSql) {
            push({
              category: 'SECURITY',
              type: 'SQL_INJECTION_RISK',
              severity: SEVERITY.HIGH,
              cwe: 'CWE-89',
              file: file.filename,
              message: 'SQL query constructed with interpolated/concatenated dynamic variables.',
              suggestion: 'Use parameterized queries (`$1`, `?` placeholders) or ORM query builders.',
              codeSnippet: extractAstSnippet(lines, path.node, 4)
            });
          }
        }

        // Weak crypto hash
        if (propName === 'createHash' && t.isStringLiteral(args[0]) && WEAK_HASH_ALGOS.has(args[0].value.toLowerCase())) {
          push({
            category: 'SECURITY',
            type: 'WEAK_CRYPTO',
            severity: SEVERITY.MEDIUM,
            cwe: 'CWE-327',
            file: file.filename,
            message: `Weak hash algorithm \`${args[0].value}\` is cryptographically broken.`,
            suggestion: 'Use `sha256` or stronger (or `bcrypt`/`argon2` for passwords).',
            codeSnippet: extractAstSnippet(lines, path.node, 3)
          });
        }

        // Insecure JWT decode without verification
        if (t.isIdentifier(callee.object, { name: 'jwt' }) && propName === 'decode') {
          push({
            category: 'SECURITY',
            type: 'INSECURE_JWT_USAGE',
            severity: SEVERITY.HIGH,
            cwe: 'CWE-347',
            file: file.filename,
            message: '`jwt.decode()` reads claims without verifying the cryptographic signature.',
            suggestion: 'Use `jwt.verify(token, secret, { algorithms: [...] })` for authentication decisions.',
            codeSnippet: extractAstSnippet(lines, path.node, 3)
          });
        }

        // document.write XSS
        if (t.isIdentifier(callee.object, { name: 'document' }) && (propName === 'write' || propName === 'writeln')) {
          push({
            category: 'SECURITY',
            type: 'XSS_RISK',
            severity: SEVERITY.HIGH,
            cwe: 'CWE-79',
            file: file.filename,
            message: `\`document.${propName}()\` can inject unescaped markup and cause XSS.`,
            suggestion: 'Use DOM APIs (`createElement` + `textContent`) instead.',
            codeSnippet: extractAstSnippet(lines, path.node, 3)
          });
        }

        // Path traversal via path.join/resolve or fs methods with req input
        if (
          (propName === 'join' || propName === 'resolve' || propName === 'readFile' || propName === 'readFileSync') &&
          args.some(nodeReferencesReqInput)
        ) {
          push({
            category: 'SECURITY',
            type: 'PATH_TRAVERSAL_RISK',
            severity: SEVERITY.HIGH,
            cwe: 'CWE-22',
            file: file.filename,
            message: `File path built directly from request input in \`${propName}()\` — path traversal risk.`,
            suggestion: 'Sanitize with `path.basename()` and verify the resolved path stays inside the allowed root directory.',
            codeSnippet: extractAstSnippet(lines, path.node, 3)
          });
        }

        // Synchronous I/O in loop
        if (SYNC_FS_METHODS.has(propName) && isInsideLoop(path)) {
          push({
            category: 'PERFORMANCE',
            type: 'BLOCKING_CALL_IN_LOOP',
            severity: SEVERITY.HIGH,
            file: file.filename,
            message: `Synchronous I/O operation (\`${propName}\`) called inside a loop, blocking the event loop.`,
            suggestion: 'Switch to async `fs.promises` and batch with `Promise.all`.',
            optimizationImpact: 'Prevents event loop stalls and drastically improves concurrent throughput.',
            codeSnippet: extractAstSnippet(lines, path.node, 4)
          });
        }

        // Promise .then() without .catch()
        if (!unhandledPromiseReported && propName === 'then') {
          const parent = path.parentPath?.node;
          const hasCatchChained =
            t.isMemberExpression(parent?.callee) &&
            t.isIdentifier(parent.callee.property, { name: 'catch' });

          if (!hasCatchChained) {
            unhandledPromiseReported = true;
            push({
              category: 'BUG_LOGIC',
              type: 'UNHANDLED_PROMISE',
              severity: SEVERITY.MEDIUM,
              file: file.filename,
              message: 'Promise chain uses `.then()` without an attached `.catch()`. Rejections may go unhandled.',
              suggestion: 'Add a `.catch()` handler or use `try/catch` with `async/await`.',
              codeSnippet: extractAstSnippet(lines, path.node, 4)
            });
          }
        }

        // console.log left in non-test code
        if (
          !consoleLogReported &&
          !isTest &&
          t.isIdentifier(callee.object, { name: 'console' }) &&
          propName === 'log'
        ) {
          consoleLogReported = true;
          push({
            category: 'CODE_SMELL',
            type: 'CONSOLE_LOG_LEFT',
            severity: SEVERITY.LOW,
            file: file.filename,
            message: 'Debug `console.log()` statement left in production code.',
            suggestion: 'Remove debug logging or replace with a structured logger.',
            codeSnippet: extractAstSnippet(lines, path.node, 3)
          });
        }
      }

      // SSRF check: fetch/axios with dynamic req.* URL
      const isHttpCall =
        (t.isIdentifier(callee) && HTTP_CLIENT_NAMES.has(callee.name)) ||
        (t.isMemberExpression(callee) && t.isIdentifier(callee.object) && HTTP_CLIENT_NAMES.has(callee.object.name));
      if (isHttpCall && args.length > 0 && nodeReferencesReqInput(args[0])) {
        push({
          category: 'SECURITY',
          type: 'SSRF_RISK',
          severity: SEVERITY.HIGH,
          cwe: 'CWE-918',
          file: file.filename,
          message: 'Outbound HTTP request URL derives from untrusted request input (SSRF risk).',
          suggestion: 'Validate protocol and hostname against an explicit allowlist before making the request.',
          codeSnippet: extractAstSnippet(lines, path.node, 3)
        });
      }
    },

    Function(path) {
      // 1. Parameter count
      if (path.node.params && path.node.params.length > 5) {
        push({
          category: 'CODE_SMELL',
          type: 'MANY_FUNCTION_PARAMETERS',
          severity: SEVERITY.LOW,
          file: file.filename,
          message: `Function defines ${path.node.params.length} parameters, reducing clarity and maintainability.`,
          suggestion: 'Refactor arguments into a single structured options object.',
          codeSnippet: extractAstSnippet(lines, path.node, 4)
        });
      }

      // 2. Large function body
      if (path.node.loc) {
        const lineCount = path.node.loc.end.line - path.node.loc.start.line;
        if (lineCount > 60) {
          push({
            category: 'CODE_SMELL',
            type: 'LARGE_FUNCTION',
            severity: SEVERITY.MEDIUM,
            file: file.filename,
            message: `Function is too large (${lineCount} lines). Violates Single Responsibility Principle.`,
            suggestion: 'Extract distinct sub-tasks into cohesive modular helper functions.',
            codeSnippet: extractAstSnippet(lines, path.node, 4)
          });
        }
      }

      // Single inner traversal for nesting, complexity, and async try/catch
      let maxNesting = 0;
      let complexity = 1;
      let hasAwait = false;
      let hasTryCatch = false;

      path.traverse({
        BlockStatement(blockPath) {
          let nest = 0;
          let p = blockPath;
          while (p && p !== path) {
            if (p.isBlockStatement()) nest++;
            p = p.parentPath;
          }
          if (nest > maxNesting) maxNesting = nest;
        },
        IfStatement() { complexity++; },
        ForStatement() { complexity++; },
        ForInStatement() { complexity++; },
        ForOfStatement() { complexity++; },
        WhileStatement() { complexity++; },
        DoWhileStatement() { complexity++; },
        SwitchCase(casePath) { if (casePath.node.test) complexity++; },
        CatchClause() { complexity++; },
        ConditionalExpression() { complexity++; },
        LogicalExpression() { complexity++; },
        AwaitExpression() { hasAwait = true; },
        TryStatement() { hasTryCatch = true; }
      });

      if (maxNesting >= 4) {
        push({
          category: 'CODE_SMELL',
          type: 'DEEP_NESTING',
          severity: SEVERITY.MEDIUM,
          file: file.filename,
          message: `Control flow has deep nesting depth (${maxNesting} levels).`,
          suggestion: 'Use guard clauses and early returns to flatten nested conditions.',
          codeSnippet: extractAstSnippet(lines, path.node, 4)
        });
      }

      if (complexity > 12) {
        const funcName = path.node.id ? path.node.id.name : 'anonymous function';
        push({
          category: 'COMPLEXITY',
          type: 'HIGH_CYCLOMATIC_COMPLEXITY',
          severity: SEVERITY.MEDIUM,
          file: file.filename,
          message: `High cyclomatic complexity (${complexity}) in '${funcName}'.`,
          suggestion: 'Decompose branching paths into smaller methods or lookup tables.',
          codeSnippet: extractAstSnippet(lines, path.node, 4)
        });
      }

      if (path.node.async && hasAwait && !hasTryCatch && !isTest) {
        push({
          category: 'ERROR_HANDLING',
          type: 'MISSING_TRY_CATCH',
          severity: SEVERITY.MEDIUM,
          file: file.filename,
          message: 'Async function contains `await` operations without a `try/catch` block.',
          suggestion: 'Wrap network or database awaits with `try/catch` to properly handle rejections.',
          codeSnippet: extractAstSnippet(lines, path.node, 4)
        });
      }
    },

    CatchClause(path) {
      const body = path.node.body?.body;
      if (!body || body.length === 0) {
        push({
          category: 'ERROR_HANDLING',
          type: 'SILENT_CATCH',
          severity: SEVERITY.LOW,
          file: file.filename,
          message: 'Empty `catch` clause silently swallows exceptions.',
          suggestion: 'Log the error with context or rethrow a typed domain exception.',
          codeSnippet: extractAstSnippet(lines, path.node, 3)
        });
      }
    }
  });

  if (usesReqPayload && !hasValidationLibrary) {
    push({
      category: 'INPUT_VALIDATION',
      type: 'MISSING_INPUT_VALIDATION',
      severity: SEVERITY.MEDIUM,
      file: file.filename,
      message: 'HTTP request parameters (`req.body`/`query`/`params`) accessed without schema validation.',
      suggestion: 'Validate incoming untrusted inputs using Zod, Joi, or express-validator schemas.',
      codeSnippet: extractAstSnippet(lines, reqTargetNode, 4)
    });
  }

  return { issues, parsed: true };
}

function checkNestedLoop(path, file, lines, push) {
  let depth = 0;
  let current = path;
  while (current) {
    if (isLoopPath(current)) depth++;
    current = current.parentPath;
  }
  if (depth >= 3) {
    push({
      category: 'PERFORMANCE',
      type: 'DEEP_NESTED_LOOPS',
      severity: SEVERITY.MEDIUM,
      file: file.filename,
      message: `High algorithmic complexity: nested loop at depth ${depth} detected (O(n^${depth})).`,
      suggestion: 'Flatten nested loops using HashMaps or Sets to achieve O(n) lookup time.',
      optimizationImpact: `Reduces worst-case time complexity from O(n^${depth}) toward O(n).`,
      codeSnippet: extractAstSnippet(lines, path.node, 4)
    });
  }
}

/**
 * Dependency change detector.
 */
function detectDependencyVulnerabilities(file, makeIssue) {
  if (!shouldAnalyzeFile(file) || !isDependencyFile(file.filename)) return [];
  return [
    makeIssue({
      category: 'DEPENDENCY',
      type: 'DEPENDENCY_CHANGES',
      severity: SEVERITY.MEDIUM,
      file: file.filename,
      message: 'Dependencies changed in this PR. Run vulnerability scanners (`npm audit` / Snyk) before merging.',
      suggestion: 'Verify clean audit output with zero HIGH or CRITICAL CVE advisories.'
    })
  ];
}

/**
 * Hash-based cross-file code duplication detector with large-PR budget caps.
 */
function detectCodeDuplication(files, makeIssue) {
  const issues = [];
  const minLines = 5;
  const chunkMap = new Map();
  const flaggedPairs = new Set();

  for (const file of files) {
    if (!shouldAnalyzeFile(file) || !isJsTsFile(file.filename)) continue;
    const rawLines = file._parsedDiff?.added?.length > 0
      ? file._parsedDiff.added
      : (file.content ? file.content.split('\n') : []);

    const lines = rawLines
      .slice(0, MAX_DUPLICATION_LINES_PER_FILE)
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith('//') && !l.startsWith('*'));

    for (let i = 0; i <= lines.length - minLines; i++) {
      const chunk = lines.slice(i, i + minLines).join('\n');
      if (chunk.length < 60) continue;

      if (chunkMap.has(chunk)) {
        const original = chunkMap.get(chunk);
        if (original.file !== file.filename) {
          const pairKey = `${file.filename}::${original.file}`;
          if (!flaggedPairs.has(pairKey)) {
            flaggedPairs.add(pairKey);
            issues.push(
              makeIssue({
                category: 'CODE_DUPLICATION',
                type: 'CODE_DUPLICATION',
                severity: SEVERITY.LOW,
                file: file.filename,
                message: `Duplicate code block found in '${file.filename}' matching logic from '${original.file}'.`,
                suggestion: 'Extract repeated logic into a shared utility module.',
                codeSnippet: chunk
              })
            );
          }
          break;
        }
      } else {
        chunkMap.set(chunk, { file: file.filename, line: i });
      }
    }
  }

  return issues;
}

export function resolveIssueDiffLocation(file, issue) {
  if (!file?.patch) return null;
  const { entries, hunks } = file._parsedDiff || parseDiffHunks(file.patch);
  if (!entries.length) return null;

  const snippetLines = (issue?.codeSnippet || '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) =>
      l.length > 0 &&
      !l.startsWith('// REMOVED') &&
      !l.startsWith('// ADDED') &&
      !l.startsWith('// Guard checks REMOVED') &&
      !l.startsWith('// Old:') &&
      !l.startsWith('// New:')
    );

  const isRemovedIssue =
    issue?.type === 'REMOVED_GUARD_CHECKS' ||
    issue?.type === 'RATE_LIMITING_REMOVED' ||
    issue?.type === 'AUTH_MIDDLEWARE_REMOVED' ||
    issue?.type === 'INPUT_SANITIZATION_REMOVED';

  const orderedEntries = isRemovedIssue
    ? [...entries.filter((e) => e.side === 'LEFT'), ...entries.filter((e) => e.side === 'RIGHT')]
    : [...entries.filter((e) => e.side === 'RIGHT'), ...entries.filter((e) => e.side === 'LEFT')];

  for (const snippetLine of snippetLines) {
    const exact = orderedEntries.find((e) => e.text.trim() === snippetLine);
    if (exact) return { line: exact.lineNumber, side: exact.side };
  }

  for (const snippetLine of snippetLines) {
    if (snippetLine.length < 6) continue;
    const partial = orderedEntries.find(
      (e) => e.text.trim().includes(snippetLine) || snippetLine.includes(e.text.trim())
    );
    if (partial && partial.text.trim().length > 0) {
      return { line: partial.lineNumber, side: partial.side };
    }
  }

  const firstAdded = entries.find((e) => e.side === 'RIGHT');
  if (firstAdded) return { line: firstAdded.lineNumber, side: 'RIGHT' };
  if (hunks[0]) return { line: hunks[0].newStart || 1, side: 'RIGHT' };
  return null;
}

function classifyCodeStyle(lines) {
  const joined = lines.join('\n');
  const styles = new Set();

  if (/try\s*{/.test(joined)) styles.add('try-catch');
  if (/\.catch\s*\(/.test(joined)) styles.add('promise-catch');
  if (/async\s+function|async\s+\(|async\s+\w+\s*=>/.test(joined)) styles.add('async');
  if (/function\s+\w+\s*\(/.test(joined) && !/=>/.test(joined)) styles.add('function-declaration');
  if (/const\s+\w+\s*=\s*(\(.*\)|[a-z_]\w*)\s*=>/.test(joined)) styles.add('arrow-function');
  if (/class\s+\w+/.test(joined)) styles.add('class');
  if (/console\.log/.test(joined)) styles.add('console-log');
  if (/[a-z]_[a-z]/.test(joined)) styles.add('snake_case');
  if (/[a-z][A-Z]/.test(joined)) styles.add('camelCase');
  if (/require\s*\(/.test(joined)) styles.add('cjs-require');
  if (/import\s+.*from\s+/.test(joined)) styles.add('esm-import');

  return styles;
}

function detectCodeAlignmentIssues(file, parsedDiff, makeIssue) {
  const issues = [];
  if (!parsedDiff || parsedDiff.removed.length === 0 || parsedDiff.added.length === 0) return issues;

  const { removed, added } = parsedDiff;
  const oldStyles = classifyCodeStyle(removed);
  const newStyles = classifyCodeStyle(added);

  if (oldStyles.has('try-catch') && newStyles.has('promise-catch') && !newStyles.has('try-catch')) {
    issues.push(makeIssue({
      category: 'CODE_ALIGNMENT',
      type: 'ERROR_HANDLING_STYLE_DRIFT',
      severity: SEVERITY.MEDIUM,
      file: file.filename,
      message: 'Error-handling style changed from `try/catch` to `.catch()` within this PR.',
      suggestion: 'Stick to one error-handling pattern (`async/await` + `try/catch` preferred) consistently.',
      codeSnippet: `// REMOVED (old style)\n${removed.slice(0, 5).join('\n')}\n\n// ADDED (new style)\n${added.slice(0, 5).join('\n')}`,
      fixCode: `// Align to try/catch pattern:\nasync function operation() {\n  try {\n    const result = await someCall();\n    return result;\n  } catch (err) {\n    console.error('operation failed:', err);\n    throw err;\n  }\n}`
    }));
  }

  if (oldStyles.has('snake_case') && newStyles.has('camelCase') && !oldStyles.has('camelCase')) {
    issues.push(makeIssue({
      category: 'CODE_ALIGNMENT',
      type: 'NAMING_CONVENTION_DRIFT',
      severity: SEVERITY.LOW,
      file: file.filename,
      message: 'Variable naming convention changed from `snake_case` to `camelCase` within this diff.',
      suggestion: 'Apply one naming convention uniformly across the file.',
      codeSnippet: `// REMOVED\n${removed.filter((l) => /[a-z]_[a-z]/.test(l)).slice(0, 3).join('\n')}\n\n// ADDED\n${added.filter((l) => /[a-z][A-Z]/.test(l)).slice(0, 3).join('\n')}`,
      fixCode: null
    }));
  }

  if (oldStyles.has('esm-import') && newStyles.has('cjs-require')) {
    issues.push(makeIssue({
      category: 'CODE_ALIGNMENT',
      type: 'MODULE_SYSTEM_DRIFT',
      severity: SEVERITY.MEDIUM,
      file: file.filename,
      message: 'PR mixes ES module imports with CommonJS `require()`.',
      suggestion: 'Use ES module `import/export` consistently throughout the codebase.',
      codeSnippet: `// ADDED (mixed)\n${added.filter((l) => /require\s*\(/.test(l)).slice(0, 3).join('\n')}`,
      fixCode: `// Before (CJS)\nconst fs = require('fs');\n\n// After (ESM)\nimport fs from 'fs';`
    }));
  }

  if (oldStyles.has('class') && !newStyles.has('class') && newStyles.has('arrow-function')) {
    issues.push(makeIssue({
      category: 'CODE_ALIGNMENT',
      type: 'COMPONENT_STYLE_DRIFT',
      severity: SEVERITY.LOW,
      file: file.filename,
      message: 'File previously used class-based patterns; this change introduces arrow/function style inconsistently.',
      suggestion: 'Migrate the entire file to functional style in one coherent commit.',
      codeSnippet: `// Old: class pattern was removed\n// New: arrow function introduced\n${added.filter((l) => /=>/.test(l)).slice(0, 3).join('\n')}`,
      fixCode: null
    }));
  }

  const guardRe = /if\s*\(.*==\s*null|if\s*\(!|if\s*\(.*===\s*undefined|if\s*\(.*\?\./;
  const removedGuards = removed.filter((l) => guardRe.test(l));
  const addedGuards = added.filter((l) => guardRe.test(l));

  if (removedGuards.length > 0 && addedGuards.length < removedGuards.length) {
    issues.push(makeIssue({
      category: 'CODE_ALIGNMENT',
      type: 'REMOVED_GUARD_CHECKS',
      severity: SEVERITY.HIGH,
      file: file.filename,
      message: `${removedGuards.length} null/guard check(s) were removed without equivalent replacements.`,
      suggestion: 'Restore removed null/undefined guards or verify via strict null checks.',
      codeSnippet: `// Guard checks REMOVED:\n${removedGuards.slice(0, 4).join('\n')}`,
      fixCode: `// Before (removed guard)\n${removedGuards[0] || ''}\n\n// Suggested: keep the guard or use optional chaining\nconst value = obj?.property ?? defaultValue;`
    }));
  }

  return issues;
}

function detectSecurityDiff(file, parsedDiff, makeIssue) {
  const issues = [];
  if (!parsedDiff || parsedDiff.added.length === 0) return issues;

  const { removed, added } = parsedDiff;
  const addedJoined = added.join('\n');
  const removedJoined = removed.join('\n');

  if (/cors\s*\(\s*\{[^}]*origin\s*:\s*['"]\*['"]/.test(addedJoined)) {
    issues.push(makeIssue({
      category: 'SECURITY_DIFF',
      type: 'CORS_WILDCARD_ADDED',
      severity: SEVERITY.HIGH,
      cwe: 'CWE-942',
      file: file.filename,
      message: 'CORS origin wildcard `*` added — allows any domain to make cross-origin requests.',
      suggestion: 'Restrict CORS to explicit trusted origins.',
      codeSnippet: added.filter((l) => /cors/.test(l)).slice(0, 3).join('\n'),
      fixCode: `// Before (dangerous)\napp.use(cors({ origin: '*' }));\n\n// After (safe)\nconst ALLOWED = ['https://app.example.com'];\napp.use(cors({ origin: (orig, cb) => cb(null, ALLOWED.includes(orig)) }));`
    }));
  }

  if (/dangerouslySetInnerHTML/.test(addedJoined)) {
    issues.push(makeIssue({
      category: 'SECURITY_DIFF',
      type: 'DANGEROUS_INNER_HTML_ADDED',
      severity: SEVERITY.HIGH,
      cwe: 'CWE-79',
      file: file.filename,
      message: '`dangerouslySetInnerHTML` introduced — bypasses React XSS protection.',
      suggestion: 'Sanitize HTML via DOMPurify before passing to `dangerouslySetInnerHTML`.',
      codeSnippet: added.filter((l) => /dangerouslySetInnerHTML/.test(l)).slice(0, 3).join('\n'),
      fixCode: `import DOMPurify from 'dompurify';\n\n<div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(htmlContent) }} />`
    }));
  }

  const credentialLines = added.filter((l) =>
    /(api[_-]?key|secret|password|token|private[_-]?key|auth[_-]?token)\s*[:=]\s*['"`][a-zA-Z0-9+/=_\-]{8,}/i.test(l) &&
    !/process\.env/.test(l) &&
    !/\/\//.test(l.trimStart()) &&
    !SECRET_PLACEHOLDER_PATTERN.test(l)
  );
  if (credentialLines.length > 0) {
    issues.push(makeIssue({
      category: 'SECURITY_DIFF',
      type: 'HARDCODED_CREDENTIAL_IN_DIFF',
      severity: SEVERITY.HIGH,
      cwe: 'CWE-798',
      file: file.filename,
      message: `Hardcoded credential or secret found in ${credentialLines.length} added line(s).`,
      suggestion: 'Remove immediately and store secrets in environment variables / a secret manager.',
      codeSnippet: credentialLines.slice(0, 2).join('\n'),
      fixCode: `const secret = process.env.MY_SECRET;\nif (!secret) throw new Error('MY_SECRET is not configured');`
    }));
  }

  const removedRateLimiting = removed.some((l) => /rateLimit|rate-limit|limiter|throttle/.test(l));
  const addedRateLimiting = added.some((l) => /rateLimit|rate-limit|limiter|throttle/.test(l));
  if (removedRateLimiting && !addedRateLimiting) {
    issues.push(makeIssue({
      category: 'SECURITY_DIFF',
      type: 'RATE_LIMITING_REMOVED',
      severity: SEVERITY.HIGH,
      cwe: 'CWE-770',
      file: file.filename,
      message: 'Rate limiting middleware was removed without a replacement.',
      suggestion: 'Restore rate limiting middleware or enforce it at the API gateway layer.',
      codeSnippet: removed.filter((l) => /rateLimit|rate-limit|limiter|throttle/.test(l)).slice(0, 3).join('\n'),
      fixCode: `import rateLimit from 'express-rate-limit';\nconst limiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 100 });\napp.use(limiter);`
    }));
  }

  const removedAuth = removed.some((l) => /authenticate|passport|verifyToken|requireAuth|isAuthenticated/.test(l));
  const addedAuth = added.some((l) => /authenticate|passport|verifyToken|requireAuth|isAuthenticated/.test(l));
  if (removedAuth && !addedAuth) {
    issues.push(makeIssue({
      category: 'SECURITY_DIFF',
      type: 'AUTH_MIDDLEWARE_REMOVED',
      severity: SEVERITY.HIGH,
      cwe: 'CWE-306',
      file: file.filename,
      message: 'Authentication middleware removed in this diff.',
      suggestion: 'Restore authentication middleware before the route handler.',
      codeSnippet: removed.filter((l) => /authenticate|verifyToken|requireAuth|isAuthenticated/.test(l)).slice(0, 3).join('\n'),
      fixCode: `router.get('/protected', verifyToken, (req, res) => {\n  res.json({ data: 'secret' });\n});`
    }));
  }

  if (/https/.test(removedJoined) && !/https/.test(addedJoined) && /http:\/\//.test(addedJoined)) {
    issues.push(makeIssue({
      category: 'SECURITY_DIFF',
      type: 'HTTPS_ENFORCEMENT_REMOVED',
      severity: SEVERITY.MEDIUM,
      cwe: 'CWE-319',
      file: file.filename,
      message: 'HTTPS references were removed and plain HTTP URLs added.',
      suggestion: 'Always use HTTPS for external requests.',
      codeSnippet: added.filter((l) => /http:\/\//.test(l)).slice(0, 3).join('\n'),
      fixCode: null
    }));
  }

  const removedValidation = removed.some((l) => /sanitize|validate|escape|zod|joi|yup/.test(l));
  const addedValidation = added.some((l) => /sanitize|validate|escape|zod|joi|yup/.test(l));
  if (removedValidation && !addedValidation) {
    issues.push(makeIssue({
      category: 'SECURITY_DIFF',
      type: 'INPUT_SANITIZATION_REMOVED',
      severity: SEVERITY.HIGH,
      cwe: 'CWE-20',
      file: file.filename,
      message: 'Input sanitization or validation logic was removed without replacement.',
      suggestion: 'Restore input validation using Zod, Joi, or express-validator.',
      codeSnippet: removed.filter((l) => /sanitize|validate|escape|zod|joi/.test(l)).slice(0, 3).join('\n'),
      fixCode: `import { z } from 'zod';\nconst schema = z.object({ id: z.string().uuid() });\nconst parsed = schema.safeParse(req.body);\nif (!parsed.success) return res.status(400).json(parsed.error);`
    }));
  }

  return issues;
}

function detectOptimizationOpportunities(file, parsedDiff, makeIssue) {
  const issues = [];
  if (!parsedDiff || parsedDiff.added.length === 0) return issues;

  const { added } = parsedDiff;
  const addedJoined = added.join('\n');

  if (
    /\.(map|forEach|for)\s*\(/.test(addedJoined) &&
    /(await\s+\w+\.(find|findOne|findById|query|select|get|fetch)|await\s+fetch\s*\()/.test(addedJoined)
  ) {
    issues.push(makeIssue({
      category: 'OPTIMIZATION',
      type: 'N_PLUS_ONE_QUERY',
      severity: SEVERITY.HIGH,
      file: file.filename,
      message: 'N+1 query pattern detected: database or HTTP call inside a loop.',
      suggestion: 'Collect all IDs first and fetch in a single batched query (`findManyByIds` / SQL `IN` clause).',
      optimizationImpact: 'Replaces N round-trips with 1 batched query, dramatically reducing latency and DB load.',
      codeSnippet: added.filter((l) => /map|forEach|find|fetch/.test(l)).slice(0, 5).join('\n'),
      fixCode: `// Before (N+1)\nconst results = await Promise.all(ids.map(id => db.findOne(id)));\n\n// After (single batch query)\nconst results = await db.findManyByIds(ids);`
    }));
  }

  if (
    /useEffect|useState/.test(addedJoined) &&
    /onClick=\{[^}]*=>/u.test(addedJoined) &&
    !/useCallback|useMemo/.test(addedJoined)
  ) {
    issues.push(makeIssue({
      category: 'OPTIMIZATION',
      type: 'MISSING_REACT_MEMOIZATION',
      severity: SEVERITY.LOW,
      file: file.filename,
      message: 'Inline arrow functions passed as props in a stateful React component.',
      suggestion: 'Wrap handlers with `useCallback` and expensive computations with `useMemo`.',
      optimizationImpact: 'Prevents unnecessary child component re-renders on state updates.',
      codeSnippet: added.filter((l) => /onClick=\{/.test(l)).slice(0, 3).join('\n'),
      fixCode: `import { useCallback } from 'react';\n\nconst handleClick = useCallback(() => {\n  doSomething(id);\n}, [id]);\n\n<button onClick={handleClick}>Click</button>`
    }));
  }

  if (
    /JSON\.(parse|stringify)/.test(addedJoined) &&
    /\.(map|forEach|reduce|filter)\s*\(/.test(addedJoined)
  ) {
    issues.push(makeIssue({
      category: 'OPTIMIZATION',
      type: 'HEAVY_SERIALIZATION_IN_LOOP',
      severity: SEVERITY.MEDIUM,
      file: file.filename,
      message: '`JSON.parse`/`JSON.stringify` called inside a loop on each iteration.',
      suggestion: 'Move serialization outside the loop or use streaming serializers for large payloads.',
      optimizationImpact: 'Reduces CPU usage and GC pressure on large arrays.',
      codeSnippet: added.filter((l) => /JSON\.(parse|stringify)/.test(l)).slice(0, 3).join('\n'),
      fixCode: `// Before\nconst results = items.map(i => JSON.parse(i.payload));\n\n// After (parse once if structure is shared)\nconst results = JSON.parse(bulkPayload);`
    }));
  }

  if (/\.\.\.(arr|list|items|results|data|acc)\b/.test(addedJoined) && /\.(map|forEach|reduce)\s*\(/.test(addedJoined)) {
    issues.push(makeIssue({
      category: 'OPTIMIZATION',
      type: 'SPREAD_IN_LOOP',
      severity: SEVERITY.LOW,
      file: file.filename,
      message: 'Array spread inside `reduce`/`map` allocates a new array each iteration (O(n²)).',
      suggestion: 'Use `Array.push()` into a pre-initialized array for O(n) accumulation.',
      optimizationImpact: 'Eliminates O(n²) memory copying and reduces garbage collection spikes.',
      codeSnippet: added.filter((l) => /\.\.\.(arr|list|items|results|data|acc)/.test(l)).slice(0, 3).join('\n'),
      fixCode: `// Before (O(n²))\nconst all = items.reduce((acc, x) => [...acc, transform(x)], []);\n\n// After (O(n))\nconst all = [];\nfor (const x of items) all.push(transform(x));`
    }));
  }

  if (
    /\.(find|findAll|select|query)\s*\(/.test(addedJoined) &&
    !/limit|take|skip|offset|paginate|cursor/i.test(addedJoined)
  ) {
    issues.push(makeIssue({
      category: 'OPTIMIZATION',
      type: 'MISSING_PAGINATION',
      severity: SEVERITY.MEDIUM,
      file: file.filename,
      message: 'Database query added without pagination (`limit`/`offset`/`cursor`).',
      suggestion: 'Add `limit`/`skip` or cursor-based pagination to all collection queries.',
      optimizationImpact: 'Prevents unbounded result sets and memory exhaustion as data grows.',
      codeSnippet: added.filter((l) => /\.(find|findAll|select|query)\s*\(/.test(l)).slice(0, 3).join('\n'),
      fixCode: `// After (cursor-based pagination)\nconst records = await db.find({ _id: { $gt: lastId } }).limit(50);`
    }));
  }

  if (/new RegExp\s*\(/.test(addedJoined)) {
    const inLoop =
      added.some((l) => /new RegExp\s*\(/.test(l)) &&
      /(for|while|\.map|\.forEach|\.filter|\.reduce)/.test(addedJoined);

    if (inLoop) {
      issues.push(makeIssue({
        category: 'OPTIMIZATION',
        type: 'REGEX_RECOMPILE_IN_LOOP',
        severity: SEVERITY.LOW,
        file: file.filename,
        message: '`new RegExp()` compiled inside a loop on every iteration.',
        suggestion: 'Hoist the `RegExp` constant outside the loop so it is compiled once.',
        optimizationImpact: 'Avoids redundant regex compilation overhead per item.',
        codeSnippet: added.filter((l) => /new RegExp\s*\(/.test(l)).slice(0, 3).join('\n'),
        fixCode: `// After (compiled once)\nconst re = new RegExp(pattern);\nitems.forEach(i => { if (re.test(i)) {} });`
      }));
    }
  }

  return issues;
}

/**
 * Deduplicate identical issues on the same file + line + type.
 */
function deduplicateIssues(issues) {
  const seen = new Set();
  const result = [];
  for (const issue of issues) {
    const key = `${issue.file || ''}::${issue.type}::${issue.line || ''}::${issue.side || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(issue);
  }
  return result;
}

/**
 * Master Runner executing optimized single-pass analyses across all PR files.
 */
export function runAllAnalyses(files = []) {
  const startedMs = Date.now();
  const makeIssue = createIssueFactory();
  const perFileIssues = [];

  let filesScanned = 0;
  let filesSkipped = 0;
  let astParseCount = 0;
  const skippedReasons = {};

  const analyzableFiles = [];

  for (const file of files) {
    const skipReason = getSkipReason(file);
    if (skipReason) {
      filesSkipped++;
      skippedReasons[skipReason] = (skippedReasons[skipReason] || 0) + 1;
      continue;
    }

    filesScanned++;
    const parsedDiff = file.patch ? parseDiffHunks(file.patch) : null;
    const enrichedRef = { ...file, _parsedDiff: parsedDiff };
    analyzableFiles.push(enrichedRef);

    const lines = getRelevantLinesFromParsed(file, parsedDiff);

    // Dependency check
    perFileIssues.push(...detectDependencyVulnerabilities(file, makeIssue));

    // Single-pass AST analysis
    const astResult = analyzeFileAst(file, lines, makeIssue);
    if (astResult.parsed) astParseCount++;
    perFileIssues.push(...astResult.issues);

    // Diff-based analyses (reuse cached parsedDiff)
    perFileIssues.push(
      ...detectCodeAlignmentIssues(file, parsedDiff, makeIssue),
      ...detectSecurityDiff(file, parsedDiff, makeIssue),
      ...detectOptimizationOpportunities(file, parsedDiff, makeIssue)
    );
  }

  const duplicationIssues = detectCodeDuplication(analyzableFiles, makeIssue);
  const fileMap = new Map(analyzableFiles.map((f) => [f.filename, f]));

  const locatedIssues = [...perFileIssues, ...duplicationIssues].map((issue) => {
    const file = issue.file ? fileMap.get(issue.file) : null;
    const loc = file ? resolveIssueDiffLocation(file, issue) : null;
    return loc ? { ...issue, line: loc.line, side: loc.side } : issue;
  });

  const allIssues = deduplicateIssues(locatedIssues).sort((a, b) => {
    const weightDiff = (SEVERITY_WEIGHT[b.severity] || 0) - (SEVERITY_WEIGHT[a.severity] || 0);
    if (weightDiff !== 0) return weightDiff;
    return (a.file || '').localeCompare(b.file || '');
  });

  const severityCounts = { HIGH: 0, MEDIUM: 0, LOW: 0 };
  const categoryDistribution = {};
  const hotspotMap = new Map();

  for (const issue of allIssues) {
    if (issue.severity && severityCounts[issue.severity] !== undefined) {
      severityCounts[issue.severity]++;
    }
    if (issue.category) {
      categoryDistribution[issue.category] = (categoryDistribution[issue.category] || 0) + 1;
    }
    if (issue.file) {
      const existing = hotspotMap.get(issue.file) || { file: issue.file, count: 0, high: 0, medium: 0, low: 0 };
      existing.count++;
      if (issue.severity === 'HIGH') existing.high++;
      else if (issue.severity === 'MEDIUM') existing.medium++;
      else existing.low++;
      hotspotMap.set(issue.file, existing);
    }
  }

  const topHotspots = Array.from(hotspotMap.values())
    .sort((a, b) => (b.high * 5 + b.medium * 2 + b.low) - (a.high * 5 + a.medium * 2 + a.low))
    .slice(0, 5);

  const riskScore =
    severityCounts.HIGH * 5 +
    severityCounts.MEDIUM * 2 +
    severityCounts.LOW * 1;

  const durationMs = Date.now() - startedMs;

  return {
    issues: allIssues,
    summary: {
      totalIssues: allIssues.length,
      severityDistribution: severityCounts,
      categoryDistribution,
      filesAffected: Array.from(hotspotMap.keys()),
      topHotspots,
      riskScore,
      filesScanned,
      filesSkipped,
      skippedReasons,
      astParseCount,
      durationMs
    }
  };
}
