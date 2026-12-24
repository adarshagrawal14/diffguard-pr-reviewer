import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import App from './App'
import { authedApi, detail, emptyStats, mockApi, page, summary, stats, USER } from './test/fixtures'

beforeEach(() => {
  window.history.replaceState(null, '', '/')
})

describe('sign-in', () => {
  it('shows Connect with GitHub when not signed in', async () => {
    authedApi({ user: null })
    render(<App />)
    const link = await screen.findByRole('link', { name: 'Connect with GitHub' })
    expect(link).toHaveAttribute('href', '/api/auth/github/login')
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
  })

  it('shows an error message when GitHub OAuth returns auth_error', async () => {
    window.history.replaceState(null, '', '/?auth_error=cancelled')
    authedApi({ user: null })
    render(<App />)
    expect(await screen.findByText(/GitHub sign-in was cancelled/)).toBeInTheDocument()
  })

  it('reports when the server cannot be reached during session check', async () => {
    mockApi(() => ({ status: 500, body: {} }))
    render(<App />)
    expect(await screen.findByText(/Could not reach the server/)).toBeInTheDocument()
  })

  it('shows the connected GitHub account and signs out cleanly', async () => {
    const { calls } = authedApi()
    const user = userEvent.setup()
    render(<App />)

    expect(await screen.findByRole('heading', { name: 'Reviews per day' })).toBeInTheDocument()
    const profileLink = screen.getByRole('link', { name: `@${USER.login}` })
    expect(profileLink).toHaveAttribute('href', USER.profileUrl)

    await user.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(await screen.findByRole('link', { name: 'Connect with GitHub' })).toBeInTheDocument()
    expect(calls.some((c) => c.path === '/api/auth/logout' && c.method === 'POST')).toBe(true)
  })

  it('returns to the sign-in screen if a data call returns 401', async () => {
    mockApi((url) => {
      if (url.pathname === '/api/auth/me') return { body: { user: USER } }
      return { status: 401, body: { error: 'Unauthorized' } }
    })
    render(<App />)
    expect(await screen.findByRole('link', { name: 'Connect with GitHub' })).toBeInTheDocument()
  })
})

describe('overview', () => {
  it('shows the headline numbers and breakdowns', async () => {
    authedApi()
    render(<App />)

    const tiles = await screen.findByText('Comments posted')
    expect(tiles.closest('.tile')).toHaveTextContent('21')
    expect(screen.getByText('Average review time').closest('.tile')).toHaveTextContent('8.4 s')
    expect(screen.getByText('Model tokens').closest('.tile')).toHaveTextContent('56.5K')
    expect(screen.getByText('Failed reviews').closest('.tile')).toHaveTextContent('1')
    expect(screen.getByText('acme/widgets')).toBeInTheDocument()
    expect(screen.getByText('▲ Critical')).toBeInTheDocument()
  })

  it('hides the failed tile when nothing failed', async () => {
    authedApi({ stats: { ...stats, totals: { ...stats.totals, failed: 0 } } })
    render(<App />)
    await screen.findByText('Comments posted')
    expect(screen.queryByText('Failed reviews')).not.toBeInTheDocument()
  })

  it('explains what to do when there are no reviews yet', async () => {
    authedApi({ stats: emptyStats })
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'No reviews yet' })).toBeInTheDocument()
  })

  it('reports a load failure instead of showing a blank page', async () => {
    mockApi((url) => (url.pathname === '/api/auth/me' ? { body: { user: USER } } : { status: 500, body: {} }))
    render(<App />)
    expect(await screen.findByText(/Could not load statistics/)).toBeInTheDocument()
  })
})

