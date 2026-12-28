import type { HTMLAttributes, ReactNode } from 'react'

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  interactive?: boolean
}

const Card = ({ interactive = false, className = '', children, ...rest }: CardProps) => (
  <div
    className={`rounded-card border border-ink-200 bg-white shadow-card ${
      interactive
        ? 'cursor-pointer transition-all duration-200 hover:border-ink-300 hover:shadow-float'
        : ''
    } ${className}`}
    {...rest}
  >
    {children}
  </div>
)

export interface CardHeaderProps {
  title: ReactNode
  subtitle?: ReactNode
  action?: ReactNode
  className?: string
}

export const CardHeader = ({ title, subtitle, action, className = '' }: CardHeaderProps) => (
  <div className={`flex items-start justify-between gap-4 border-b border-ink-200 px-5 py-4 ${className}`}>
    <div className='min-w-0'>
      <h3 className='truncate text-sm font-semibold text-ink-900'>{title}</h3>
      {subtitle && <p className='mt-0.5 text-xs leading-relaxed text-ink-500'>{subtitle}</p>}
    </div>
    {action}
  </div>
)

export default Card
