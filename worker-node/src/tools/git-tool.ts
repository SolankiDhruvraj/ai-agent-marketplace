import { execFileSync, execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { GitHubAppService } from './github-app-service.js';

export class GitTool {
  private ghService = new GitHubAppService();

  constructor(private workspaceDir: string) {}

  /**
   * Initializes or checks out a dedicated branch for this agent run
   */
  prepareBranch(runId: string): string {
    const branchName = `forgeflow/agent-${runId.substring(0, 8)}`;
    if (!fs.existsSync(path.join(this.workspaceDir, '.git'))) {
      execSync(`git init -b main`, { cwd: this.workspaceDir, stdio: 'pipe' });
    }
    execSync(`git checkout -B ${branchName}`, { cwd: this.workspaceDir, stdio: 'pipe' });
    return branchName;
  }

  /**
   * Captures the current HEAD commit hash before the agent modifies files.
   */
  saveCheckpoint(): string | null {
    try {
      return execSync(`git rev-parse --verify HEAD`, { cwd: this.workspaceDir, stdio: 'pipe' })
        .toString('utf8')
        .trim();
    } catch {
      return null;
    }
  }

  /**
   * Rolls back any uncommitted or partial changes made during a failed run.
   */
  rollback(checkpointHash: string | null): void {
    try {
      if (!fs.existsSync(path.join(this.workspaceDir, '.git'))) {
        return;
      }
      if (checkpointHash) {
        execSync(`git reset --hard ${checkpointHash}`, { cwd: this.workspaceDir, stdio: 'pipe' });
      } else {
        execSync(`git reset --hard`, { cwd: this.workspaceDir, stdio: 'pipe' });
      }
      execSync(`git clean -fd`, { cwd: this.workspaceDir, stdio: 'pipe' });
    } catch {
      // Best-effort rollback; workspace directory will also be removed on cleanup
    }
  }

  /**
   * Obtains unified diff of changes made by agent
   */
  getDiff(): string {
    try {
      execSync(`git add -A`, { cwd: this.workspaceDir, stdio: 'pipe' });
      return execSync(`git diff --staged`, { cwd: this.workspaceDir, stdio: 'pipe' }).toString('utf8');
    } catch {
      return '';
    }
  }

  /**
   * Real GitHub Pull Request Creator using authenticated GitHub App credentials
   */
  async openPullRequest(
    repository: string,
    branchName: string,
    issueNumber: number,
    title: string,
    diffSummary: string
  ): Promise<string> {
    if (!repository.includes('/')) {
      throw new Error(`Invalid repository format '${repository}'. Expected 'owner/repo'.`);
    }

    const [owner, repo] = repository.split('/');

    // Commit changes to local git safely without shell interpolation
    execFileSync('git', ['config', 'user.name', 'Forgeflow AI'], { cwd: this.workspaceDir, stdio: 'pipe' });
    execFileSync('git', ['config', 'user.email', 'agent@forgeflow.dev'], { cwd: this.workspaceDir, stdio: 'pipe' });
    execFileSync('git', ['add', '-A'], { cwd: this.workspaceDir, stdio: 'pipe' });

    const status = execFileSync('git', ['status', '--porcelain'], { cwd: this.workspaceDir, stdio: 'pipe' })
      .toString('utf8')
      .trim();
    if (status.length > 0) {
      const cleanTitle = (title || `Resolve issue #${issueNumber}`).replace(/\s+/g, ' ').trim().slice(0, 120);
      execFileSync('git', ['commit', '-m', `fix: resolve issue #${issueNumber} - ${cleanTitle}`], {
        cwd: this.workspaceDir,
        stdio: 'pipe',
      });
    }

    let baseBranch = 'main';
    try {
      const ref = execFileSync('git', ['symbolic-ref', 'refs/remotes/origin/HEAD', '--short'], {
        cwd: this.workspaceDir,
        stdio: 'pipe',
      }).toString('utf8').trim();
      if (ref.startsWith('origin/')) {
        baseBranch = ref.slice('origin/'.length);
      }
    } catch {
      // Default to 'main'
    }

    const aheadCount = parseInt(
      execFileSync('git', ['rev-list', '--count', `HEAD`, `^origin/${baseBranch}`], {
        cwd: this.workspaceDir,
        stdio: 'pipe',
      }).toString('utf8').trim() || '0',
      10
    );
    if (aheadCount === 0) {
      throw new Error(`No code changes were committed compared to ${baseBranch}; apply a non-empty patch before opening a PR.`);
    }

    if (this.ghService.isConfigured()) {
      try {
        // Push branch to origin
        execSync(`git push -u origin ${branchName} --force`, { cwd: this.workspaceDir, stdio: 'pipe' });

        const body = `### Forgeflow Autonomous AI Engineer PR\n\nCloses #${issueNumber}\n\n**Issue**: ${title}\n\n#### Quality & Verification Report:\n\`\`\`\n${diffSummary}\n\`\`\``;
        return await this.ghService.pushBranchAndOpenPullRequest(owner, repo, branchName, `[Forgeflow] ${title}`, body, baseBranch);
      } catch (err: any) {
        console.error('Failed to open real GitHub PR:', err.message);
        throw err;
      }
    }

    throw new Error('GitHub App is not configured. Please supply GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY_PATH in .env');
  }
}
