import * as fs from 'fs';
import * as path from 'path';
import { TokenPruner } from '../engine/token-pruner.js';

export class FileTool {
  constructor(private workspaceDir: string) {}

  /**
   * Fast symbol/text search across repo without reading everything into LLM
   */
  search(keyword: string): string[] {
    const results: string[] = [];
    const scanDir = (dir: string) => {
      if (!fs.existsSync(dir)) return;
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'target') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          scanDir(full);
        } else if (entry.isFile()) {
          try {
            const rel = path.relative(this.workspaceDir, full);
            if (keyword === '*' || keyword === '' || rel.includes(keyword)) {
              results.push(rel);
              return;
            }
            const content = fs.readFileSync(full, 'utf8');
            if (content.includes(keyword)) {
              results.push(rel);
            }
          } catch {}
        }
      }
    };
    scanDir(this.workspaceDir);
    return results.slice(0, 10);
  }

  /**
   * Reads only a specific line range from a file, returning indexed preview
   */
  readLines(relPath: string, startLine = 1, endLine = 60): string {
    const full = path.join(this.workspaceDir, relPath);
    if (!fs.existsSync(full)) {
      return `File not found: ${relPath}`;
    }
    const content = fs.readFileSync(full, 'utf8');
    const midLine = Math.floor((startLine + endLine) / 2);
    const window = Math.floor((endLine - startLine) / 2);
    const { slice } = TokenPruner.sliceFileContext(content, midLine, window);
    return slice;
  }

  /**
   * Creates a new file inside the workspace (refuses path traversal outside workspaceDir).
   */
  createFile(relPath: string, content: string): { success: boolean; message: string } {
    const root = path.resolve(this.workspaceDir);
    const full = path.resolve(root, relPath);
    if (!full.startsWith(root + path.sep)) {
      return { success: false, message: `Security Error: target path '${relPath}' is outside workspace.` };
    }
    if (fs.existsSync(full)) {
      return { success: false, message: `File already exists: ${relPath}. Use apply_patch to edit existing files.` };
    }
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
    return { success: true, message: `Created file ${relPath} (${content.split('\n').length} lines).` };
  }

  /**
   * Applies localized search/replace block patch (never rewrites entire file)
   */
  applyPatch(relPath: string, searchStr: string, replaceStr: string): { success: boolean; message: string } {
    const full = path.join(this.workspaceDir, relPath);
    if (!fs.existsSync(full)) {
      return { success: false, message: `File not found: ${relPath}` };
    }
    const content = fs.readFileSync(full, 'utf8');
    if (content.includes(searchStr)) {
      const updated = content.replace(searchStr, replaceStr);
      fs.writeFileSync(full, updated, 'utf8');
      return { success: true, message: `Patch applied to ${relPath}. Search block replaced.` };
    }

    // Fallback: strip accidental "12 | " line-number prefixes and match by trimmed lines
    const cleanSearch = searchStr
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map(l => l.replace(/^\s*\d+\s*\|\s?/, ''));
    const cleanReplace = replaceStr
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map(l => l.replace(/^\s*\d+\s*\|\s?/, ''))
      .join('\n');

    const contentLines = content.replace(/\r\n/g, '\n').split('\n');
    const targetLines = cleanSearch.map(l => l.trim());
    if (targetLines.length > 0 && targetLines.some(l => l.length > 0)) {
      for (let i = 0; i <= contentLines.length - targetLines.length; i++) {
        let matched = true;
        for (let j = 0; j < targetLines.length; j++) {
          if (contentLines[i + j].trim() !== targetLines[j]) {
            matched = false;
            break;
          }
        }
        if (matched) {
          const updatedLines = [
            ...contentLines.slice(0, i),
            cleanReplace,
            ...contentLines.slice(i + targetLines.length)
          ];
          fs.writeFileSync(full, updatedLines.join('\n'), 'utf8');
          return { success: true, message: `Patch applied to ${relPath} (whitespace-normalized match).` };
        }
      }
    }

    return { success: false, message: `Search block not found in ${relPath}. Make sure whitespace matches exactly.` };
  }
}
