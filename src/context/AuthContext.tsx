import { createContext, useContext, useEffect, useState } from 'react'
import { onAuthStateChanged, type User } from 'firebase/auth'
import { doc, getDoc } from 'firebase/firestore'
import { auth, db, isActAsTab } from '@/lib/firebase'

export type Role = 'admin' | 'senior_rater' | 'trainee' | 'examiner'

interface AuthState {
  user: User | null
  role: Role | null
  canStandardize: boolean
  // Admins always; anyone else with people.isTrainer
  isTrainer: boolean
  // Admins always; anyone else with people.canViewAudits (look only)
  canViewAudits: boolean
  // Set in an "act as" tab: the admin who is viewing as this user
  actingAsBy: string | null
  // From the people doc
  name: string | null
  loading: boolean
}

const initialState: AuthState = { user: null, role: null, canStandardize: false, isTrainer: false, canViewAudits: false, actingAsBy: null, name: null, loading: true }

const AuthContext = createContext<AuthState>(initialState)

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AuthState>(initialState)

  useEffect(() => {
    return onAuthStateChanged(auth, async (user) => {
      if (!user) {
        setState({ ...initialState, loading: false })
        return
      }
      setState(initialState)
      const [snap, token] = await Promise.all([
        getDoc(doc(db, 'people', user.uid)),
        isActAsTab ? user.getIdTokenResult() : Promise.resolve(null),
      ])
      const actingAsBy = token?.claims.impersonatedBy
        ? String(token.claims.impersonatedByName ?? token.claims.impersonatedBy)
        : null
      const role = (snap.data()?.role ?? null) as Role | null
      const canStandardize = Boolean(snap.data()?.canStandardize)
      const isTrainer = role === 'admin' || Boolean(snap.data()?.isTrainer)
      const canViewAudits = role === 'admin' || Boolean(snap.data()?.canViewAudits)
      const name = (snap.data()?.name as string | undefined) ?? null
      setState({ user, role, canStandardize, isTrainer, canViewAudits, actingAsBy, name, loading: false })
    })
  }, [])

  return <AuthContext.Provider value={state}>{children}</AuthContext.Provider>
}

export function useAuth() {
  return useContext(AuthContext)
}
