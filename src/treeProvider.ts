import * as vscode from 'vscode';
import * as path from 'path';
import {
  apiRequest,
  ForgejoActionRun,
  ForgejoBranch,
  ForgejoChangedFile,
  ForgejoCommitItem,
  ForgejoContentEntry,
  ForgejoIssue,
  ForgejoPullRequest,
  ForgejoRepo,
  getFocusedRepo,
  getServerUrl,
  TOKEN_SECRET_KEY
} from './api';
import { formatRelativeTime, t } from './i18n';

export type OrhunNode =
  | RepoTreeItem
  | CategoryTreeItem
  | BranchTreeItem
  | CommitTreeItem
  | CommitDiffFileTreeItem
  | PullRequestTreeItem
  | PrDiffFileTreeItem
  | RemoteDirTreeItem
  | RemoteFileTreeItem
  | LeafLinkTreeItem;

export class RepoTreeItem extends vscode.TreeItem {
  constructor(public readonly repo: ForgejoRepo, expanded = false) {
    super(
      repo.name,
      expanded ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed
    );
    const L = t();
    const vis = repo.private ? L.privateRepo : L.publicRepo;
    const updated = repo.updated_at ? formatRelativeTime(repo.updated_at) : '';
    const stars = repo.stars_count > 0 ? ` ★${repo.stars_count}` : '';
    this.description = `${vis} · ${updated}${stars}`;
    this.tooltip = `${repo.full_name} (${repo.default_branch || 'main'})\n${repo.description || L.noDescription}\n${repo.clone_url}`;
    this.iconPath = new vscode.ThemeIcon(repo.private ? 'lock' : 'repo');
    this.contextValue = 'repo';
  }
}

export class CategoryTreeItem extends vscode.TreeItem {
  constructor(
    public readonly repo: ForgejoRepo,
    public readonly category: 'issues' | 'pulls' | 'branches' | 'commits' | 'actions',
    label: string,
    icon: string,
    expanded = false
  ) {
    super(
      label,
      expanded ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed
    );
    this.iconPath = new vscode.ThemeIcon(icon);
    this.contextValue =
      category === 'pulls'
        ? 'categoryPulls'
        : category === 'branches'
          ? 'categoryBranches'
          : 'category';
  }
}

export class BranchTreeItem extends vscode.TreeItem {
  constructor(
    public readonly repo: ForgejoRepo,
    public readonly branch: ForgejoBranch,
    public readonly htmlUrl: string
  ) {
    super(branch.name, vscode.TreeItemCollapsibleState.Collapsed);
    this.description = branch.commit?.id?.slice(0, 7) || '';
    this.iconPath = new vscode.ThemeIcon('git-branch');
    this.contextValue = 'branchItem';
  }
}

export class CommitTreeItem extends vscode.TreeItem {
  public readonly htmlUrl: string;

  constructor(
    public readonly repo: ForgejoRepo,
    public readonly commitItem: ForgejoCommitItem
  ) {
    const firstLine = (commitItem.commit?.message || '').split('\n')[0].trim() || commitItem.sha.slice(0, 7);
    super(firstLine, vscode.TreeItemCollapsibleState.Collapsed);
    const rel = commitItem.commit?.author?.date ? formatRelativeTime(commitItem.commit.author.date) : '';
    const author = commitItem.commit?.author?.name || '';
    this.description = `${commitItem.sha.slice(0, 7)} · ${author} · ${rel}`;
    this.tooltip = `${commitItem.sha}\n${commitItem.commit?.message || ''}`;
    this.iconPath = new vscode.ThemeIcon('git-commit');
    this.htmlUrl = commitItem.html_url;
    this.contextValue = 'commitItem';
  }
}

export class CommitDiffFileTreeItem extends vscode.TreeItem {
  constructor(
    public readonly repo: ForgejoRepo,
    public readonly commitItem: ForgejoCommitItem,
    public readonly filename: string,
    public readonly status: string
  ) {
    super(path.basename(filename), vscode.TreeItemCollapsibleState.None);
    const dir = path.dirname(filename);
    this.description = dir === '.' ? status : `${dir} · ${status}`;
    this.tooltip = `${filename} (${status})`;
    this.iconPath = new vscode.ThemeIcon(
      status === 'added'
        ? 'diff-added'
        : status === 'deleted' || status === 'removed'
          ? 'diff-removed'
          : 'diff-modified'
    );
    this.contextValue = 'commitDiffFile';

    const parentSha = commitItem.parents?.[0]?.sha || `${commitItem.sha}~1`;
    const leftUri = vscode.Uri.parse(
      `orhun-remote:///${repo.full_name}/${encodeURIComponent(parentSha)}/${filename}?diff-fallback`
    );
    const rightUri = vscode.Uri.parse(
      `orhun-remote:///${repo.full_name}/${encodeURIComponent(commitItem.sha)}/${filename}?diff-fallback`
    );

    this.command = {
      command: 'vscode.diff',
      title: 'Compare Commit File Diff',
      arguments: [
        leftUri,
        rightUri,
        `${filename} (${parentSha.slice(0, 7)} ↔ ${commitItem.sha.slice(0, 7)})`
      ]
    };
  }
}

