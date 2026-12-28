import type { ReactNode } from 'react'
import { ChipIcon, ClockIcon, CodeIcon, DesktopComputerIcon, FolderIcon, ServerIcon } from '@heroicons/react/outline'
import { formatUptime } from '../../utils/format'
import Card, { CardHeader } from '../ui/Card'
import { Skeleton } from '../ui/Feedback'

export interface ProcessInfo {
  runtime?: string
  runtimeVersion?: string
  nodeVersion?: string
  platform?: string
  arch?: string
  cpuCount?: number
  pid?: number
}

export interface MemoryInfo {
  heapUsed?: number
  heapTotal?: number
  rss?: number
  external?: number
  unit?: string
}

export interface InstanceInfo {
  version?: string
  path?: string
}

export interface RuntimeDiagnosticsProps {
  processInfo?: ProcessInfo
  uptimeSeconds?: number
  memory?: MemoryInfo
  instance?: InstanceInfo
  loading?: boolean
}

const RuntimeDiagnostics = ({
  processInfo = {},
  uptimeSeconds = 0,
  memory = {},
  instance = {},
  loading = false
}: RuntimeDiagnosticsProps) => {
  const heapUsed = memory.heapUsed
  const heapTotal = memory.heapTotal
  const heapPercent =
    typeof heapUsed === 'number' && Number.isFinite(heapUsed) && heapUsed >= 0 &&
    typeof heapTotal === 'number' && Number.isFinite(heapTotal) && heapTotal > 0
      ? (heapUsed / heapTotal) * 100
      : null
  const heapBarPercent = heapPercent === null ? 0 : Math.min(100, heapPercent)
  const heapExceedsReportedTotal = heapPercent !== null && heapPercent > 100
  const runtimeName = processInfo.runtime || 'Runtime'
  const runtimeVersion = processInfo.runtimeVersion || processInfo.nodeVersion
  const platform = processInfo.platform && processInfo.arch
    ? `${processInfo.platform} · ${processInfo.arch}`
    : processInfo.platform || processInfo.arch

  const value = (item: string | number | undefined, suffix = ''): ReactNode => {
    if (loading) return <Skeleton className='h-4 w-20' />
    if (item === undefined || item === null || item === '') return '—'
    return `${item}${suffix}`
  }

  return (
    <Card className='h-full overflow-hidden'>
      <CardHeader title='Runtime diagnostics' subtitle='Process, memory, and host details' />
      <div className='grid gap-4 p-4 sm:grid-cols-2'>
        <div className='rounded-xl border border-slate-200/80 bg-slate-50/80 p-3.5 sm:col-span-2'>
          <div className='flex items-start justify-between gap-4'>
            <div className='flex min-w-0 items-center gap-3'>
              <span className='flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700 ring-1 ring-brand-100'>
                <CodeIcon className='h-5 w-5' aria-hidden='true' />
              </span>
              <div className='min-w-0'>
                <p className='truncate text-sm font-semibold text-slate-900'>{runtimeName}</p>
                <p className='mt-0.5 truncate font-mono text-xs text-slate-500'>{value(runtimeVersion)}</p>
              </div>
            </div>
            <div className='shrink-0 rounded-lg bg-white px-2.5 py-1.5 text-right ring-1 ring-slate-200/80'>
              <div className='flex items-center justify-end gap-1.5 text-[10px] font-medium uppercase tracking-wide text-slate-400'>
                <ClockIcon className='h-3.5 w-3.5' aria-hidden='true' /> Uptime
              </div>
              <p className='mt-0.5 font-mono text-xs font-semibold text-slate-700'>
                {loading ? <Skeleton className='ml-auto h-3.5 w-16' /> : formatUptime(uptimeSeconds)}
              </p>
            </div>
          </div>
        </div>

        <div className='rounded-xl border border-slate-200/80 bg-white p-3.5'>
          <div className='flex items-center gap-2 text-xs font-medium text-slate-500'>
            <ChipIcon className='h-4 w-4 text-brand-600' aria-hidden='true' /> Memory
          </div>
          <div className='mt-3 flex items-baseline justify-between gap-2'>
            <span className='text-xs text-slate-500'>Heap used</span>
            <span className='font-mono text-sm font-semibold tabular-nums text-slate-800'>
              {loading ? <Skeleton className='inline-block h-4 w-16 align-middle' /> : `${heapUsed ?? '—'} ${memory.unit || 'MB'}`}
            </span>
          </div>
          <div className='mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100' role='img' aria-label={heapPercent === null ? 'Heap usage unavailable' : `Heap used ${Math.round(heapPercent)} percent of reported allocation`}>
            <div className='h-full rounded-full bg-brand-500 transition-[width]' style={{ width: `${loading ? 0 : heapBarPercent}%` }} />
          </div>
          <div className='mt-2 flex justify-between gap-2 text-[11px] text-slate-500'>
            <span>of {value(heapTotal, ` ${memory.unit || 'MB'}`)}</span>
            <span className='font-mono tabular-nums'>{heapPercent === null || loading ? '—' : `${Math.round(heapPercent)}%`}</span>
          </div>
          {heapExceedsReportedTotal && !loading && (
            <p className='mt-2 text-[11px] leading-4 text-warn-700'>Used memory exceeds the runtime’s reported heap allocation.</p>
          )}
          <div className='mt-3 grid grid-cols-2 gap-2 border-t border-slate-100 pt-2.5 text-[11px]'>
            <div><p className='text-slate-400'>RSS</p><p className='mt-0.5 font-mono font-medium tabular-nums text-slate-700'>{value(memory.rss, ` ${memory.unit || 'MB'}`)}</p></div>
            <div><p className='text-slate-400'>External</p><p className='mt-0.5 font-mono font-medium tabular-nums text-slate-700'>{value(memory.external, ` ${memory.unit || 'MB'}`)}</p></div>
          </div>
        </div>

        <div className='rounded-xl border border-slate-200/80 bg-white p-3.5'>
          <div className='flex items-center gap-2 text-xs font-medium text-slate-500'>
            <DesktopComputerIcon className='h-4 w-4 text-brand-600' aria-hidden='true' /> Host
          </div>
          <dl className='mt-3 space-y-2.5 text-xs'>
            <div className='flex items-center justify-between gap-3'><dt className='text-slate-500'>Platform</dt><dd className='truncate text-right font-medium text-slate-700'>{value(platform)}</dd></div>
            <div className='flex items-center justify-between gap-3'><dt className='flex items-center gap-1.5 text-slate-500'><ChipIcon className='h-3.5 w-3.5' aria-hidden='true' /> CPU cores</dt><dd className='font-mono font-medium tabular-nums text-slate-700'>{value(processInfo.cpuCount)}</dd></div>
            <div className='flex items-center justify-between gap-3'><dt className='flex items-center gap-1.5 text-slate-500'><CodeIcon className='h-3.5 w-3.5' aria-hidden='true' /> Process ID</dt><dd className='font-mono font-medium tabular-nums text-slate-700'>{value(processInfo.pid)}</dd></div>
            <div className='flex items-center justify-between gap-3'><dt className='flex items-center gap-1.5 text-slate-500'><ServerIcon className='h-3.5 w-3.5' aria-hidden='true' /> AxioDB</dt><dd className='font-mono font-medium text-slate-700'>{value(instance.version)}</dd></div>
          </dl>
        </div>
      </div>

      {instance.path && (
        <div className='mx-4 mb-4 flex min-w-0 items-start gap-2.5 rounded-lg border border-slate-200/80 bg-slate-50/80 px-3 py-2.5'>
          <FolderIcon className='mt-0.5 h-4 w-4 shrink-0 text-slate-400' aria-hidden='true' />
          <div className='min-w-0'>
            <p className='text-[10px] font-semibold uppercase tracking-wide text-slate-400'>Data directory</p>
            <p className='mt-0.5 truncate font-mono text-xs text-slate-600' title={instance.path}>{instance.path}</p>
          </div>
        </div>
      )}
    </Card>
  )
}

export default RuntimeDiagnostics
