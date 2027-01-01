import { useCallback, useEffect, useState } from 'react'
import { getHealth } from '../services/api'

// status: 'checking' | 'connected' | 'error'
const INITIAL_STATE = { status: 'checking', data: null, error: null, checkedAt: null }

/**
 * Reads the real backend health endpoint. Used by the top bar indicator and
 * the dashboard status panel so both always show live data.
 */
export default function useBackendHealth() {
  const [state, setState] = useState(INITIAL_STATE)

  const refresh = useCallback(() => {
    setState((prev) => ({ ...prev, status: 'checking' }))

    getHealth()
      .then((data) => {
        setState({ status: 'connected', data, error: null, checkedAt: new Date().toISOString() })
      })
      .catch((error) => {
        setState({ status: 'error', data: null, error: error.message, checkedAt: new Date().toISOString() })
      })
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  return { ...state, refresh }
}