export class PullRequestTreeItem extends vscode.TreeItem {
  public readonly htmlUrl: string;

  constructor(
    public readonly repo: ForgejoRepo,
    public readonly pr: ForgejoPullRequest
  ) {
    super(`#${pr.number} ${pr.title}`, vscode.TreeItemCollapsibleState.Collapsed);
    this.description = `${pr.head?.ref || ''} → ${pr.base?.ref || ''}`;
    this.tooltip = `PR #${pr.number}: ${pr.title}\n${pr.head?.ref} → ${pr.base?.ref}`;
    this.iconPath = new vscode.ThemeIcon('git-pull-request');
    this.htmlUrl = pr.html_url;
    this.contextValue = 'prItem';
  }
}

export class PrDiffFileTreeItem extends vscode.TreeItem {
  constructor(
    public readonly repo: ForgejoRepo,
    public readonly pr: ForgejoPullRequest,
    public readonly file: ForgejoChangedFile
  ) {
    super(path.basename(file.filename), vscode.TreeItemCollapsibleState.None);
    const dir = path.dirname(file.filename);
    const dirPart = dir === '.' ? '' : `${dir} · `;
    this.description = `${dirPart}+${file.additions} -${file.deletions}`;
    this.tooltip = `${file.filename} (${file.status}: +${file.additions} / -${file.deletions})`;
    this.iconPath = new vscode.ThemeIcon(
      file.status === 'added'
        ? 'diff-added'
        : file.status === 'deleted' || file.status === 'removed'
          ? 'diff-removed'
          : 'diff-modified'
    );
    this.contextValue = 'prDiffFile';

    const baseRef = encodeURIComponent(pr.base?.ref || pr.base?.sha || 'main');
    const headRef = encodeURIComponent(pr.head?.ref || pr.head?.sha || 'main');
    const baseUri = vscode.Uri.parse(
      `orhun-remote:///${repo.full_name}/${baseRef}/${file.filename}?diff-fallback`
    );
    const headUri = vscode.Uri.parse(
      `orhun-remote:///${repo.full_name}/${headRef}/${file.filename}?diff-fallback`
    );

    this.command = {
      command: 'vscode.diff',
      title: 'Review PR File Diff',
      arguments: [
        baseUri,
        headUri,
        `PR #${pr.number}: ${file.filename} (${pr.base?.ref} ↔ ${pr.head?.ref})`
      ]
    };
  }
}

export class RemoteDirTreeItem extends vscode.TreeItem {
  constructor(
    public readonly repo: ForgejoRepo,
    public readonly branchName: string,
    public readonly entry: ForgejoContentEntry
  ) {
    super(entry.name, vscode.TreeItemCollapsibleState.Collapsed);
    this.iconPath = vscode.ThemeIcon.Folder;
    this.resourceUri = vscode.Uri.parse(
      `orhun-remote:///${repo.full_name}/${encodeURIComponent(branchName)}/${entry.path}`
    );
    this.contextValue = 'remoteDir';
  }
}

export class RemoteFileTreeItem extends vscode.TreeItem {
  public readonly fileUri: vscode.Uri;

  constructor(
    public readonly repo: ForgejoRepo,
    public readonly branchName: string,
    public readonly entry: ForgejoContentEntry
  ) {
    super(entry.name, vscode.TreeItemCollapsibleState.None);
    this.iconPath = vscode.ThemeIcon.File;
    this.fileUri = vscode.Uri.parse(
      `orhun-remote:///${repo.full_name}/${encodeURIComponent(branchName)}/${entry.path}`
    );
    this.resourceUri = this.fileUri;
    this.contextValue = 'remoteFile';
    this.command = {
      command: 'vscode.open',
      title: 'Edit Remote File',
      arguments: [this.fileUri]
    };
  }
}

export class LeafLinkTreeItem extends vscode.TreeItem {
  constructor(
    label: string,
    description: string,
    icon: string,
    public readonly htmlUrl?: string
  ) {
    super(label, vscode.TreeItemCollapsibleState.None);
    this.description = description;
    this.iconPath = new vscode.ThemeIcon(icon);
    this.contextValue = htmlUrl ? 'linkItem' : 'emptyItem';
    if (htmlUrl) {
      this.command = {
        command: 'orhun.openUrl',
        title: 'Open URL',
        arguments: [htmlUrl]
      };
    }
  }
}