describe('reviews list', () => {
  const openReviews = () => {
    window.location.hash = '#/reviews'
  }

  it('lists reviews with status, counts and a link to the detail page', async () => {
    openReviews()
    authedApi({
      reviews: () =>
        page([
          summary({ id: 'a', prTitle: 'Add host support', commentCount: 2 }),
          summary({
            id: 'b',
            prTitle: 'Fix cache race',
            status: 'skipped',
            skipReason: 'draft pull request',
            commentCount: 0,
          }),
        ]),
    })
    render(<App />)

    const link = await screen.findByRole('link', { name: 'Add host support' })
    expect(link).toHaveAttribute('href', '#/reviews/a')
    const row = link.closest('tr')!
    expect(within(row).getByText('Completed')).toBeInTheDocument()
    expect(within(row).getByText('acme/widgets #7 · adarsh')).toBeInTheDocument()
    expect(within(row).getByText('12 s')).toBeInTheDocument()

    const skipped = screen.getByRole('link', { name: 'Fix cache race' }).closest('tr')!
    expect(within(skipped).getByText('draft pull request')).toBeInTheDocument()
  })

  it('sends filters to the API and returns to page 1', async () => {
    openReviews()
    const { calls } = authedApi({ reviews: () => page([summary()], { total: 40 }) })
    const user = userEvent.setup()
    render(<App />)
    await screen.findByRole('link', { name: 'Add host support' })

    await user.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(calls.at(-1)!.search).toContain('page=2'))

    await user.selectOptions(screen.getByLabelText('Status'), 'failed')
    await waitFor(() => {
      const last = calls.filter((c) => c.path === '/api/reviews').at(-1)!
      expect(last.search).toContain('status=failed')
      expect(last.search).toContain('page=1')
    })

    await user.selectOptions(screen.getByLabelText('Repository'), 'acme/billing')
    await waitFor(() =>
      expect(calls.filter((c) => c.path === '/api/reviews').at(-1)!.search).toContain('repo=acme%2Fbilling'),
    )
  })

  it('paginates and disables the buttons at either end', async () => {
    openReviews()
    authedApi({ reviews: (url) => page([summary()], { total: 40, page: Number(url.searchParams.get('page')) }) })
    const user = userEvent.setup()
    render(<App />)
    await screen.findByText('Page 1 of 3')

    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await screen.findByText('Page 2 of 3')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await screen.findByText('Page 3 of 3')
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()
  })

  it('says so when no review matches', async () => {
    openReviews()
    authedApi({ reviews: () => page([]) })
    render(<App />)
    expect(await screen.findByText('No reviews match these filters.')).toBeInTheDocument()
  })
})

describe('review detail', () => {
  const open = (id = 'r1') => {
    window.location.hash = `#/reviews/${id}`
  }

  it('shows the facts, the summary without Markdown symbols, and comments grouped by file', async () => {
    open()
    authedApi({ review: detail })
    render(<App />)

    expect(await screen.findByRole('heading', { name: 'Add host support' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'acme/widgets #7' })).toHaveAttribute(
      'href',
      'https://github.com/acme/widgets/pull/7',
    )
    expect(screen.getByText('abcdef1')).toBeInTheDocument()
    expect(screen.getByText('gemini-2.5-flash')).toBeInTheDocument()

    const summaryText = screen.getByText(/Reviewed 3 files and left 2 comments/)
    expect(summaryText.textContent).not.toContain('###')
    expect(summaryText.textContent).not.toContain('_Generated')

    expect(screen.getByRole('heading', { name: 'Comments (3)' })).toBeInTheDocument()
    const appFile = screen.getByRole('heading', { name: 'src/app.ts' }).closest('section')!
    expect(within(appFile).getAllByRole('article')).toHaveLength(2)
    expect(within(appFile).getByText('HOST may be undefined.')).toBeInTheDocument()
    expect(within(appFile).getByText('Critical')).toBeInTheDocument()
    const cacheFile = screen.getByRole('heading', { name: 'src/cache.ts' }).closest('section')!
    expect(within(cacheFile).getByText('line 3')).toBeInTheDocument()
  })

  it('explains failed and skipped reviews', async () => {
    open()
    authedApi({
      review: { ...detail, status: 'failed', error: 'every model call failed', comments: [], summary: undefined },
    })
    render(<App />)
    expect(await screen.findByText('Failed: every model call failed')).toBeInTheDocument()
    expect(screen.getByText('No comments were posted for this commit.')).toBeInTheDocument()
    expect(screen.queryByText('Summary posted on the pull request')).not.toBeInTheDocument()
  })

  it('shows a clear message for an unknown review', async () => {
    open('missing')
    authedApi()
    render(<App />)
    expect(await screen.findByText(/Could not load this review/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /All reviews/ })).toHaveAttribute('href', '#/reviews')
  })

  it('shows AI risk level, key changes, suggested fix, and answers Ask AI questions', async () => {
    open()
    authedApi({ review: detail })
    const user = userEvent.setup()
    render(<App />)

    expect(await screen.findAllByText('High risk')).not.toHaveLength(0)
    expect(screen.getByText('Added host env configuration')).toBeInTheDocument()
    expect(screen.getByText('const host = process.env.HOST ?? "localhost"')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'What should I fix first?' }))
    expect(await screen.findByText('Fix the null check on HOST first.')).toBeInTheDocument()
    expect(screen.getByText('140 tokens')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Generate Autofix Patch' }))
    expect(await screen.findByText('Run npm test')).toBeInTheDocument()

    const explainButtons = screen.getAllByRole('button', { name: 'Deep Explain' })
    await user.click(explainButtons[0]!)
    expect(await screen.findByText('HOST env var may be undefined.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Hide Deep Explain' }))
    await user.click(screen.getByRole('button', { name: 'Copy patch' }))
  })
})

