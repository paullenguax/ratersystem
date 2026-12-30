import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { signInWithEmailAndPassword, sendPasswordResetEmail } from 'firebase/auth'
import { auth } from '@/lib/firebase'
import { canvasOAuthUrl } from '@/lib/canvasAuthUrl'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import logo from '@/assets/lenguax-wordmark.png'

// Deploy marker — lets you confirm at a glance whether a push has cleared
// the SiteGround cache yet. e.g. "2026-08-31 14:22 UTC · c8a5cc9"
const BUILD_STAMP = (() => {
  const d = new Date(__BUILD_TIME__)
  const iso = Number.isNaN(d.getTime())
    ? __BUILD_TIME__
    : `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)} UTC`
  return `${iso} · ${__BUILD_ID__}`
})()

export function LoginPage() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [resetMessage, setResetMessage] = useState('')
  const [loading, setLoading] = useState(false)
  const navigate = useNavigate()

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      await signInWithEmailAndPassword(auth, email, password)
      navigate('/')
    } catch {
      setError('Invalid email or password.')
    } finally {
      setLoading(false)
    }
  }

  async function handleForgotPassword() {
    setError('')
    setResetMessage('')
    if (!email) {
      setError('Enter your email above first, then click "Forgot password?"')
      return
    }
    try {
      await sendPasswordResetEmail(auth, email)
      setResetMessage('Check your email for a link to reset your password.')
    } catch {
      setResetMessage('If an account exists for that email, a reset link has been sent.')
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#B3C8D9]/30">
      <div className="w-full max-w-sm">
        {/* Card */}
        <div className="bg-white rounded-2xl shadow-lg px-8 py-10 space-y-8">

          {/* Branding */}
          <div className="flex flex-col items-center gap-3">
            <img src={logo} alt="Lenguax" className="w-[180px] h-auto mb-3" />
            <div className="text-center">
              <p className="text-lg font-semibold text-[#00528C] leading-tight">Aviation English</p>
              <p className="text-sm text-muted-foreground leading-tight">Rater Management System</p>
            </div>
            {/* Deploy marker — lets you confirm at a glance whether a push
               has cleared the SiteGround cache yet (see BUILD_STAMP note). */}
            <p className="text-[11px] font-mono text-muted-foreground/70">{BUILD_STAMP}</p>
          </div>

          {/* Form */}
          <form onSubmit={handleSubmit} className="space-y-4">
            <Input
              type="email"
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoFocus
            />
            <Input
              type="password"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            <button
              type="button"
              onClick={handleForgotPassword}
              className="text-xs text-muted-foreground hover:text-foreground underline underline-offset-2"
            >
              Forgot password?
            </button>
            {error && <p className="text-sm text-destructive">{error}</p>}
            {resetMessage && <p className="text-sm text-green-700">{resetMessage}</p>}
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? 'Signing in…' : 'Sign in'}
            </Button>
          </form>

          <div className="relative my-2">
            <div className="absolute inset-0 flex items-center"><div className="w-full border-t" /></div>
            <div className="relative flex justify-center text-xs text-muted-foreground"><span className="bg-white px-2">or</span></div>
          </div>

          <a
            href={canvasOAuthUrl()}
            className="flex w-full items-center justify-center gap-2 rounded-md border border-input bg-white px-4 py-2 text-sm font-medium shadow-sm hover:bg-muted/50 transition-colors"
          >
            Log in with Canvas
          </a>

        </div>

        {/* Footer */}
        <p className="text-center text-xs text-[#00528C]/50 mt-6">
          Lenguax Aviation English © {new Date().getFullYear()}
        </p>
      </div>
    </div>
  )
}
