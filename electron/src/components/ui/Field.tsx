import { useId, type InputHTMLAttributes, type TextareaHTMLAttributes } from 'react'

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string
  hint?: string
  error?: string
  mono?: boolean
}

export const Input = ({ label, hint, error, mono = false, className = '', ...rest }: InputProps) => {
  const id = useId()

  return (
    <div className={className}>
      {label && (
        <label htmlFor={id} className='mb-1.5 block text-sm font-medium text-ink-700'>
          {label}
        </label>
      )}
      <input
        id={id}
        aria-invalid={Boolean(error)}
        aria-describedby={error || hint ? `${id}-desc` : undefined}
        className={`w-full rounded-lg border bg-white px-3 py-2 text-sm text-ink-900 shadow-xs transition-[border-color,box-shadow] placeholder:text-ink-400 focus:outline-none focus:ring-2 ${
          error
            ? 'border-danger-500 focus:border-danger-500 focus:ring-danger-500/30'
            : 'border-ink-300 focus:border-brand-500 focus:ring-brand-500/25'
        } ${mono ? 'font-mono' : ''}`}
        {...rest}
      />
      {(error || hint) && (
        <p id={`${id}-desc`} className={`mt-1.5 text-xs ${error ? 'text-danger-600' : 'text-ink-500'}`}>
          {error || hint}
        </p>
      )}
    </div>
  )
}

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string
  hint?: string
  error?: string
  mono?: boolean
}

export const Textarea = ({ label, hint, error, mono = true, className = '', ...rest }: TextareaProps) => {
  const id = useId()

  return (
    <div className={className}>
      {label && (
        <label htmlFor={id} className='mb-1.5 block text-sm font-medium text-ink-700'>
          {label}
        </label>
      )}
      <textarea
        id={id}
        aria-invalid={Boolean(error)}
        aria-describedby={error || hint ? `${id}-desc` : undefined}
        className={`w-full rounded-lg border bg-white px-3 py-2 text-sm text-ink-900 shadow-xs transition-[border-color,box-shadow] placeholder:text-ink-400 focus:outline-none focus:ring-2 ${
          error
            ? 'border-danger-500 focus:border-danger-500 focus:ring-danger-500/30'
            : 'border-ink-300 focus:border-brand-500 focus:ring-brand-500/25'
        } ${mono ? 'font-mono' : ''}`}
        {...rest}
      />
      {(error || hint) && (
        <p id={`${id}-desc`} className={`mt-1.5 text-xs ${error ? 'text-danger-600' : 'text-ink-500'}`}>
          {error || hint}
        </p>
      )}
    </div>
  )
}
