import { useEffect, useRef, useState, type ReactNode } from 'react'
import Card from './Card'
import { Skeleton } from './Feedback'

function useCountUp (target: number, duration = 700): number {
  const [display, setDisplay] = useState(target)
  const fromRef = useRef(target)

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const from = fromRef.current

    if (reduced || from === target) {
      fromRef.current = target
      setDisplay(target)
      return
    }

    let frame = 0
    const start = performance.now()

    const tick = (now: number) => {
      const progress = Math.min((now - start) / duration, 1)
      const eased = 1 - Math.pow(1 - progress, 3)
      setDisplay(from + (target - from) * eased)
      if (progress < 1) frame = requestAnimationFrame(tick)
      else fromRef.current = target
    }

    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [target, duration])

  return display
}

export type MetricAccent = 'brand' | 'indigo' | 'amber' | 'cyan' | 'pink'

const ACCENTS: Record<MetricAccent, string> = {
  brand: 'bg-brand-50 text-brand-600',
  indigo: 'bg-indigo-50 text-indigo-600',
  amber: 'bg-amber-50 text-amber-600',
  cyan: 'bg-cyan-50 text-cyan-600',
  pink: 'bg-pink-50 text-pink-600'
}

export interface MetricCardProps {
  label: string
  value?: number
  unit?: string
  icon?: ReactNode
  accent?: MetricAccent
  loading?: boolean
  decimals?: number
  footer?: ReactNode
}

const MetricCard = ({
  label,
  value = 0,
  unit,
  icon,
  accent = 'brand',
  loading = false,
  decimals = 0,
  footer = null
}: MetricCardProps) => {
  const animated = useCountUp(loading ? 0 : value)

  return (
    <Card className='p-5'>
      <div className='flex items-start justify-between gap-3'>
        <div className='min-w-0'>
          <p className='text-xs font-medium text-ink-500'>{label}</p>
          {loading
            ? <Skeleton className='mt-2 h-8 w-24' />
            : (
              <p className='mt-1.5 flex items-baseline gap-1 text-3xl font-semibold tabular-nums text-ink-900'>
                {animated.toLocaleString(undefined, {
                  minimumFractionDigits: decimals,
                  maximumFractionDigits: decimals
                })}
                {unit && <span className='text-sm font-medium text-ink-500'>{unit}</span>}
              </p>
              )}
        </div>
        {icon && (
          <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${ACCENTS[accent]}`}>
            {icon}
          </span>
        )}
      </div>
      {footer && <div className='mt-4'>{loading ? <Skeleton className='h-2 w-full' /> : footer}</div>}
    </Card>
  )
}

export default MetricCard
