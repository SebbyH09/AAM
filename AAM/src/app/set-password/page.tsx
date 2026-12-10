'use client'

import { Suspense, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { CheckCircle2, KeyRound, Mail } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Input } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'

/**
 * The page to send new users (and anyone who forgot their password):
 *
 * - Opened from an invite or reset email, it signs them in from the link and
 *   asks for a new password.
 * - Opened directly, it asks for their email and sends them that link.
 *
 * The link can arrive three ways: `#access_token=…` (Supabase's default invite
 * template), `?code=…` via /auth/callback (password reset requested on this
 * page), or `?token_hash=…` via /auth/confirm (a customized email template).
 */

const MIN_LENGTH = 8
const EXPIRED_MESSAGE = 'That link has expired or has already been used. Enter your email to get a new one.'

type Step = 'checking' | 'request' | 'sent' | 'set' | 'done'

function SetPasswordForm() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [supabase] = useState(createClient)
  const [step, setStep] = useState<Step>('checking')
  const [userEmail, setUserEmail] = useState('')
  const [email, setEmail] = useState(searchParams.get('email') ?? '')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState(searchParams.get('error') ? EXPIRED_MESSAGE : '')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let cancelled = false

    async function init() {
      // Tokens in the URL hash (invite emails). The PKCE client won't pick
      // these up on its own, so set the session from them here.
      const hash = new URLSearchParams(window.location.hash.slice(1))
      if (window.location.hash) {
        window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
      }
      if (hash.get('error') || hash.get('error_code')) {
        if (!cancelled) {
          setError(EXPIRED_MESSAGE)
          setStep('request')
        }
        return
      }
      const accessToken = hash.get('access_token')
      const refreshToken = hash.get('refresh_token')
      if (accessToken && refreshToken) {
        const { error } = await supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken })
        if (error && !cancelled) {
          setError(EXPIRED_MESSAGE)
          setStep('request')
          return
        }
      }

      const { data: { user } } = await supabase.auth.getUser()
      if (cancelled) return
      if (user) {
        setUserEmail(user.email ?? '')
        setStep('set')
      } else {
        setStep('request')
      }
    }

    init()
    return () => {
      cancelled = true
    }
  }, [supabase])

  async function sendLink(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setLoading(true)
    const redirectTo = `${window.location.origin}/auth/callback?redirectTo=/set-password`
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo })
    setLoading(false)
    if (error) setError(error.message)
    else setStep('sent')
  }

  async function savePassword(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    if (password.length < MIN_LENGTH) {
      setError(`Use at least ${MIN_LENGTH} characters.`)
      return
    }
    if (password !== confirm) {
      setError('The passwords don’t match.')
      return
    }
    setLoading(true)
    const { error } = await supabase.auth.updateUser({ password })
    setLoading(false)
    if (error) {
      setError(error.message)
      return
    }
    setStep('done')
    setTimeout(() => {
      router.push('/')
      router.refresh()
    }, 1500)
  }

  async function useDifferentEmail() {
    await supabase.auth.signOut()
    setUserEmail('')
    setPassword('')
    setConfirm('')
    setError('')
    setStep('request')
  }

  const heading = {
    checking: 'Set up your password',
    request: 'Set up your password',
    sent: 'Check your email',
    set: 'Choose a password',
    done: 'You’re all set',
  }[step]

  const subheading = {
    checking: '',
    request: 'Enter the email address you were invited with and we’ll send you a link to set your password.',
    sent: `If ${email.trim() || 'that address'} has an account, a link to set your password is on its way. It may take a minute — check your spam folder too.`,
    set: userEmail ? `Setting the password for ${userEmail}` : 'Choose a password for your account.',
    done: 'Your password is saved. Taking you to the app…',
  }[step]

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50">
      <div className="w-full max-w-md space-y-8 px-4 py-10">
        <div className="text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-xl bg-blue-600">
            {step === 'done' ? (
              <CheckCircle2 className="h-8 w-8 text-white" />
            ) : step === 'sent' ? (
              <Mail className="h-8 w-8 text-white" />
            ) : (
              <KeyRound className="h-8 w-8 text-white" />
            )}
          </div>
          <p className="mt-4 text-sm font-medium text-blue-600">Aera Asset Manager</p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-gray-900">{heading}</h1>
          {subheading && <p className="mt-2 text-sm text-gray-500">{subheading}</p>}
        </div>

        <div className="rounded-xl border border-gray-200 bg-white p-8 shadow-sm">
          {step === 'checking' && (
            <div className="flex justify-center py-6">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-blue-600 border-t-transparent" />
            </div>
          )}

          {step === 'request' && (
            <form onSubmit={sendLink} className="space-y-5">
              <Input
                label="Email address"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
              {error && <div className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-600">{error}</div>}
              <Button type="submit" size="lg" loading={loading} className="w-full">
                Email me a link
              </Button>
            </form>
          )}

          {step === 'sent' && (
            <div className="space-y-4 text-center text-sm text-gray-600">
              <p>Open the email on this device and follow the link to choose your password.</p>
              <button
                type="button"
                onClick={() => setStep('request')}
                className="font-medium text-blue-600 hover:underline"
              >
                Didn’t get it? Send again
              </button>
            </div>
          )}

          {step === 'set' && (
            <form onSubmit={savePassword} className="space-y-5">
              {/* Lets password managers save the new password against the right account */}
              <input type="email" autoComplete="username" value={userEmail} readOnly hidden />
              <Input
                label="New password"
                type="password"
                autoComplete="new-password"
                placeholder={`At least ${MIN_LENGTH} characters`}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={MIN_LENGTH}
                required
              />
              <Input
                label="Confirm password"
                type="password"
                autoComplete="new-password"
                placeholder="Type it again"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                minLength={MIN_LENGTH}
                required
              />
              {error && <div className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-600">{error}</div>}
              <Button type="submit" size="lg" loading={loading} className="w-full">
                Save password
              </Button>
              <p className="text-center text-sm text-gray-500">
                Not you?{' '}
                <button type="button" onClick={useDifferentEmail} className="font-medium text-blue-600 hover:underline">
                  Use a different email
                </button>
              </p>
            </form>
          )}

          {step === 'done' && (
            <div className="text-center">
              <Link href="/" className="text-sm font-medium text-blue-600 hover:underline">
                Go to the app now
              </Link>
            </div>
          )}
        </div>

        {(step === 'request' || step === 'sent') && (
          <p className="text-center text-sm text-gray-500">
            Already have a password?{' '}
            <Link href="/login" className="font-medium text-blue-600 hover:underline">
              Sign in
            </Link>
          </p>
        )}
      </div>
    </div>
  )
}

export default function SetPasswordPage() {
  return (
    <Suspense>
      <SetPasswordForm />
    </Suspense>
  )
}
