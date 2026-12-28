import type { ReactNode } from 'react'

export type BadgeTone = 'neutral' | 'brand' | 'danger' | 'warn' | 'info'

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: 'bg-ink-100 text-ink-700 ring-ink-200',
  brand: 'bg-brand-50 text-brand-700 ring-brand-200',
  danger: 'bg-danger-50 text-danger-700 ring-danger-200',
  warn: 'bg-warn-50 text-warn-700 ring-warn-200',
  info: 'bg-info-50 text-info-700 ring-info-200'
}

export interface BadgeProps {
  tone?: BadgeTone
  dot?: boolean
  className?: string
  children?: ReactNode
}

export const Badge = ({ tone = 'neutral', dot = false, className = '', children }: BadgeProps) => (
  <span
    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${BADGE_TONES[tone]} ${className}`}
  >
    {dot && <span className='h-1.5 w-1.5 rounded-full bg-current' aria-hidden='true' />}
    {children}
  </span>
)

export interface SkeletonProps {
  className?: string
}

export const Skeleton = ({ className = '' }: SkeletonProps) => (
  <div className={`skeleton rounded-md ${className}`} aria-hidden='true' />
)

export interface EmptyStateProps {
  icon?: ReactNode
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  className?: string
}

export const EmptyState = ({ icon, title, description, action, className = '' }: EmptyStateProps) => (
  <div className={`flex flex-col items-center justify-center px-6 py-16 text-center ${className}`}>
    {icon && (
      <div className='mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-ink-100 text-ink-400'>
        {icon}
      </div>
    )}
    <h3 className='text-base font-semibold text-ink-900'>{title}</h3>
    {description && <p className='mt-1.5 max-w-sm text-sm text-ink-500'>{description}</p>}
    {action && <div className='mt-6'>{action}</div>}
  </div>
)

export type AlertTone = 'danger' | 'warn' | 'info' | 'brand'

const ALERT_TONES: Record<AlertTone, string> = {
  danger: 'border-danger-200 bg-danger-50 text-danger-700',
  warn: 'border-warn-200 bg-warn-50 text-warn-700',
  info: 'border-info-200 bg-info-50 text-info-700',
  brand: 'border-brand-200 bg-brand-50 text-brand-700'
}

export interface AlertProps {
  tone?: AlertTone
  title?: ReactNode
  className?: string
  children?: ReactNode
}

export const Alert = ({ tone = 'info', title, className = '', children }: AlertProps) => (
  <div
    role={tone === 'danger' ? 'alert' : 'status'}
    className={`animate-fadeIn rounded-lg border px-4 py-3 text-sm ${ALERT_TONES[tone]} ${className}`}
  >
    {title && <p className='font-semibold'>{title}</p>}
    {children && <div className={title ? 'mt-1' : ''}>{children}</div>}
  </div>
)
