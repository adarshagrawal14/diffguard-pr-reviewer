import { Webhooks } from '@octokit/webhooks'
import mongoose from 'mongoose'
import { App } from 'octokit'
import { createApp } from './app.js'
import { GitHubOAuth } from './auth/github.js'
import { loadConfig } from './config.js'
import { githubClient } from './github/client.js'
import { registerHandlers } from './github/webhooks.js'
import { consoleLogger as log } from './log.js'
import { JobQueue } from './queue.js'
import { GeminiReviewer } from './review/gemini.js'
import { connectMongo, MongoReviewStore } from './store/mongo.js'

async function main() {
  const config = loadConfig()

  await connectMongo(config.MONGO_URI)
  log.info('connected to MongoDB')

  const githubApp = new App({
    appId: config.GITHUB_APP_ID,
    privateKey: config.privateKeyPem,
    webhooks: { secret: config.GITHUB_WEBHOOK_SECRET },
  })
  const webhooks = new Webhooks({ secret: config.GITHUB_WEBHOOK_SECRET })
  const queue = new JobQueue(config.REVIEW_CONCURRENCY, log)
  const store = new MongoReviewStore()

  const llm = new GeminiReviewer(config.GEMINI_API_KEY, config.GEMINI_MODEL)

  registerHandlers(webhooks, {
    getGitHub: async (installationId) => githubClient(await githubApp.getInstallationOctokit(installationId)),
    review: {
      llm,
      store,
      log,
      maxDiffChars: config.MAX_DIFF_CHARS,
      allowedAuthors: config.ALLOWED_AUTHORS,
      requireLabel: config.REQUIRE_LABEL,
    },
    queue,
    log,
    requireLabel: config.REQUIRE_LABEL,
  })

  const auth = new GitHubOAuth({
    clientId: config.GITHUB_CLIENT_ID,
    clientSecret: config.GITHUB_CLIENT_SECRET,
    appUrl: config.APP_URL,
  })
  const app = createApp({
    webhooks,
    store,
    auth,
    sessionSecret: config.SESSION_SECRET,
    log,
    llm,
    aiMeta: {
      provider: 'gemini',
      maxDiffChars: config.MAX_DIFF_CHARS,
      reviewConcurrency: config.REVIEW_CONCURRENCY,
    },
    staticDir: process.env['STATIC_DIR'],
  })
  const server = app.listen(config.PORT, () => log.info('listening', { port: config.PORT }))

  const shutdown = async (signal: string) => {
    log.info('shutting down', { signal, pendingReviews: queue.pending })
    server.close()
    // Give running reviews a chance to finish before the process exits.
    await Promise.race([queue.onIdle(), new Promise((resolve) => setTimeout(resolve, 30_000))])
    await mongoose.disconnect()
    process.exit(0)
  }
  process.on('SIGTERM', () => void shutdown('SIGTERM'))
  process.on('SIGINT', () => void shutdown('SIGINT'))
}

main().catch((e) => {
  log.error('fatal startup error', { error: e instanceof Error ? e.message : String(e) })
  process.exit(1)
})
