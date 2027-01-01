// Vitest setup: jest-dom matchers (toBeInTheDocument etc.) and explicit
// React Testing Library cleanup — auto-cleanup only registers when Vitest
// globals are enabled, and this project keeps globals off.
import '@testing-library/jest-dom/vitest'
import { afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'

// jsdom does not always ship Blob/File.text(); the import flow needs it.
if (typeof File !== 'undefined' && typeof File.prototype.text !== 'function') {
  File.prototype.text = function text() {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error ?? new Error('File read failed'))
      reader.readAsText(this)
    })
  }
}

afterEach(() => {
  cleanup()
  window.localStorage.clear()
})
