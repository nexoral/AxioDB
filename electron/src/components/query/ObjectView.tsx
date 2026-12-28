import { useMemo } from 'react'
import { formatLiteral, tokenize, type Token } from './queryLanguage'

const TOKEN_COLORS: Record<Token['type'], string> = {
  key: 'var(--color-brand-700)',
  operator: '#9333ea',
  string: '#15803d',
  number: '#b45309',
  literal: '#0369a1',
  method: '#7c3aed',
  identifier: '#0f766e',
  punctuation: 'var(--color-ink-600)',
  space: 'inherit'
}

export interface ObjectViewProps {
  value: unknown
  className?: string
  maxHeight?: number
}

const ObjectView = ({ value, className = '', maxHeight = 220 }: ObjectViewProps) => {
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
