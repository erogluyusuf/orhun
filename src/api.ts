import * as vscode from 'vscode';
import { t } from './i18n';

export const TOKEN_SECRET_KEY = 'orhun.accessToken';
export const REFRESH_TOKEN_SECRET_KEY = 'orhun.refreshToken';

export interface ForgejoRepo {
  id: number;
  name: string;
  full_name: string;
  description: string;
  private: boolean;
  clone_url: string;
  html_url: string;
  updated_at: string;
  default_branch: string;
  stars_count: number;
  open_issues_count: number;
}

export interface ForgejoIssue {
  number: number;
  title: string;
  state: string;
  html_url: string;
  pull_request?: unknown;
}

export interface ForgejoPullRequest {
  number: number;
  title: string;
  state: string;
  html_url: string;
  head: {
    ref: string;
    sha: string;
  };
  base: {
    ref: string;
    sha: string;
  };
}

export interface ForgejoChangedFile {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  changes: number;
}

export interface ForgejoCommitItem {
  sha: string;
  html_url: string;
  commit: {
    message: string;
    author: {
      name: string;
      date: string;
    };
  };
  parents?: Array<{ sha: string }>;
  files?: Array<{
    filename: string;
    status?: string;
  }>;
}

export interface ForgejoBranch {
  name: string;
  commit: { id: string; message: string };
}

export interface ForgejoContentEntry {
  name: string;
  path: string;
  sha: string;
  type: 'file' | 'dir' | 'submodule' | 'symlink';
  size: number;
  html_url: string;
  content?: string;
  encoding?: string;
}

export interface ForgejoActionRun {
  id: number;
  title?: string;
  display_title?: string;
  status: string;
  conclusion?: string;
  html_url?: string;
  head_branch?: string;
}

export interface ForgejoNotification {
  id: number;
  unread: boolean;
  updated_at: string;
  repository: {
    full_name: string;
  };
  subject: {
    title: string;
    type: string;
    html_url?: string;
  };
}

export function getServerUrl(): string {
  const config = vscode.workspace.getConfiguration('orhun');
  const raw = config.get<string>('serverUrl', 'https://git.globipedi.com').trim();
  return raw.replace(/\/+$/, '') || 'https://git.globipedi.com';
}

export function getFocusedRepo(): string {
  return vscode.workspace.getConfiguration('orhun').get<string>('focusedRepo', '').trim();
}

export async function refreshAccessToken(context: vscode.ExtensionContext): Promise<string | null> {
  const refreshToken = await context.secrets.get(REFRESH_TOKEN_SECRET_KEY);
  if (!refreshToken) {
    return null;
  }

  const serverUrl = getServerUrl();
  const config = vscode.workspace.getConfiguration('orhun');
  const clientId = config.get<string>('oauthClientId', '389c5b7d-6e50-4c0c-a18b-89465289c1e5').trim();
  const clientSecret = config.get<string>('oauthClientSecret', '').trim();

  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: clientId
  });
  if (clientSecret) {
    body.set('client_secret', clientSecret);
  }

  try {
    const res = await fetch(`${serverUrl}/login/oauth/access_token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json'
      },
      body: body.toString()
    });

    if (!res.ok) {
      return null;
    }

    const data = (await res.json()) as { access_token?: string; refresh_token?: string };
    if (!data.access_token) {
      return null;
    }

    await context.secrets.store(TOKEN_SECRET_KEY, data.access_token);
    if (data.refresh_token) {
      await context.secrets.store(REFRESH_TOKEN_SECRET_KEY, data.refresh_token);
    }
    return data.access_token;
  } catch {
    return null;
  }
}

export async function apiRequest<T>(
  context: vscode.ExtensionContext,
  endpoint: string,
  init: RequestInit = {},
  silent = false
): Promise<T | null> {
  const token = await context.secrets.get(TOKEN_SECRET_KEY);
  if (!token) {
    return null;
  }

  const L = t();
  const serverUrl = getServerUrl();
  const url = `${serverUrl}${endpoint}`;

  const doFetch = (authToken: string) =>
    fetch(url, {
      ...init,
      headers: {
        Authorization: `token ${authToken}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(init.headers || {})
      }
    });

  try {
    let response = await doFetch(token);

    if (response.status === 401) {
      const renewed = await refreshAccessToken(context);
      if (renewed) {
        response = await doFetch(renewed);
      } else {
        await context.secrets.delete(TOKEN_SECRET_KEY);
        await context.secrets.delete(REFRESH_TOKEN_SECRET_KEY);
        if (!silent) {
          vscode.window.showErrorMessage(L.sessionExpired);
        }
        return null;
      }
    }

    if (!response.ok) {
      if (!silent) {
        vscode.window.showErrorMessage(L.serverError(response.status));
      }
      return null;
    }

    if (response.status === 204) {
      return {} as T;
    }

    return (await response.json()) as T;
  } catch (err: unknown) {
    if (!silent) {
      const msg = err instanceof Error ? err.message : String(err);
      vscode.window.showErrorMessage(L.connectionFailed(serverUrl, msg));
    }
    return null;
  }
}
