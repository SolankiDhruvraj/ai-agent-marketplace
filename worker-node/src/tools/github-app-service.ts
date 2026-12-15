import { Octokit } from '@octokit/rest';
import { createAppAuth } from '@octokit/auth-app';
import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';
import { config } from '../config.js';

export class GitHubAppService {
  private appId: string;
  private privateKey: string;
  private patToken: string;

  constructor() {
    this.appId = process.env.GITHUB_APP_ID || '';
    const keyPath = process.env.GITHUB_APP_PRIVATE_KEY_PATH || '';
    if (keyPath && fs.existsSync(keyPath)) {
      this.privateKey = fs.readFileSync(keyPath, 'utf8');
    } else {
      this.privateKey = '';
    }
    this.patToken = (process.env.GH_TOKEN || '').trim();
  }

  isConfigured(): boolean {
    return Boolean((this.appId && this.privateKey) || this.patToken);
  }

  private async getOctokitAndToken(owner: string, repo: string): Promise<{ octokit: Octokit; token: string }> {
    if (this.appId && this.privateKey) {
      try {
        const appOctokit = new Octokit({
          authStrategy: createAppAuth,
          auth: { appId: this.appId, privateKey: this.privateKey },
        });
        const { data: installation } = await appOctokit.apps.getRepoInstallation({ owner, repo });
        const installationOctokit = new Octokit({
          authStrategy: createAppAuth,
          auth: { appId: this.appId, privateKey: this.privateKey, installationId: installation.id },
        });
        const { data: authData } = await installationOctokit.rest.apps.createInstallationAccessToken({
          installation_id: installation.id,
        });
        return { octokit: installationOctokit, token: authData.token };
      } catch (err: any) {
        if (!this.patToken) throw err;
      }
    }

    if (this.patToken) {
      return { octokit: new Octokit({ auth: this.patToken }), token: this.patToken };
    }

    throw new Error('Neither GitHub App credentials nor GH_TOKEN are configured.');
  }

  /**
   * Clones real GitHub repository into workspace using short-lived installation access token.
   */
  async cloneRepository(owner: string, repo: string, destinationDir: string): Promise<string> {
    if (!this.isConfigured()) {
      throw new Error('GitHub App credentials (GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY_PATH) or GH_TOKEN are not configured.');
    }

    const { token } = await this.getOctokitAndToken(owner, repo);

    // Clone target repository cleanly into destination directory
    const authenticatedCloneUrl = `https://x-access-token:${token}@github.com/${owner}/${repo}.git`;
    execSync(`git clone --depth 1 ${authenticatedCloneUrl} "${destinationDir}"`, { stdio: 'pipe' });

    return token;
  }

  /**
   * Pushes generated branch and creates a real pull request on GitHub
   */
  async pushBranchAndOpenPullRequest(
    owner: string,
    repo: string,
    branchName: string,
    title: string,
    body: string,
    baseBranch = 'main'
  ): Promise<string> {
    const { octokit } = await this.getOctokitAndToken(owner, repo);

    const { data: pr } = await octokit.pulls.create({
      owner,
      repo,
      title,
      head: branchName,
      base: baseBranch,
      body,
    });

    return pr.html_url;
  }
}
