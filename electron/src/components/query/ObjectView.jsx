import { useMemo } from 'react'
import { formatLiteral, tokenize } from './queryLanguage'

/**
 * Read-only, syntax-highlighted rendering of a value as a JavaScript object literal.
 * Light VS Code / GitHub Light palette for maximum readability on white backgrounds.
 */
const TOKEN_COLORS = {
  key: 'var(--color-brand-700)',
  operator: '#9333ea', // purple-600
  string: '#15803d', // green-700
  number: '#b45309', // amber-700
  literal: '#0369a1', // cyan-700
  method: '#7c3aed', // violet-600
  identifier: '#0f766e', // teal-700
  punctuation: 'var(--color-ink-600)',
  space: 'inherit'
}

const ObjectView = ({ value, className = '', maxHeight = 220 }) => {
  const nodes = useMemo(() => {
    const source = typeof value === 'string' ? value : formatLiteral(value)
    return tokenize(source).map((token, index) => (
      <span key={index} style={{ color: TOKEN_COLORS[token.type] ?? TOKEN_COLORS.punctuation }}>
        {token.value}
      </span>
    ))
  }, [value])

  return (
    <pre
      className={`m-0 min-w-0 overflow-auto rounded-lg border border-ink-200 bg-ink-100 px-3.5 py-3 font-mono text-[13px] leading-5 text-ink-900 ${className}`}
      style={{ maxHeight }}
    >
      {nodes}
    </pre>
  )
}

export default ObjectView
