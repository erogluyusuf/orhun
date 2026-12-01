import * as vscode from 'vscode';
import { apiRequest, ForgejoContentEntry } from './api';
import { t } from './i18n';

interface ParsedRemoteUri {
  owner: string;
  repo: string;
  branch: string;
  filePath: string;
}

function encodeBranchRef(branch: string): string {
  return Buffer.from(branch, 'utf8').toString('base64url');
}

function decodeBranchRef(encoded: string): string {
  try {
    return Buffer.from(encoded, 'base64url').toString('utf8');
  } catch {
    return decodeURIComponent(encoded);
  }
}

export function buildRemoteUri(repoFull: string, branch: string, filePath: string, query?: string): vscode.Uri {
  const cleanPath = filePath.replace(/^\/+/, '');
  return vscode.Uri.from({
    scheme: 'orhun-remote',
    path: `/${repoFull}/${encodeBranchRef(branch)}/${cleanPath}`,
    ...(query ? { query } : {})
  });
}

export function parseRemoteUri(uri: vscode.Uri): ParsedRemoteUri | null {
  // Format: orhun-remote:///{owner}/{repo}/{encodedBranch}/{filePath...}
  const parts = uri.path.replace(/^\/+/, '').split('/');
  if (parts.length < 3) {
    return null;
  }
  const [owner, repo, encodedBranch, ...fileParts] = parts;
  return {
    owner,
    repo,
    branch: decodeBranchRef(encodedBranch),
    filePath: fileParts.join('/')
  };
}

export class OrhunRemoteFileSystem implements vscode.FileSystemProvider {
  private _emitter = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
  readonly onDidChangeFile: vscode.Event<vscode.FileChangeEvent[]> = this._emitter.event;

