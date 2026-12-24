import type { SessionUser } from './session.js'

export interface GitHubOAuthOptions {
  clientId: string
  clientSecret: string
  /** Public base URL of the dashboard (used for the OAuth callback and redirect). */
  appUrl: string
  /** Custom fetch implementation for tests. */
  fetch?: typeof fetch
}

export interface AuthProvider {
  readonly appUrl: string
  readonly callbackPath: string
  /** Optional shortcut for demo mode: returns a user directly without redirecting to GitHub. */
  demoUser?: SessionUser
  authorizationUrl(state: string): string
  exchangeCodeForUser(code: string): Promise<SessionUser>
}

const AUTHORIZE_URL = 'https://github.com/login/oauth/authorize'
const TOKEN_URL = 'https://github.com/login/oauth/access_token'
const USER_URL = 'https://api.github.com/user'

/** GitHub OAuth handler for connecting a user's GitHub account to the dashboard. */
export class GitHubOAuth implements AuthProvider {
  readonly appUrl: string
  readonly callbackPath = '/api/auth/github/callback'
  demoUser?: SessionUser
  private readonly fetchImpl: typeof fetch

  constructor(private readonly opts: GitHubOAuthOptions) {
    this.appUrl = opts.appUrl.replace(/\/+$/, '')
    this.fetchImpl = opts.fetch ?? fetch
  }

  private redirectUri(): string {
    return `${this.appUrl}${this.callbackPath}`
  }

  authorizationUrl(state: string): string {
    const params = new URLSearchParams({
      client_id: this.opts.clientId,
      redirect_uri: this.redirectUri(),
      state,
    })
    return `${AUTHORIZE_URL}?${params}`
  }

  async exchangeCodeForUser(code: string): Promise<SessionUser> {
    const tokenRes = await this.fetchImpl(TOKEN_URL, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        client_id: this.opts.clientId,
        client_secret: this.opts.clientSecret,
        code,
        redirect_uri: this.redirectUri(),
      }),
    })
    if (!tokenRes.ok) {
      throw new Error(`GitHub token exchange failed (${tokenRes.status})`)
    }
    const tokenData = (await tokenRes.json()) as { access_token?: string; error?: string; error_description?: string }
    if (!tokenData.access_token) {
      throw new Error(tokenData.error_description ?? tokenData.error ?? 'Missing GitHub access token')
    }

    const userRes = await this.fetchImpl(USER_URL, {
      headers: {
        authorization: `Bearer ${tokenData.access_token}`,
        accept: 'application/vnd.github+json',
        'user-agent': 'pr-reviewer',
      },
    })
    if (!userRes.ok) {
      throw new Error(`GitHub user lookup failed (${userRes.status})`)
    }
    const userData = (await userRes.json()) as {
      login?: string
      name?: string | null
      avatar_url?: string
      html_url?: string
    }
    if (!userData.login) {
      throw new Error('GitHub user response missing login')
    }

    return {
      login: userData.login,
      name: userData.name || userData.login,
      avatarUrl: userData.avatar_url ?? '',
      profileUrl: userData.html_url ?? `https://github.com/${userData.login}`,
    }
  }
}
