import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { signInWithCustomToken, signOut } from 'firebase/auth'
import { auth, ACT_AS_FLAG } from '@/lib/firebase'

// Landing page of an "act as" tab, opened by startActAs (lib/actAs.ts).
// lib/firebase.ts has already given this tab its own sign-in store because
// the path is /act-as; this signs in as the person and goes to their
// dashboard.
export function ActAsPage() {
  const navigate = useNavigate()
  const [error, setError] = useState('')
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return
    started.current = true
    const token = new URLSearchParams(window.location.hash.slice(1)).get('t')
    // Keep the token out of the address bar and history
    window.history.replaceState(null, '', window.location.pathname)
    if (!token) {
      // A reload of this tab before it moved on: carry on if signed in
      auth.authStateReady().then(() => {
        if (auth.currentUser && sessionStorage.getItem(ACT_AS_FLAG) === '1') navigate('/', { replace: true })
        else setError('This link has already been used. Open "View as" from the People page again.')
      })
      return
    }
    sessionStorage.setItem(ACT_AS_FLAG, '1')
    ;(async () => {
      try {
        await signOut(auth)
        await signInWithCustomToken(auth, token)
        navigate('/', { replace: true })
      } catch (e) {
        sessionStorage.removeItem(ACT_AS_FLAG)
        setError(e instanceof Error ? e.message : 'Could not start viewing as this person')
      }
    })()
  }, [navigate])

  return (
    <div className="flex min-h-screen items-center justify-center p-6 text-sm text-muted-foreground">
      {error ? <p className="text-destructive">{error}</p> : <p>Opening their view…</p>}
    </div>
  )
}
