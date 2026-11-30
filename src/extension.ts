import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import * as crypto from 'crypto';
import { execFile } from 'child_process';
import { t } from './i18n';
import {
  apiRequest,
  ForgejoActionRun,
  ForgejoBranch,
  ForgejoNotification,
  ForgejoPullRequest,
  ForgejoRepo,
  getFocusedRepo,
  getServerUrl,
  REFRESH_TOKEN_SECRET_KEY,
  TOKEN_SECRET_KEY
} from './api';
import { OrhunRemoteFileSystem } from './remoteFs';
import {
  BranchTreeItem,
  CategoryTreeItem,
  CommitTreeItem,
  LeafLinkTreeItem,
  OrhunRepoProvider,
  PullRequestTreeItem,
  RemoteDirTreeItem,
  RemoteFileTreeItem,
  RepoTreeItem
} from './treeProvider';

interface PendingOAuthState {
  state: string;
  codeVerifier: string;
  redirectUri: string;
  clientId: string;
  clientSecret: string;
  serverUrl: string;
}

const TEMPLATE_GITIGNORE = `# Build & Binaries
build/
dist/
out/
*.o
*.obj
*.so
*.a
*.exe

# Python
__pycache__/
*.py[cod]
.venv/
venv/

# Ruby & Node
vendor/bundle/
node_modules/

# Environment & Secrets
.env
.env.*
*.pem
*.key

# OS & Editors
.DS_Store
Thumbs.db
*~
`;

const TEMPLATE_FORGEJO_CI = `name: Build & Test
on:
  push:
    branches: [ main ]
  pull_request:
    branches: [ main ]

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Run build and checks
        run: |
          echo "Running automated pipeline on Forgejo Actions..."
`;

function base64UrlEncode(buffer: Buffer): string {
  return buffer
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function execGit(args: string[], cwd?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(stderr || error.message));
        return;
      }
      resolve(stdout.trim());
    });
  });
}

async function configureRepoCredentialHelper(repoPath: string, serverUrl: string, token: string): Promise<void> {
  const autoAuth = vscode.workspace.getConfiguration('orhun').get<boolean>('configureGitAuth', true);
  if (!autoAuth || !token) {
    return;
  }
  const helperCmd = `!f() { echo "username=oauth2"; echo "password=${token}"; }; f`;
  await execGit(['config', `credential.${serverUrl}.helper`, helperCmd], repoPath);
}

async function cloneRepository(context: vscode.ExtensionContext, repo: ForgejoRepo): Promise<void> {
  const L = t();
  const token = await context.secrets.get(TOKEN_SECRET_KEY);
  const config = vscode.workspace.getConfiguration('orhun');
  const defaultDir = config.get<string>('defaultCloneDir', '').trim();

  let baseDir = defaultDir;
  if (!baseDir) {
    const picked = await vscode.window.showOpenDialog({
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
      openLabel: L.clonePickLabel
    });
    if (!picked || picked.length === 0) {
      return;
    }
    baseDir = picked[0].fsPath;
  }

  const targetPath = path.join(baseDir, repo.name);
  if (fs.existsSync(targetPath)) {
    const openExisting = await vscode.window.showWarningMessage(
      L.folderExists(repo.name),
      L.open,
      L.cancel
    );
    if (openExisting === L.open) {
      await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(targetPath), false);
    }
    return;
  }

  const authHeader = token
    ? `Authorization: Basic ${Buffer.from(`oauth2:${token}`).toString('base64')}`
    : '';

  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: L.cloningProgress(repo.name),
      cancellable: false
    },
    async () => {
      try {
        if (authHeader) {
          await execGit(['-c', `http.extraHeader=${authHeader}`, 'clone', repo.clone_url, targetPath]);
          if (token) {
            await configureRepoCredentialHelper(targetPath, getServerUrl(), token);
          }
        } else {
          await execGit(['clone', repo.clone_url, targetPath]);
        }

        const choice = await vscode.window.showInformationMessage(
          L.cloneSuccess(repo.name),
          L.openInWindow,
          L.openInNewWindow
        );
        if (choice === L.openInWindow) {
          await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(targetPath), false);
        } else if (choice === L.openInNewWindow) {
          await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(targetPath), true);
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(L.cloneError(msg));
      }
    }
  );
}