export class OrhunRepoProvider implements vscode.TreeDataProvider<OrhunNode> {
  private _onDidChangeTreeData = new vscode.EventEmitter<OrhunNode | undefined | void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;
  private cachedRepos: ForgejoRepo[] = [];

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly statusBarItem: vscode.StatusBarItem
  ) {}

  refresh(): void {
    this._onDidChangeTreeData.fire();
    void this.updateStatusBar();
  }

  getCachedRepos(): ForgejoRepo[] {
    return this.cachedRepos;
  }

  getTreeItem(element: OrhunNode): vscode.TreeItem {
    return element;
  }

  async updateStatusBar(): Promise<void> {
    const L = t();
    this.statusBarItem.tooltip = L.statusTooltip;
    const token = await this.context.secrets.get(TOKEN_SECRET_KEY);
    if (!token) {
      this.statusBarItem.text = `$(cloud-offline) ${L.statusSignedOut}`;
      this.statusBarItem.show();
      return;
    }

    const focused = getFocusedRepo();
    if (focused) {
      const repo = await apiRequest<ForgejoRepo>(this.context, `/api/v1/repos/${focused}`, {}, true);
      const branchName = repo?.default_branch || 'main';
      const actionsData = await apiRequest<{ workflow_runs?: ForgejoActionRun[] } | ForgejoActionRun[]>(
        this.context,
        `/api/v1/repos/${focused}/actions/runs?limit=1`,
        {},
        true
      );
      const runs = Array.isArray(actionsData) ? actionsData : actionsData?.workflow_runs || [];
      let ciBadge = '';
      if (runs.length > 0) {
        const state = runs[0].conclusion || runs[0].status;
        ciBadge = state === 'success' ? ' $(pass)' : state === 'failure' ? ' $(error)' : ' $(sync~spin)';
      }
      this.statusBarItem.text = `$(repo) ${focused} · $(git-branch) ${branchName}${ciBadge}`;
      this.statusBarItem.show();
      return;
    }

    this.statusBarItem.text = `$(repo) ${L.statusAllRepos(this.cachedRepos.length)}`;
    this.statusBarItem.show();
  }

  private async fetchContents(repo: ForgejoRepo, branchName: string, dirPath = ''): Promise<OrhunNode[]> {
    const L = t();
    const encodedPath = dirPath ? `/${dirPath.split('/').map(encodeURIComponent).join('/')}` : '';
    const entries = await apiRequest<ForgejoContentEntry[]>(
      this.context,
      `/api/v1/repos/${repo.full_name}/contents${encodedPath}?ref=${encodeURIComponent(branchName)}`
    );

    if (!entries || !Array.isArray(entries) || entries.length === 0) {
      return [new LeafLinkTreeItem(L.emptyCategory, '', 'circle-slash')];
    }

    const sorted = [...entries].sort((a, b) => {
      if (a.type === 'dir' && b.type !== 'dir') {
        return -1;
      }
      if (a.type !== 'dir' && b.type === 'dir') {
        return 1;
      }
      return a.name.localeCompare(b.name);
    });

    return sorted.map((entry) =>
      entry.type === 'dir'
        ? new RemoteDirTreeItem(repo, branchName, entry)
        : new RemoteFileTreeItem(repo, branchName, entry)
    );
  }

  async getChildren(element?: OrhunNode): Promise<OrhunNode[]> {
    const token = await this.context.secrets.get(TOKEN_SECRET_KEY);
    if (!token) {
      this.cachedRepos = [];
      void this.updateStatusBar();
      return [];
    }

    const L = t();
    const focused = getFocusedRepo();
    await vscode.commands.executeCommand('setContext', 'orhun.hasFocusedRepo', Boolean(focused));

    if (!element) {
      if (focused) {
        const single = await apiRequest<ForgejoRepo>(this.context, `/api/v1/repos/${focused}`);
        void this.updateStatusBar();
        if (!single) {
          return [];
        }
        return [new RepoTreeItem(single, true)];
      }

      const repos = await apiRequest<ForgejoRepo[]>(this.context, '/api/v1/user/repos?limit=100&sort=updated');
      if (!repos) {
        return [];
      }
      this.cachedRepos = repos;
      void this.updateStatusBar();
      return repos.map((repo) => new RepoTreeItem(repo, false));
    }

    if (element instanceof RepoTreeItem) {
      return [
        new CategoryTreeItem(element.repo, 'branches', L.catBranches, 'git-branch', Boolean(focused)),
        new CategoryTreeItem(element.repo, 'commits', L.catCommits, 'git-commit'),
        new CategoryTreeItem(element.repo, 'pulls', L.catPulls, 'git-pull-request'),
        new CategoryTreeItem(element.repo, 'issues', L.catIssues, 'issues'),
        new CategoryTreeItem(element.repo, 'actions', L.catActions, 'play-circle')
      ];
    }

    if (element instanceof BranchTreeItem) {
      return this.fetchContents(element.repo, element.branch.name, '');
    }

    if (element instanceof RemoteDirTreeItem) {
      return this.fetchContents(element.repo, element.branchName, element.entry.path);
    }

    // Commit genişletildiğinde: değişen dosyaları getir ve Diff aç
    if (element instanceof CommitTreeItem) {
      let files = element.commitItem.files;
      if (!files || files.length === 0) {
        const detailed = await apiRequest<ForgejoCommitItem>(
          this.context,
          `/api/v1/repos/${element.repo.full_name}/git/commits/${element.commitItem.sha}`
        );
        files = detailed?.files || [];
      }
      if (files.length === 0) {
        return [new LeafLinkTreeItem(L.emptyCategory, '', 'circle-slash')];
      }
      return files.map(
        (f) => new CommitDiffFileTreeItem(element.repo, element.commitItem, f.filename, f.status || 'modified')
      );
    }

    // PR genişletildiğinde: PR içindeki değişen dosyalar
    if (element instanceof PullRequestTreeItem) {
      const files = await apiRequest<ForgejoChangedFile[]>(
        this.context,
        `/api/v1/repos/${element.repo.full_name}/pulls/${element.pr.number}/files`
      );
      if (!files || !Array.isArray(files) || files.length === 0) {
        return [new LeafLinkTreeItem(L.emptyCategory, '', 'circle-slash')];
      }
      return files.map((f) => new PrDiffFileTreeItem(element.repo, element.pr, f));
    }

    if (element instanceof CategoryTreeItem) {
      const full = element.repo.full_name;
      const serverUrl = getServerUrl();

      if (element.category === 'branches') {
        const branches = await apiRequest<ForgejoBranch[]>(this.context, `/api/v1/repos/${full}/branches`);
        if (!branches || branches.length === 0) {
          return [new LeafLinkTreeItem(L.emptyCategory, '', 'circle-slash')];
        }
        return branches.map(
          (b) =>
            new BranchTreeItem(
              element.repo,
              b,
              `${serverUrl}/${full}/src/branch/${encodeURIComponent(b.name)}`
            )
        );
      }

      if (element.category === 'commits') {
        const commits = await apiRequest<ForgejoCommitItem[]>(
          this.context,
          `/api/v1/repos/${full}/commits?limit=20`
        );
        if (!commits || commits.length === 0) {
          return [new LeafLinkTreeItem(L.emptyCategory, '', 'circle-slash')];
        }
        return commits.map((c) => new CommitTreeItem(element.repo, c));
      }

      if (element.category === 'issues') {
        const items = await apiRequest<ForgejoIssue[]>(
          this.context,
          `/api/v1/repos/${full}/issues?state=open&type=issues&limit=25`
        );
        if (!items || items.length === 0) {
          return [new LeafLinkTreeItem(L.emptyCategory, '', 'circle-slash')];
        }
        return items.map(
          (iss) => new LeafLinkTreeItem(`#${iss.number} ${iss.title}`, iss.state, 'issue-opened', iss.html_url)
        );
      }

      if (element.category === 'pulls') {
        const prs = await apiRequest<ForgejoPullRequest[]>(
          this.context,
          `/api/v1/repos/${full}/pulls?state=open&limit=25`
        );
        if (!prs || prs.length === 0) {
          return [new LeafLinkTreeItem(L.emptyCategory, '', 'circle-slash')];
        }
        return prs.map((pr) => new PullRequestTreeItem(element.repo, pr));
      }

      if (element.category === 'actions') {
        const data = await apiRequest<{ workflow_runs?: ForgejoActionRun[] } | ForgejoActionRun[]>(
          this.context,
          `/api/v1/repos/${full}/actions/runs?limit=15`
        );
        const runs = Array.isArray(data) ? data : data?.workflow_runs || [];
        if (runs.length === 0) {
          return [new LeafLinkTreeItem(L.emptyCategory, '', 'circle-slash')];
        }
        return runs.map((run) => {
          const conclusion = run.conclusion || run.status || 'unknown';
          const icon =
            conclusion === 'success'
              ? 'pass'
              : conclusion === 'failure'
                ? 'error'
                : 'sync~spin';
          return new LeafLinkTreeItem(
            run.display_title || run.title || `Run #${run.id}`,
            `${run.head_branch || ''} (${conclusion})`,
            icon,
            run.html_url || `${serverUrl}/${full}/actions`
          );
        });
      }
    }

    return [];
  }
}
