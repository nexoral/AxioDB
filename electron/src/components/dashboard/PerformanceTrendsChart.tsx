import { useReducedMotion } from 'framer-motion'
import { ChartBarIcon, ClockIcon, StatusOnlineIcon } from '@heroicons/react/outline'
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts'
import Card from '../ui/Card'
import { useConnectionStore, type LatencySample } from '../../store/connectionStore'

const formatElapsed = (seconds: number): string => {
  const whole = Math.max(0, Math.round(seconds))
  if (whole < 60) return `${whole}s`
  return `${Math.floor(whole / 60)}m${whole % 60 ? ` ${whole % 60}s` : ''}`
}

interface LatencyTooltipProps {
  active?: boolean
  payload?: Array<{ payload: LatencySample }>
  connectedAt: number | null
}

const LatencyTooltip = ({ active, payload, connectedAt }: LatencyTooltipProps) => {
  if (!active || !payload?.length) return null
  const sample = payload[0].payload
  const elapsed = connectedAt != null ? (sample.timestamp - connectedAt) / 1000 : 0
  return (
    <div className='rounded-xl border border-ink-200 bg-white px-3.5 py-3 shadow-float'>
      <p className='text-xs text-ink-500'>
        {new Date(sample.timestamp).toLocaleTimeString()} · {formatElapsed(elapsed)} into session
      </p>
      <p className='mt-1 text-sm font-semibold tabular-nums text-ink-900'>
        {sample.latency === null ? 'No response' : `${sample.latency} ms response time`}
      </p>
    </div>
  )
}

const PerformanceTrendsChart = () => {
  const reducedMotion = useReducedMotion()
  const samples = useConnectionStore((state) => state.latencySamples)
  const connectedAt = useConnectionStore((state) => state.connectedAt)
  const last = samples.at(-1)
  const responses = samples.filter((sample): sample is { timestamp: number; latency: number } => sample.latency !== null)
  const missed = samples.length - responses.length
  const average = responses.length
    ? Math.round(responses.reduce((sum, sample) => sum + sample.latency, 0) / responses.length)
    : null
  const peak = responses.length ? Math.max(...responses.map((sample) => sample.latency)) : null
  const start = samples.length > 1 ? samples[0].timestamp : (connectedAt ?? 0)
  const end = Math.max(last?.timestamp ?? start, start + 10000)
  const status = !last ? 'Waiting for first check' : last.latency === null ? 'No response' : 'Responding'
  const statusClass = !last ? 'bg-ink-100 text-ink-600' : last.latency === null ? 'bg-warn-50 text-warn-700' : 'bg-emerald-50 text-emerald-800'

  return (
    <Card className='min-w-0 overflow-hidden'>
      <header className='flex flex-wrap items-start gap-3 border-b border-ink-200 px-5 py-4'>
        <span className='grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-brand-100 bg-brand-50 text-brand-600'>
          <StatusOnlineIcon className='h-5 w-5' aria-hidden='true' />
        </span>
        <div className='min-w-0 flex-1'>
          <h3 className='text-sm font-semibold text-ink-900'>Connection response time</h3>
          <p className='mt-1 text-xs leading-5 text-ink-500'>Live health checks every 10 seconds. Lower response times are faster.</p>
        </div>
        <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${statusClass}`}>{status}</span>
      </header>
      <dl className='grid grid-cols-3 gap-3 px-5 pb-3 pt-5'>
        {[
          { label: 'Latest', value: last?.latency },
          { label: 'Average', value: average },
          { label: 'Slowest', value: peak }
        ].map(({ label, value }) => (
          <div key={label} className='min-w-0'>
            <dt className='text-xs text-ink-500'>{label}</dt>
            <dd className='mt-1 text-xl font-semibold tracking-tight tabular-nums text-ink-900'>
              {value ?? '—'}
              {value != null && <span className='ml-1 text-xs font-normal text-ink-500'>ms</span>}
            </dd>
          </div>
        ))}
      </dl>
      {responses.length === 0 ? (
        <div className='flex min-h-44 flex-col items-center justify-center px-5 py-7 text-center'>
          <ChartBarIcon className='mb-3 h-7 w-7 text-ink-400' aria-hidden='true' />
          <p className='text-sm font-medium text-ink-700'>
            {missed ? 'The server has not responded yet' : 'Starting a fresh connection history'}
          </p>
          <p className='mt-1 max-w-sm text-xs leading-5 text-ink-500'>
            {missed ? 'The chart will appear when a health check succeeds.' : 'Your first response will appear here. Checks run every 10 seconds.'}
          </p>
        </div>
      ) : (
        <div className='px-3 pb-2 pt-3'>
          <div role='img' aria-label={`Response times for this connection. Latest ${last?.latency ?? 'unanswered'}, average ${average} milliseconds, slowest ${peak} milliseconds.`}>
            <ResponsiveContainer width='100%' height={170}>
              <LineChart data={samples} margin={{ top: 8, right: 16, left: 0, bottom: 2 }}>
                <CartesianGrid vertical={false} stroke='var(--color-ink-200)' strokeDasharray='3 4' />
                <XAxis
                  dataKey='timestamp'
                  type='number'
                  domain={[start, end]}
                  tickFormatter={(timestamp: number) => formatElapsed((timestamp - (connectedAt ?? 0)) / 1000)}
                  tick={{ fontSize: 11, fill: 'var(--color-ink-500)' }}
                  minTickGap={40}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  domain={[0, 'auto']}
                  allowDecimals={false}
                  width={64}
                  tickFormatter={(value: number) => `${value} ms`}
                  tick={{ fontSize: 11, fill: 'var(--color-ink-500)' }}
                  tickLine={false}
                  axisLine={false}
                />
                <Tooltip filterNull={false} content={<LatencyTooltip connectedAt={connectedAt} />} />
                <Line
                  type='linear'
                  dataKey='latency'
                  stroke='var(--color-brand-500)'
                  strokeWidth={2}
                  dot={samples.length <= 12 ? { r: 3, fill: 'var(--color-brand-500)', stroke: 'white', strokeWidth: 2 } : false}
                  activeDot={{ r: 5, stroke: 'white', strokeWidth: 2 }}
                  connectNulls={false}
                  isAnimationActive={!reducedMotion}
                  animationDuration={250}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <p className='text-center text-xs text-ink-500'>Time since connection</p>
        </div>
      )}
      <footer className='flex flex-wrap items-center justify-between gap-2 border-t border-ink-200 bg-ink-100/50 px-5 py-3 text-xs text-ink-500'>
        <span className='flex items-center gap-1.5'>
          <ClockIcon className='h-3.5 w-3.5' aria-hidden='true' />
          This connection{connectedAt ? ` · started ${new Date(connectedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}
        </span>
        <span className='tabular-nums'>
          {samples.length} recent {samples.length === 1 ? 'check' : 'checks'}{missed > 0 ? ` · ${missed} unanswered` : ''}
        </span>
      </footer>
    </Card>
  )
}

export default PerformanceTrendsChart
