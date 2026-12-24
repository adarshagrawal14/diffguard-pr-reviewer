import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Request, Response } from 'express'

export interface SessionUser {
  login: string
  name: string
  avatarUrl: string
  profileUrl: string
}

interface SessionPayload {
  user: SessionUser
  exp: number
}

export const SESSION_COOKIE = 'pr_session'
export const OAUTH_STATE_COOKIE = 'pr_oauth_state'
const SESSION_MAX_AGE_S = 7 * 24 * 60 * 60

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB)
}

function hmac(data: string, secret: string): string {
  return createHmac('sha256', secret).update(data).digest('base64url')
}

export function signSession(user: SessionUser, secret: string, nowMs = Date.now()): string {
  const payload: SessionPayload = {
    user,
    exp: Math.floor(nowMs / 1000) + SESSION_MAX_AGE_S,
  }
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${encoded}.${hmac(encoded, secret)}`
}

export function verifySession(token: string | undefined, secret: string, nowMs = Date.now()): SessionUser | null {
  if (!token) return null
  const dot = token.indexOf('.')
  if (dot <= 0) return null
  const encoded = token.slice(0, dot)
  const sig = token.slice(dot + 1)
  if (!safeEqual(sig, hmac(encoded, secret))) return null

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload
    if (!payload.user?.login || typeof payload.exp !== 'number') return null
    if (payload.exp <= Math.floor(nowMs / 1000)) return null
    return payload.user
  } catch {
    return null
  }
}

export function verifyState(provided: string | undefined, stored: string | undefined): boolean {
  if (!provided || !stored) return false
  return safeEqual(provided, stored)
}

export function parseCookies(req: Request): Record<string, string> {
  const header = req.header('cookie')
  const cookies: Record<string, string> = {}
  if (!header) return cookies
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    const key = part.slice(0, eq).trim()
    const raw = part.slice(eq + 1).trim()
    try {
      cookies[key] = decodeURIComponent(raw)
    } catch {
      cookies[key] = raw
    }
  }
  return cookies
}

export interface CookieOptions {
  maxAgeSeconds?: number
  secure?: boolean
}

export function setCookie(res: Response, name: string, value: string, opts: CookieOptions = {}): void {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax']
  if (opts.maxAgeSeconds !== undefined) parts.push(`Max-Age=${opts.maxAgeSeconds}`)
  if (opts.secure) parts.push('Secure')
  res.append('Set-Cookie', parts.join('; '))
}

export function clearCookie(res: Response, name: string, opts: Pick<CookieOptions, 'secure'> = {}): void {
  setCookie(res, name, '', { maxAgeSeconds: 0, secure: opts.secure })
}

export { SESSION_MAX_AGE_S }