  private shaCache = new Map<string, string>();
  private sizeCache = new Map<string, number>();

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly onTreeRefresh: () => void
  ) {}

  watch(): vscode.Disposable {
    return new vscode.Disposable(() => {});
  }

  async stat(uri: vscode.Uri): Promise<vscode.FileStat> {
    const parsed = parseRemoteUri(uri);
    if (!parsed || !parsed.filePath) {
      return {
        type: vscode.FileType.Directory,
        ctime: Date.now(),
        mtime: Date.now(),
        size: 0
      };
    }

    const encodedPath = parsed.filePath.split('/').map(encodeURIComponent).join('/');
    const data = await apiRequest<ForgejoContentEntry | ForgejoContentEntry[]>(
      this.context,
      `/api/v1/repos/${parsed.owner}/${parsed.repo}/contents/${encodedPath}?ref=${encodeURIComponent(parsed.branch)}`,
      {},
      true
    );

    if (!data) {
      throw vscode.FileSystemError.FileNotFound(uri);
    }

    if (Array.isArray(data)) {
      return {
        type: vscode.FileType.Directory,
        ctime: Date.now(),
        mtime: Date.now(),
        size: 0
      };
    }

    if (data.sha) {
      this.shaCache.set(uri.toString(), data.sha);
    }
    this.sizeCache.set(uri.toString(), data.size || 0);

    return {
      type: data.type === 'dir' ? vscode.FileType.Directory : vscode.FileType.File,
      ctime: Date.now(),
      mtime: Date.now(),
      size: data.size || 0
    };
  }

  async readDirectory(uri: vscode.Uri): Promise<[string, vscode.FileType][]> {
    const parsed = parseRemoteUri(uri);
    if (!parsed) {
      throw vscode.FileSystemError.FileNotFound(uri);
    }

    const encodedPath = parsed.filePath
      ? `/${parsed.filePath.split('/').map(encodeURIComponent).join('/')}`
      : '';
    const entries = await apiRequest<ForgejoContentEntry[]>(
      this.context,
      `/api/v1/repos/${parsed.owner}/${parsed.repo}/contents${encodedPath}?ref=${encodeURIComponent(parsed.branch)}`,
      {},
      true
    );

    if (!entries || !Array.isArray(entries)) {
      return [];
    }

    return entries.map((e) => [
      e.name,
      e.type === 'dir' ? vscode.FileType.Directory : vscode.FileType.File
    ]);
  }

  createDirectory(): void {
    throw vscode.FileSystemError.NoPermissions('Use New Remote File with folder/filename path.');
  }

  async readFile(uri: vscode.Uri): Promise<Uint8Array> {
    const parsed = parseRemoteUri(uri);
    if (!parsed || !parsed.filePath) {
      throw vscode.FileSystemError.FileNotFound(uri);
    }

    const encodedPath = parsed.filePath.split('/').map(encodeURIComponent).join('/');
    const data = await apiRequest<ForgejoContentEntry>(
      this.context,
      `/api/v1/repos/${parsed.owner}/${parsed.repo}/contents/${encodedPath}?ref=${encodeURIComponent(parsed.branch)}`,
      {},
      true
    );

    if (!data || Array.isArray(data)) {
      // Diff görünümlerinde base/head dalda olmayan dosyalar için boş içerik döndür
      if (uri.query === 'diff-fallback') {
        return new Uint8Array();
      }
      throw vscode.FileSystemError.FileNotFound(uri);
    }

    if (data.sha) {
      this.shaCache.set(uri.toString(), data.sha);
    }

    const rawBase64 = (data.content || '').replace(/\n/g, '');
    return Buffer.from(rawBase64, 'base64');
  }

  async writeFile(
    uri: vscode.Uri,
    content: Uint8Array,
    options: { create: boolean; overwrite: boolean }
  ): Promise<void> {
    const parsed = parseRemoteUri(uri);
    if (!parsed || !parsed.filePath) {
      throw vscode.FileSystemError.NoPermissions(uri);
    }

    const L = t();
    const encodedPath = parsed.filePath.split('/').map(encodeURIComponent).join('/');
    const endpoint = `/api/v1/repos/${parsed.owner}/${parsed.repo}/contents/${encodedPath}`;

    let existingSha = this.shaCache.get(uri.toString());
    if (!existingSha) {
      const current = await apiRequest<ForgejoContentEntry>(
        this.context,
        `${endpoint}?ref=${encodeURIComponent(parsed.branch)}`,
        {},
        true
      );
      if (current && !Array.isArray(current) && current.sha) {
        existingSha = current.sha;
      }
    }

    if (!existingSha && !options.create) {
      throw vscode.FileSystemError.FileNotFound(uri);
    }

    const askMsg = vscode.workspace.getConfiguration('orhun').get<boolean>('askCommitMessageOnSave', true);
    let commitMessage = existingSha ? `Update ${parsed.filePath} via Orhun` : `Create ${parsed.filePath} via Orhun`;

    if (askMsg) {
      const entered = await vscode.window.showInputBox({
        prompt: L.commitPrompt(parsed.filePath),
        value: commitMessage,
        ignoreFocusOut: true
      });
      if (entered === undefined) {
        throw vscode.FileSystemError.Unavailable('Save cancelled by user.');
      }
      if (entered.trim()) {
        commitMessage = entered.trim();
      }
    }

    const payload: Record<string, string> = {
      content: Buffer.from(content).toString('base64'),
      message: commitMessage,
      branch: parsed.branch
    };
    if (existingSha) {
      payload.sha = existingSha;
    }

    const result = await apiRequest<{ content?: { sha?: string } }>(this.context, endpoint, {
      method: existingSha ? 'PUT' : 'POST',
      body: JSON.stringify(payload)
    });

    if (!result) {
      throw vscode.FileSystemError.Unavailable(L.remoteSaveError(parsed.filePath));
    }

    if (result.content?.sha) {
      this.shaCache.set(uri.toString(), result.content.sha);
    }

    this._emitter.fire([{ type: vscode.FileChangeType.Changed, uri }]);
    this.onTreeRefresh();
    vscode.window.showInformationMessage(L.remoteSavedPushed(parsed.filePath, parsed.branch));
  }

  async delete(uri: vscode.Uri): Promise<void> {
    const parsed = parseRemoteUri(uri);
    if (!parsed || !parsed.filePath) {
      throw vscode.FileSystemError.NoPermissions(uri);
    }

    const encodedPath = parsed.filePath.split('/').map(encodeURIComponent).join('/');
    const endpoint = `/api/v1/repos/${parsed.owner}/${parsed.repo}/contents/${encodedPath}`;

    let sha = this.shaCache.get(uri.toString());
    if (!sha) {
      const current = await apiRequest<ForgejoContentEntry>(
        this.context,
        `${endpoint}?ref=${encodeURIComponent(parsed.branch)}`
      );
      sha = current?.sha;
    }
    if (!sha) {
      throw vscode.FileSystemError.FileNotFound(uri);
    }

    const res = await apiRequest(this.context, endpoint, {
      method: 'DELETE',
      body: JSON.stringify({
        sha,
        message: `Delete ${parsed.filePath} via Orhun`,
        branch: parsed.branch
      })
    });

    if (!res) {
      throw vscode.FileSystemError.Unavailable(uri);
    }

    this.shaCache.delete(uri.toString());
    this._emitter.fire([{ type: vscode.FileChangeType.Deleted, uri }]);
    this.onTreeRefresh();
  }

  rename(): void {
    throw vscode.FileSystemError.NoPermissions('Rename is not supported directly on remote provider.');
  }
}