export function activate(context: vscode.ExtensionContext) {
  const statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  statusBarItem.command = 'orhun.searchRepos';

  const provider = new OrhunRepoProvider(context, statusBarItem);
  const remoteFs = new OrhunRemoteFileSystem(context, () => provider.refresh());

  vscode.window.registerTreeDataProvider('orhun.reposView', provider);
  context.subscriptions.push(
    statusBarItem,
    vscode.workspace.registerFileSystemProvider('orhun-remote', remoteFs, {
      isCaseSensitive: true,
      isReadonly: false
    })
  );

  void provider.updateStatusBar();

  // Arka Plan Bildirim ve CI/CD İzleyicisi
  const seenNotificationIds = new Set<number>();
  const lastCiConclusions = new Map<string, string>();
  let pollTimer: NodeJS.Timeout | undefined;

  const pollServerActivity = async () => {
    const token = await context.secrets.get(TOKEN_SECRET_KEY);
    if (!token) {
      return;
    }

    const L = t();
    // 1. Forgejo okunmamış bildirimleri kontrol et
    const notifs = await apiRequest<ForgejoNotification[]>(
      context,
      '/api/v1/notifications?status-types=unread&limit=10',
      {},
      true
    );
    if (Array.isArray(notifs)) {
      const initialLoad = seenNotificationIds.size === 0;
      for (const n of notifs) {
        if (!seenNotificationIds.has(n.id)) {
          seenNotificationIds.add(n.id);
          if (!initialLoad) {
            const repoName = n.repository?.full_name || 'Forgejo';
            const title = n.subject?.title || 'Yeni bildirim';
            const action = await vscode.window.showInformationMessage(
              L.notifNewItem(repoName, title),
              L.prOpenBrowser
            );
            if (action === L.prOpenBrowser) {
              const targetUrl = n.subject?.html_url || `${getServerUrl()}/notifications`;
              await vscode.env.openExternal(vscode.Uri.parse(targetUrl));
            }
            provider.refresh();
          }
        }
      }
    }

    // 2. Odaklanılan deponun son CI/CD iş akışını kontrol et
    const focused = getFocusedRepo();
    if (focused) {
      const actionsData = await apiRequest<{ workflow_runs?: ForgejoActionRun[] } | ForgejoActionRun[]>(
        context,
        `/api/v1/repos/${focused}/actions/runs?limit=1`,
        {},
        true
      );
      const runs = Array.isArray(actionsData) ? actionsData : actionsData?.workflow_runs || [];
      if (runs.length > 0) {
        const latest = runs[0];
        const key = `${focused}:${latest.id}`;
        const currentState = latest.conclusion || latest.status || '';
        const prevState = lastCiConclusions.get(key);

        if (prevState && prevState !== currentState && (currentState === 'success' || currentState === 'failure')) {
          const runTitle = latest.display_title || latest.title || `Run #${latest.id}`;
          const btn = await vscode.window.showInformationMessage(
            L.notifCiFinished(focused, runTitle, currentState),
            L.prOpenBrowser
          );
          if (btn === L.prOpenBrowser && latest.html_url) {
            await vscode.env.openExternal(vscode.Uri.parse(latest.html_url));
          }
          provider.refresh();
        }
        lastCiConclusions.set(key, currentState);
      }
    }
  };

  const restartPoller = () => {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = undefined;
    }
    const sec = vscode.workspace.getConfiguration('orhun').get<number>('pollIntervalSeconds', 60);
    if (sec && sec > 0) {
      void pollServerActivity();
      pollTimer = setInterval(() => {
        void pollServerActivity();
      }, Math.max(15, sec) * 1000);
    }
  };

  restartPoller();
  context.subscriptions.push({
    dispose: () => {
      if (pollTimer) {
        clearInterval(pollTimer);
      }
    }
  });

  let pendingOAuth: PendingOAuthState | null = null;

  const uriHandler = vscode.window.registerUriHandler({
    async handleUri(uri: vscode.Uri) {
      if (uri.path !== '/auth') {
        return;
      }

      const L = t();
      const params = new URLSearchParams(uri.query);
      const code = params.get('code');
      const returnedState = params.get('state');
      const errorParam = params.get('error');

      if (errorParam) {
        vscode.window.showErrorMessage(L.oauthDenied(errorParam));
        pendingOAuth = null;
        return;
      }

      if (!pendingOAuth || !code || returnedState !== pendingOAuth.state) {
        vscode.window.showErrorMessage(L.invalidOauthState);
        pendingOAuth = null;
        return;
      }

      const current = pendingOAuth;
      pendingOAuth = null;

      try {
        const body = new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: current.redirectUri,
          client_id: current.clientId,
          code_verifier: current.codeVerifier
        });

        if (current.clientSecret) {
          body.set('client_secret', current.clientSecret);
        }

        const tokenRes = await fetch(`${current.serverUrl}/login/oauth/access_token`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json'
          },
          body: body.toString()
        });

        const tokenData = (await tokenRes.json()) as {
          access_token?: string;
          refresh_token?: string;
          error_description?: string;
          error?: string;
        };

        if (!tokenRes.ok || !tokenData.access_token) {
          throw new Error(tokenData.error_description || tokenData.error || `HTTP ${tokenRes.status}`);
        }

        await context.secrets.store(TOKEN_SECRET_KEY, tokenData.access_token);
        if (tokenData.refresh_token) {
          await context.secrets.store(REFRESH_TOKEN_SECRET_KEY, tokenData.refresh_token);
        }

        vscode.window.showInformationMessage(L.oauthSuccess);
        provider.refresh();
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(L.oauthExchangeError(msg));
      }
    }
  });

  context.subscriptions.push(
    uriHandler,

    vscode.workspace.onDidChangeConfiguration((e) => {
      if (
        e.affectsConfiguration('orhun.language') ||
        e.affectsConfiguration('orhun.serverUrl') ||
        e.affectsConfiguration('orhun.focusedRepo')
      ) {
        provider.refresh();
      }
      if (e.affectsConfiguration('orhun.pollIntervalSeconds')) {
        restartPoller();
      }
    }),

    vscode.commands.registerCommand('orhun.oauthLogin', async () => {
      const L = t();
      const serverUrl = getServerUrl();
      const config = vscode.workspace.getConfiguration('orhun');
      let clientId = config.get<string>('oauthClientId', 'ed5cbf30-4835-487f-971b-32b004aff5b9').trim();
      const clientSecret = config.get<string>('oauthClientSecret', '').trim();

      if (!clientId) {
        const entered = await vscode.window.showInputBox({
          title: L.clientIdTitle,
          prompt: L.clientIdPrompt(serverUrl),
          ignoreFocusOut: true
        });
        if (!entered) {
          return;
        }
        clientId = entered.trim();
        await config.update('oauthClientId', clientId, vscode.ConfigurationTarget.Global);
      }

      const redirectUri = `${vscode.env.uriScheme}://erogluyusuf.orhun/auth`;
      const state = base64UrlEncode(crypto.randomBytes(16));
      const codeVerifier = base64UrlEncode(crypto.randomBytes(32));
      const codeChallenge = base64UrlEncode(crypto.createHash('sha256').update(codeVerifier).digest());

      pendingOAuth = {
        state,
        codeVerifier,
        redirectUri,
        clientId,
        clientSecret,
        serverUrl
      };

      const authUrl = new URL(`${serverUrl}/login/oauth/authorize`);
      authUrl.searchParams.set('client_id', clientId);
      authUrl.searchParams.set('redirect_uri', redirectUri);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('state', state);
      authUrl.searchParams.set('code_challenge', codeChallenge);
      authUrl.searchParams.set('code_challenge_method', 'S256');
      await vscode.env.openExternal(vscode.Uri.parse(authUrl.toString()));
    }),

    vscode.commands.registerCommand('orhun.login', async () => {
      const L = t();
      const serverUrl = getServerUrl();
      const clipboardText = (await vscode.env.clipboard.readText()).trim();
      const prefill = /^[a-f0-9]{30,64}$/i.test(clipboardText) ? clipboardText : '';

      const token = await vscode.window.showInputBox({
        title: L.tokenInputTitle(serverUrl),
        prompt: L.tokenInputPrompt,
        value: prefill,
        password: true,
        ignoreFocusOut: true
      });

      if (!token) {
        return;
      }

      await context.secrets.store(TOKEN_SECRET_KEY, token.trim());
      vscode.window.showInformationMessage(L.tokenSaved);
      provider.refresh();
    }),

    vscode.commands.registerCommand('orhun.logout', async () => {
      const L = t();
      await context.secrets.delete(TOKEN_SECRET_KEY);
      await context.secrets.delete(REFRESH_TOKEN_SECRET_KEY);
      vscode.window.showInformationMessage(L.loggedOut);
      provider.refresh();
    }),

    vscode.commands.registerCommand('orhun.refresh', () => provider.refresh()),

    vscode.commands.registerCommand('orhun.openSettings', () => {
      vscode.commands.executeCommand('workbench.action.openSettings', 'orhun.');
    }),

    vscode.commands.registerCommand('orhun.openUrl', async (url?: string) => {
      if (url) {
        await vscode.env.openExternal(vscode.Uri.parse(url));
      }
    }),

    vscode.commands.registerCommand(
      'orhun.openInBrowser',
      async (item?: RepoTreeItem | LeafLinkTreeItem | BranchTreeItem | PullRequestTreeItem | CommitTreeItem) => {
        if (item instanceof RepoTreeItem && item.repo.html_url) {
          await vscode.env.openExternal(vscode.Uri.parse(item.repo.html_url));
        } else if (item instanceof LeafLinkTreeItem && item.htmlUrl) {
          await vscode.env.openExternal(vscode.Uri.parse(item.htmlUrl));
        } else if (item instanceof BranchTreeItem && item.htmlUrl) {
          await vscode.env.openExternal(vscode.Uri.parse(item.htmlUrl));
        } else if (item instanceof PullRequestTreeItem && item.htmlUrl) {
          await vscode.env.openExternal(vscode.Uri.parse(item.htmlUrl));
        } else if (item instanceof CommitTreeItem && item.htmlUrl) {
          await vscode.env.openExternal(vscode.Uri.parse(item.htmlUrl));
        }
      }
    ),

    vscode.commands.registerCommand('orhun.copyCloneUrl', async (item?: RepoTreeItem) => {
      if (!item?.repo?.clone_url) {
        return;
      }
      await vscode.env.clipboard.writeText(item.repo.clone_url);
      vscode.window.showInformationMessage(t().copiedCloneUrl(item.repo.clone_url));
    }),

    vscode.commands.registerCommand('orhun.cloneRepo', async (item?: RepoTreeItem) => {
      if (item?.repo) {
        await cloneRepository(context, item.repo);
      }
    }),

    // Uzakta Yeni Dal (Branch) Oluşturma
    vscode.commands.registerCommand('orhun.createRemoteBranch', async (item?: RepoTreeItem | CategoryTreeItem) => {
      const L = t();
      let targetRepoFullName = item?.repo?.full_name || getFocusedRepo();
      let defaultBranch = item?.repo?.default_branch || 'main';

      if (!targetRepoFullName) {
        const repos = provider.getCachedRepos();
        const pickedRepo = await vscode.window.showQuickPick(
          repos.map((r) => ({ label: r.name, description: r.full_name, repo: r })),
          { placeHolder: L.searchRepoPlaceholder }
        );
        if (!pickedRepo) {
          return;
        }
        targetRepoFullName = pickedRepo.repo.full_name;
        defaultBranch = pickedRepo.repo.default_branch || 'main';
      }

      const branches = await apiRequest<ForgejoBranch[]>(
        context,
        `/api/v1/repos/${targetRepoFullName}/branches`
      );
      if (!branches || branches.length === 0) {
        return;
      }

      branches.sort((a, b) => (a.name === defaultBranch ? -1 : b.name === defaultBranch ? 1 : 0));

      const sourcePick = await vscode.window.showQuickPick(
        branches.map((b) => ({
          label: `$(git-branch) ${b.name}`,
          description: b.commit?.id?.slice(0, 7) || '',
          branchName: b.name
        })),
        { placeHolder: L.branchSelectSource(targetRepoFullName) }
      );
      if (!sourcePick) {
        return;
      }

      const newBranchName = await vscode.window.showInputBox({
        prompt: L.branchNewNamePrompt(sourcePick.branchName),
        value: 'feature/',
        ignoreFocusOut: true
      });
      if (!newBranchName || !newBranchName.trim() || newBranchName.endsWith('/')) {
        return;
      }

      const created = await apiRequest<ForgejoBranch>(
        context,
        `/api/v1/repos/${targetRepoFullName}/branches`,
        {
          method: 'POST',
          body: JSON.stringify({
            new_branch_name: newBranchName.trim(),
            old_branch_name: sourcePick.branchName
          })
        }
      );

      if (created) {
        provider.refresh();
        vscode.window.showInformationMessage(L.branchCreatedSuccess(newBranchName.trim()));
      }
    }),

    // PR Oluşturma
    vscode.commands.registerCommand('orhun.createPullRequest', async (item?: RepoTreeItem | CategoryTreeItem) => {
      const L = t();
      let targetRepoFullName = item?.repo?.full_name || getFocusedRepo();
      let defaultBranch = item?.repo?.default_branch || 'main';

      if (!targetRepoFullName) {
        const repos = provider.getCachedRepos();
        const pickedRepo = await vscode.window.showQuickPick(
          repos.map((r) => ({ label: r.name, description: r.full_name, repo: r })),
          { placeHolder: L.searchRepoPlaceholder }
        );
        if (!pickedRepo) {
          return;
        }
        targetRepoFullName = pickedRepo.repo.full_name;
        defaultBranch = pickedRepo.repo.default_branch || 'main';
      }

      const branches = await apiRequest<ForgejoBranch[]>(
        context,
        `/api/v1/repos/${targetRepoFullName}/branches`
      );
      if (!branches || branches.length < 2) {
        vscode.window.showWarningMessage(L.prNeedTwoBranches);
        return;
      }

      const headPick = await vscode.window.showQuickPick(
        branches.map((b) => ({
          label: `$(git-branch) ${b.name}`,
          description: b.commit?.id?.slice(0, 7) || '',
          branchName: b.name
        })),
        { placeHolder: L.prSelectHead(targetRepoFullName) }
      );
      if (!headPick) {
        return;
      }

      const baseCandidates = branches.filter((b) => b.name !== headPick.branchName);
      baseCandidates.sort((a, b) => (a.name === defaultBranch ? -1 : b.name === defaultBranch ? 1 : 0));

      const basePick = await vscode.window.showQuickPick(
        baseCandidates.map((b) => ({
          label: `$(git-branch) ${b.name}`,
          description: b.name === defaultBranch ? 'default' : '',
          branchName: b.name
        })),
        { placeHolder: L.prSelectBase(headPick.branchName) }
      );
      if (!basePick) {
        return;
      }

      const title = await vscode.window.showInputBox({
        prompt: L.prTitlePrompt,
        value: `Merge ${headPick.branchName} into ${basePick.branchName}`,
        ignoreFocusOut: true
      });
      if (!title) {
        return;
      }

      const body =
        (await vscode.window.showInputBox({
          prompt: L.prBodyPrompt,
          ignoreFocusOut: true
        })) || '';

      const createdPr = await apiRequest<ForgejoPullRequest>(
        context,
        `/api/v1/repos/${targetRepoFullName}/pulls`,
        {
          method: 'POST',
          body: JSON.stringify({
            title: title.trim(),
            body: body.trim(),
            head: headPick.branchName,
            base: basePick.branchName
          })
        }
      );

      if (createdPr) {
        provider.refresh();
        const openBtn = await vscode.window.showInformationMessage(
          L.prCreated(createdPr.number),
          L.prOpenBrowser
        );
        if (openBtn === L.prOpenBrowser && createdPr.html_url) {
          await vscode.env.openExternal(vscode.Uri.parse(createdPr.html_url));
        }
      }
    }),

    // PR Birleştirme (Merge / Squash / Rebase)
    vscode.commands.registerCommand('orhun.mergePullRequest', async (item?: PullRequestTreeItem) => {
      if (!item?.pr || !item?.repo) {
        return;
      }
      const L = t();
      const methodPick = await vscode.window.showQuickPick(
        [
          { label: L.prMergeNormal, Do: 'merge' as const },
          { label: L.prMergeSquash, Do: 'squash' as const },
          { label: L.prMergeRebase, Do: 'rebase' as const }
        ],
        { placeHolder: L.prMergeMethodPlaceholder(item.pr.number, item.pr.title) }
      );
      if (!methodPick) {
        return;
      }

      const merged = await apiRequest(
        context,
        `/api/v1/repos/${item.repo.full_name}/pulls/${item.pr.number}/merge`,
        {
          method: 'POST',
          body: JSON.stringify({
            Do: methodPick.Do,
            MergeTitleField: `${item.pr.title} (#${item.pr.number})`
          })
        }
      );

      if (merged !== null) {
        provider.refresh();
        vscode.window.showInformationMessage(L.prMergedSuccess(item.pr.number));
      }
    }),

    // PR Kapatma
    vscode.commands.registerCommand('orhun.closePullRequest', async (item?: PullRequestTreeItem) => {
      if (!item?.pr || !item?.repo) {
        return;
      }
      const L = t();
      const confirm = await vscode.window.showWarningMessage(
        L.prConfirmClose(item.pr.number, item.pr.title),
        { modal: true },
        L.prCloseBtn
      );
      if (confirm !== L.prCloseBtn) {
        return;
      }

      const closed = await apiRequest(
        context,
        `/api/v1/repos/${item.repo.full_name}/pulls/${item.pr.number}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ state: 'closed' })
        }
      );

      if (closed) {
        provider.refresh();
        vscode.window.showInformationMessage(L.prClosedSuccess(item.pr.number));
      }
    }),

    // Bulutta Yeni Dosya veya Hazır Şablon Oluşturma
    vscode.commands.registerCommand('orhun.createRemoteFile', async (item?: BranchTreeItem | RemoteDirTreeItem) => {
      if (!item) {
        return;
      }
      const L = t();
      const repoFull = item.repo.full_name;
      const branch = item instanceof BranchTreeItem ? item.branch.name : item.branchName;
      const basePath = item instanceof RemoteDirTreeItem ? `${item.entry.path}/` : '';

      const tplPick = await vscode.window.showQuickPick(
        [
          { label: L.tplBlankFile, detail: L.tplBlankDetail, defaultPath: basePath, content: '' },
          { label: L.tplGitignore, detail: L.tplGitignoreDetail, defaultPath: '.gitignore', content: TEMPLATE_GITIGNORE },
          { label: L.tplForgejoCi, detail: L.tplForgejoCiDetail, defaultPath: '.forgejo/workflows/build.yml', content: TEMPLATE_FORGEJO_CI }
        ],
        { placeHolder: L.templatePlaceholder }
      );
      if (!tplPick) {
        return;
      }

      const relPath = await vscode.window.showInputBox({
        prompt: L.newRemoteFilePrompt,
        value: tplPick.defaultPath,
        ignoreFocusOut: true
      });
      if (!relPath || !relPath.trim() || relPath.endsWith('/')) {
        return;
      }

      const fileUri = vscode.Uri.parse(
        `orhun-remote:///${repoFull}/${encodeURIComponent(branch)}/${relPath.trim().replace(/^\/+/, '')}`
      );
      const bytes = Buffer.from(tplPick.content, 'utf8');
      await remoteFs.writeFile(fileUri, bytes, { create: true, overwrite: false });
      await vscode.commands.executeCommand('vscode.open', fileUri);
    }),

    vscode.commands.registerCommand('orhun.deleteRemoteFile', async (item?: RemoteFileTreeItem) => {
      if (!item?.fileUri) {
        return;
      }
      const L = t();
      const confirm = await vscode.window.showWarningMessage(
        L.confirmDeleteRemote(item.entry.path),
        { modal: true },
        L.deleteBtn
      );
      if (confirm === L.deleteBtn) {
        await remoteFs.delete(item.fileUri);
        vscode.window.showInformationMessage(L.remoteDeleted(item.entry.path));
      }
    }),

    vscode.commands.registerCommand('orhun.focusSingleRepo', async (item?: RepoTreeItem) => {
      const L = t();
      const config = vscode.workspace.getConfiguration('orhun');

      if (item?.repo?.full_name) {
        await config.update('focusedRepo', item.repo.full_name, vscode.ConfigurationTarget.Global);
        vscode.window.showInformationMessage(L.focusedOnRepo(item.repo.full_name));
        provider.refresh();
        return;
      }

      const cached = provider.getCachedRepos();
      const quickItems: Array<{ label: string; description?: string; action: 'all' | 'manual' | 'repo'; fullName?: string }> = [];

      if (getFocusedRepo()) {
        quickItems.push({ label: L.showAllReposItem, action: 'all' });
      }
      quickItems.push({ label: L.enterManualRepo, action: 'manual' });

      for (const r of cached) {
        quickItems.push({
          label: `${r.private ? '$(lock)' : '$(repo)'} ${r.name}`,
          description: r.full_name,
          action: 'repo',
          fullName: r.full_name
        });
      }

      const picked = await vscode.window.showQuickPick(quickItems, {
        placeHolder: L.focusRepoPlaceholder
      });
      if (!picked) {
        return;
      }

      if (picked.action === 'all') {
        await config.update('focusedRepo', '', vscode.ConfigurationTarget.Global);
        vscode.window.showInformationMessage(L.showingAllRepos);
        provider.refresh();
        return;
      }

      let targetFullName = picked.fullName || '';
      if (picked.action === 'manual') {
        const entered = await vscode.window.showInputBox({
          prompt: L.manualRepoPrompt,
          value: getFocusedRepo(),
          ignoreFocusOut: true
        });
        if (!entered) {
          return;
        }
        targetFullName = entered.trim();
      }

      if (targetFullName) {
        await config.update('focusedRepo', targetFullName, vscode.ConfigurationTarget.Global);
        vscode.window.showInformationMessage(L.focusedOnRepo(targetFullName));
        provider.refresh();
      }
    }),

    vscode.commands.registerCommand('orhun.clearFocusedRepo', async () => {
      const config = vscode.workspace.getConfiguration('orhun');
      await config.update('focusedRepo', '', vscode.ConfigurationTarget.Global);
      vscode.window.showInformationMessage(t().showingAllRepos);
      provider.refresh();
    }),

    vscode.commands.registerCommand('orhun.searchRepos', async () => {
      const L = t();
      let repos = provider.getCachedRepos();
      if (repos.length === 0) {
        repos = (await apiRequest<ForgejoRepo[]>(context, '/api/v1/user/repos?limit=100&sort=updated')) || [];
      }
      const items: Array<{
        label: string;
        description?: string;
        detail?: string;
        isRootAll?: boolean;
        repo?: ForgejoRepo;
      }> = [
        {
          label: L.allReposRootLabel,
          description: '/',
          detail: L.allReposRootDetail,
          isRootAll: true
        },
        ...repos.map((r) => ({
          label: `${r.private ? '$(lock)' : '$(repo)'} ${r.name}`,
          description: r.full_name,
          detail: r.description || L.noDescription,
          repo: r
        }))
      ];

      const picked = await vscode.window.showQuickPick(items, {
        placeHolder: L.searchRepoPlaceholder
      });
      if (!picked) {
        return;
      }
      if (picked.isRootAll) {
        const config = vscode.workspace.getConfiguration('orhun');
        await config.update('focusedRepo', '', vscode.ConfigurationTarget.Global);
        vscode.window.showInformationMessage(L.showingAllRepos);
        provider.refresh();
        return;
      }
      if (!picked.repo) {
        return;
      }

      const action = await vscode.window.showQuickPick(
        [
          { label: L.actionFocusCloud, id: 'cloud' as const },
          { label: L.actionCloneLocal, id: 'clone' as const },
          { label: L.actionOpenBrowser, id: 'browser' as const }
        ],
        { placeHolder: L.searchActionPlaceholder(picked.repo.full_name) }
      );

      if (!action) {
        return;
      }
      if (action.id === 'cloud') {
        const config = vscode.workspace.getConfiguration('orhun');
        await config.update('focusedRepo', picked.repo.full_name, vscode.ConfigurationTarget.Global);
        vscode.window.showInformationMessage(L.focusedOnRepo(picked.repo.full_name));
        provider.refresh();
      } else if (action.id === 'clone') {
        await cloneRepository(context, picked.repo);
      } else if (action.id === 'browser') {
        await vscode.env.openExternal(vscode.Uri.parse(picked.repo.html_url));
      }
    }),

    vscode.commands.registerCommand('orhun.createRepo', async () => {
      const L = t();
      const name = await vscode.window.showInputBox({
        title: L.createRepoTitle,
        prompt: L.createRepoNamePrompt,
        ignoreFocusOut: true
      });
      if (!name) {
        return;
      }

      const description =
        (await vscode.window.showInputBox({
          title: L.createRepoTitle,
          prompt: L.createRepoDescPrompt,
          ignoreFocusOut: true
        })) || '';

      const vis = await vscode.window.showQuickPick(
        [
          { label: `$(lock) ${L.visibilityPrivate}`, isPrivate: true },
          { label: `$(globe) ${L.visibilityPublic}`, isPrivate: false }
        ],
        { placeHolder: L.visibilityPlaceholder }
      );
      if (!vis) {
        return;
      }

      const created = await apiRequest<ForgejoRepo>(context, '/api/v1/user/repos', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim(),
          private: vis.isPrivate,
          auto_init: true
        })
      });

      if (created) {
        provider.refresh();
        const choice = await vscode.window.showInformationMessage(
          L.repoCreated(created.name),
          L.focusCloudEdit,
          L.yesClone,
          L.noThanks
        );
        if (choice === L.focusCloudEdit) {
          const config = vscode.workspace.getConfiguration('orhun');
          await config.update('focusedRepo', created.full_name, vscode.ConfigurationTarget.Global);
          provider.refresh();
        } else if (choice === L.yesClone) {
          await cloneRepository(context, created);
        }
      }
    }),

    vscode.commands.registerCommand('orhun.publishWorkspace', async () => {
      const L = t();
      const folder = vscode.workspace.workspaceFolders?.[0];
      if (!folder) {
        vscode.window.showWarningMessage(L.noWorkspaceOpen);
        return;
      }

      const folderPath = folder.uri.fsPath;
      const defaultName = path.basename(folderPath);
      const name = await vscode.window.showInputBox({
        title: L.createRepoTitle,
        prompt: L.createRepoNamePrompt,
        value: defaultName,
        ignoreFocusOut: true
      });
      if (!name) {
        return;
      }

      const vis = await vscode.window.showQuickPick(
        [
          { label: `$(lock) ${L.visibilityPrivate}`, isPrivate: true },
          { label: `$(globe) ${L.visibilityPublic}`, isPrivate: false }
        ],
        { placeHolder: L.visibilityPlaceholder }
      );
      if (!vis) {
        return;
      }

      const created = await apiRequest<ForgejoRepo>(context, '/api/v1/user/repos', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          private: vis.isPrivate,
          auto_init: false
        })
      });

      if (!created) {
        return;
      }

      const token = await context.secrets.get(TOKEN_SECRET_KEY);
      const authHeader = token
        ? `Authorization: Basic ${Buffer.from(`oauth2:${token}`).toString('base64')}`
        : '';

      try {
        if (!fs.existsSync(path.join(folderPath, '.git'))) {
          await execGit(['init', '-b', 'main'], folderPath);
        }
        await execGit(['add', '.'], folderPath);
        try {
          await execGit(['commit', '-m', 'Initial commit via Orhun'], folderPath);
        } catch {
          // Zaten commit varsa devam et
        }
        try {
          await execGit(['remote', 'remove', 'origin'], folderPath);
        } catch {
          // origin yoksa devam et
        }
        await execGit(['remote', 'add', 'origin', created.clone_url], folderPath);
        if (token) {
          await configureRepoCredentialHelper(folderPath, getServerUrl(), token);
        }
        if (authHeader) {
          await execGit(['-c', `http.extraHeader=${authHeader}`, 'push', '-u', 'origin', 'HEAD'], folderPath);
        } else {
          await execGit(['push', '-u', 'origin', 'HEAD'], folderPath);
        }

        provider.refresh();
        vscode.window.showInformationMessage(L.publishSuccess(created.html_url));
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(L.cloneError(msg));
      }
    }),

    vscode.commands.registerCommand('orhun.createIssue', async (item?: RepoTreeItem) => {
      if (!item?.repo) {
        return;
      }
      const L = t();
      const title = await vscode.window.showInputBox({
        title: L.createIssueTitle(item.repo.name),
        prompt: L.issueTitlePrompt,
        ignoreFocusOut: true
      });
      if (!title) {
        return;
      }
      const body =
        (await vscode.window.showInputBox({
          title: L.createIssueTitle(item.repo.name),
          prompt: L.issueBodyPrompt,
          ignoreFocusOut: true
        })) || '';

      const created = await apiRequest<{ number: number }>(
        context,
        `/api/v1/repos/${item.repo.full_name}/issues`,
        {
          method: 'POST',
          body: JSON.stringify({ title: title.trim(), body: body.trim() })
        }
      );
      if (created) {
        provider.refresh();
        vscode.window.showInformationMessage(L.issueCreated(created.number));
      }
    }),

    vscode.commands.registerCommand('orhun.createGist', async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor || editor.selection.isEmpty) {
        return;
      }
      const L = t();
      const code = editor.document.getText(editor.selection);
      const fileName = path.basename(editor.document.fileName) || 'snippet.txt';
      const title = await vscode.window.showInputBox({
        prompt: L.snippetTitle,
        value: fileName,
        ignoreFocusOut: true
      });
      if (!title) {
        return;
      }

      const created = await apiRequest<ForgejoRepo>(context, '/api/v1/user/repos', {
        method: 'POST',
        body: JSON.stringify({
          name: `snippet-${Date.now()}`,
          description: title.trim(),
          private: true,
          auto_init: true
        })
      });

      if (created) {
        const encoded = Buffer.from(code, 'utf8').toString('base64');
        await apiRequest(context, `/api/v1/repos/${created.full_name}/contents/${encodeURIComponent(fileName)}`, {
          method: 'POST',
          body: JSON.stringify({
            content: encoded,
            message: `Add ${fileName}`
          })
        });
        await vscode.env.clipboard.writeText(`${created.html_url}/src/branch/main/${encodeURIComponent(fileName)}`);
        provider.refresh();
        vscode.window.showInformationMessage(L.snippetCreated);
      }
    })
  );
}

export function deactivate() {}
