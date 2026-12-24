import { describe, expect, it } from 'vitest'
import { GitHubOAuth } from '../src/auth/github.js'
import { signSession, verifySession, verifyState, type SessionUser } from '../src/auth/session.js'

const SECRET = 'test-session-secret-123456'
const user: SessionUser = {
  login: 'adarsh',
  name: 'Adarsh Agrawal',
  avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
  profileUrl: 'https://github.com/adarsh',
}

describe('session tokens', () => {
  it('signs and verifies a session token', () => {
    const token = signSession(user, SECRET, 1_000_000)
    expect(verifySession(token, SECRET, 1_000_000)).toEqual(user)
  })

  it('rejects missing, tampered, wrong-secret, malformed, and expired tokens', () => {
    const token = signSession(user, SECRET, 1_000_000)
    expect(verifySession(undefined, SECRET)).toBeNull()
    expect(verifySession('no-dot', SECRET)).toBeNull()
    expect(verifySession(token, 'different-secret-12345')).toBeNull()
    expect(verifySession(token.slice(0, -2) + 'xx', SECRET, 1_000_000)).toBeNull()
    expect(verifySession(token, SECRET, 1_000_000 + 8 * 24 * 60 * 60 * 1000)).toBeNull()
  })

  it('verifies OAuth state in constant time', () => {
    expect(verifyState('abc123', 'abc123')).toBe(true)
    expect(verifyState('abc123', 'abc124')).toBe(false)
    expect(verifyState(undefined, 'abc123')).toBe(false)
    expect(verifyState('abc123', '')).toBe(false)
  })
})

describe('GitHubOAuth', () => {
  it('builds the GitHub authorization URL with callback and state', () => {
    const oauth = new GitHubOAuth({ clientId: 'cid', clientSecret: 'csec', appUrl: 'http://localhost:5173/' })
    const url = new URL(oauth.authorizationUrl('state-xyz'))
    expect(url.origin + url.pathname).toBe('https://github.com/login/oauth/authorize')
    expect(url.searchParams.get('client_id')).toBe('cid')
    expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:5173/api/auth/github/callback')
    expect(url.searchParams.get('state')).toBe('state-xyz')
  })

  it('exchanges an OAuth code for a user profile', async () => {
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input)
      if (url.includes('oauth/access_token')) {
        return new Response(JSON.stringify({ access_token: 'gho_test' }), { status: 200 })
      }
      if (url.includes('api.github.com/user')) {
        return new Response(
          JSON.stringify({
            login: 'adarsh',
            name: null,
            avatar_url: 'https://avatars.githubusercontent.com/u/1',
            html_url: 'https://github.com/adarsh',
          }),
          { status: 200 },
        )
      }
      return new Response('not found', { status: 404 })
    }
    const oauth = new GitHubOAuth({
      clientId: 'cid',
      clientSecret: 'csec',
      appUrl: 'http://localhost:5173',
      fetch: fakeFetch,
    })
    expect(await oauth.exchangeCodeForUser('code-1')).toEqual({
      login: 'adarsh',
      name: 'adarsh',
      avatarUrl: 'https://avatars.githubusercontent.com/u/1',
      profileUrl: 'https://github.com/adarsh',
    })
  })

  it('throws clear errors when token exchange or user lookup fails', async () => {
    const badTokenFetch: typeof fetch = async () => new Response(JSON.stringify({ error: 'bad_verification_code' }))
    const a = new GitHubOAuth({
      clientId: 'c',
      clientSecret: 's',
      appUrl: 'http://localhost:5173',
      fetch: badTokenFetch,
    })
    await expect(a.exchangeCodeForUser('bad')).rejects.toThrow(/bad_verification_code/)

    const httpFailFetch: typeof fetch = async () => new Response('boom', { status: 500 })
    const b = new GitHubOAuth({
      clientId: 'c',
      clientSecret: 's',
      appUrl: 'http://localhost:5173',
      fetch: httpFailFetch,
    })
    await expect(b.exchangeCodeForUser('bad')).rejects.toThrow(/500/)

    const noLoginFetch: typeof fetch = async (input) =>
      String(input).includes('oauth/access_token')
        ? new Response(JSON.stringify({ access_token: 'gho_ok' }))
        : new Response(JSON.stringify({}))
    const c = new GitHubOAuth({
      clientId: 'c',
      clientSecret: 's',
      appUrl: 'http://localhost:5173',
      fetch: noLoginFetch,
    })
    await expect(c.exchangeCodeForUser('ok')).rejects.toThrow(/missing login/)
  })
})