describe('AI Review Lab', () => {
  it('runs live diff review, security audit, and test generator with sample code', async () => {
    window.location.hash = '#/lab'
    authedApi()
    const user = userEvent.setup()
    render(<App />)

    expect(await screen.findByRole('heading', { name: 'AI Review Lab' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Run Live Diff Review' }))
    expect(await screen.findByText(/Paste at least 10 characters/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Auth & SQL Injection' }))
    await user.selectOptions(screen.getByLabelText('Review focus'), 'performance')
    await user.click(screen.getByRole('checkbox', { name: /Save result to Reviews history/ }))
    await user.click(screen.getByRole('button', { name: 'Run Live Diff Review' }))
    expect(await screen.findByText('Request changes')).toBeInTheDocument()
    expect(screen.getByText('86 / 100')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Copy fix' }))

    await user.click(screen.getByRole('tab', { name: 'Security Audit' }))
    await user.click(screen.getByRole('button', { name: 'Run Security Audit' }))
    expect(await screen.findByText('CWE-89')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Copy patch' }))

    await user.click(screen.getByRole('tab', { name: 'Test Generator' }))
    await user.selectOptions(screen.getByLabelText('Test framework'), 'pytest')
    await user.click(screen.getByRole('button', { name: 'Generate Pytest Tests' }))
    expect(await screen.findByText('SQL injection payload')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Copy tests' }))
    await user.click(screen.getByRole('button', { name: 'Clear' }))
    await user.click(screen.getByRole('tab', { name: 'Live Diff Review' }))
  })
})

describe('AI Studio', () => {
  it('renders telemetry, generates workspace brief and release notes, and answers chat', async () => {
    window.location.hash = '#/ai'
    authedApi()
    const user = userEvent.setup()
    render(<App />)

    expect(await screen.findByRole('heading', { name: 'AI Studio' })).toBeInTheDocument()
    expect(await screen.findByText('300K chars')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Generate AI Brief' }))
    expect(await screen.findByText(/All repositories look healthy/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Generate Release Notes' }))
    expect(await screen.findByText(/Added host support/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Copy Markdown' }))

    await user.selectOptions(screen.getByLabelText('Repository scope'), 'acme/widgets')
    await user.click(screen.getByRole('button', { name: 'Which repo has the highest risk?' }))
    expect(await screen.findByText('acme/widgets has the highest risk concentration.')).toBeInTheDocument()

    await user.type(screen.getByLabelText('Ask workspace AI question'), 'Any criticals?')
    await user.click(screen.getByRole('button', { name: 'Ask' }))
    expect(await screen.findAllByText('acme/widgets has the highest risk concentration.')).toHaveLength(2)
  })
})

describe('theme', () => {
  it('cycles system, light, dark and remembers the choice', async () => {
    authedApi()
    const user = userEvent.setup()
    render(<App />)
    await screen.findByRole('heading', { name: 'Reviews per day' })

    expect(document.documentElement).not.toHaveAttribute('data-theme')
    await user.click(screen.getByRole('button', { name: 'Theme: system' }))
    expect(document.documentElement).toHaveAttribute('data-theme', 'light')
    await user.click(screen.getByRole('button', { name: 'Theme: light' }))
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark')
    expect(localStorage.getItem('pr-reviewer.theme')).toBe('dark')
    await user.click(screen.getByRole('button', { name: 'Theme: dark' }))
    expect(document.documentElement).not.toHaveAttribute('data-theme')
  })
})
