import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import * as authApi from '../../../api/endpoints/auth'
import type { LoginRequest, SignupRequest, User } from '../domain/User'
import { AuthContext, type AuthContextValue } from './authContext'
import { AUTH_REQUIRED_EVENT, advanceSession, sessionRevision } from '../../../api/session'
import { ApiError } from '../../../shared/types/api'

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [isCheckingSession, setIsCheckingSession] = useState(true)

  useEffect(() => {
    let isActive = true
    const revision = sessionRevision()
    const expireSession = () => setUser(null)
    window.addEventListener(AUTH_REQUIRED_EVENT, expireSession)
    authApi
      .getMe()
      .then((currentUser) => {
        if (isActive && revision === sessionRevision()) setUser(currentUser)
      })
      .catch(() => {
        if (isActive && revision === sessionRevision()) setUser(null)
      })
      .finally(() => {
        if (isActive) setIsCheckingSession(false)
      })
    return () => {
      isActive = false
      window.removeEventListener(AUTH_REQUIRED_EVENT, expireSession)
    }
  }, [])

  const login = useCallback(async (body: LoginRequest) => {
    const revision = advanceSession()
    const loggedInUser = await authApi.login(body)
    if (revision === sessionRevision()) setUser(loggedInUser)
    return loggedInUser
  }, [])

  const signup = useCallback(async (body: SignupRequest) => {
    const revision = advanceSession()
    const newUser = await authApi.signup(body)
    if (revision === sessionRevision()) setUser(newUser)
    return newUser
  }, [])

  const logout = useCallback(async () => {
    const revision = sessionRevision()
    try {
      await authApi.logout()
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) throw error
    }
    if (revision !== sessionRevision()) return
    advanceSession()
    setUser(null)
  }, [])

  const value = useMemo<AuthContextValue>(
    () => ({ user, isCheckingSession, login, signup, logout }),
    [user, isCheckingSession, login, signup, logout],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
