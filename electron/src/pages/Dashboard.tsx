import { useEffect, useState, useCallback } from 'react'
import axios from 'axios'
import { ChipIcon, CodeIcon, ServerIcon } from '@heroicons/react/outline'
import apiClient from '../api/client'
import DatabaseTreeView from '../components/dashboard/DatabaseTreeView'
import CollectionsChart, { type TreeDatabaseNode } from '../components/dashboard/CollectionsChart'
import StorageDonut from '../components/dashboard/StorageDonut'
import PerformanceTrendsChart from '../components/dashboard/PerformanceTrendsChart'
import RuntimeDiagnostics, { type InstanceInfo, type MemoryInfo, type ProcessInfo } from '../components/dashboard/RuntimeDiagnostics'
import MetricCard from '../components/ui/MetricCard'
import Card, { CardHeader } from '../components/ui/Card'
import { Alert, Badge } from '../components/ui/Feedback'
import { useConnectionStore } from '../store/connectionStore'

interface DashboardStats {
  totalDatabases?: number
  totalCollections?: number
  totalDocuments?: number
  storageInfo?: { total?: number; machine?: number; matrixUnit?: string }
  cacheStorage?: { Storage?: number; Max?: number; Unit?: string }
  nodeTree?: TreeDatabaseNode[]
}

interface ServiceStatus {
  name: string
  port: number | string
  running: boolean
}

interface SystemInfo {
  process?: ProcessInfo & { uptimeSeconds?: number }
  memory?: MemoryInfo
  instance?: InstanceInfo
  services?: ServiceStatus[]
}

interface HealthInfo {
  status?: string
  success?: boolean
  uptimeSeconds?: number
}

const iconClass = 'h-5 w-5'

const ICONS = {
  databases: (
    <svg className={iconClass} fill='none' viewBox='0 0 24 24' stroke='currentColor' strokeWidth={2}>
      <ellipse cx='12' cy='6' rx='8' ry='3' />
      <path d='M4 6v6c0 1.66 3.58 3 8 3s8-1.34 8-3V6' />
      <path d='M4 12v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6' />
    </svg>
  ),
  collections: (
    <svg className={iconClass} fill='none' viewBox='0 0 24 24' stroke='currentColor' strokeWidth={2}>
      <rect x='3' y='3' width='7' height='7' rx='1.5' />
      <rect x='14' y='3' width='7' height='7' rx='1.5' />
      <rect x='3' y='14' width='7' height='7' rx='1.5' />
      <rect x='14' y='14' width='7' height='7' rx='1.5' />
    </svg>
  ),
  documents: (
    <svg className={iconClass} fill='none' viewBox='0 0 24 24' stroke='currentColor' strokeWidth={2}>
      <path strokeLinecap='round' strokeLinejoin='round' d='M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z' />
    </svg>
  )
}

const serviceIcon = (name: string) => {
  const normalizedName = name.toLowerCase()
  if (normalizedName.includes('mcp')) return ChipIcon
  if (normalizedName.includes('tcp')) return CodeIcon
  return ServerIcon
}

const Dashboard = () => {
  const [loading, setLoading] = useState(true)
  const [stats, setStats] = useState<DashboardStats | null>(null)
  const [systemInfo, setSystemInfo] = useState<SystemInfo | null>(null)
  const [healthInfo, setHealthInfo] = useState<HealthInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [lastRefreshed, setLastRefreshed] = useState<Date | null>(null)

  const { isConnected } = useConnectionStore()

  const fetchMetricsAndStatus = useCallback(async () => {
    if (!isConnected) return

    try {
      const [statsResult, sysResult, healthResult] = await Promise.allSettled([
        apiClient.get<{ data?: DashboardStats }>('/api/dashboard-stats'),
        apiClient.get<{ data?: SystemInfo }>('/api/system'),
        apiClient.get<{ data?: HealthInfo } & HealthInfo>('/api/health')
      ])

      if (statsResult.status === 'fulfilled') {
        setStats(statsResult.value.data?.data ?? null)
        setError(null)
      } else {
        const err: unknown = statsResult.reason
        const axiosErr = axios.isAxiosError<{ message?: string }>(err) ? err : null
        const errMsg = err instanceof Error ? err.message : ''
        const isNetworkErr =
          !axiosErr?.response ||
          axiosErr?.code === 'ECONNREFUSED' ||
          axiosErr?.code === 'ERR_NETWORK' ||
          /ECONNREFUSED|network|offline|socket/i.test(errMsg)

        const fallback = isNetworkErr
          ? 'Unable to connect to AxioDB server. Please ensure the server is running.'
          : 'Could not load dashboard statistics.'

        const rawMsg = axiosErr?.response?.data?.message || errMsg || fallback
        setError(typeof rawMsg === 'string' ? rawMsg : fallback)
      }

      if (sysResult.status === 'fulfilled') {
        setSystemInfo(sysResult.value.data?.data ?? null)
      }

      if (healthResult.status === 'fulfilled') {
        setHealthInfo(healthResult.value.data?.data ?? healthResult.value.data ?? null)
      }

      setLastRefreshed(new Date())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to refresh telemetry')
    } finally {
      setLoading(false)
    }
  }, [isConnected])

  useEffect(() => {
    void fetchMetricsAndStatus()
    const timer = window.setInterval(() => void fetchMetricsAndStatus(), 30000)
    return () => window.clearInterval(timer)
  }, [fetchMetricsAndStatus])

  const storage = stats?.storageInfo ?? {}
  const cache = stats?.cacheStorage ?? {}
  const proc = systemInfo?.process ?? {}
  const memory = systemInfo?.memory ?? {}
  const instance = systemInfo?.instance ?? {}
  const services = systemInfo?.services ?? []
  const runningServices = services.filter((service) => service.running).length
  const isHealthy = healthInfo?.status === 'ok' || healthInfo?.success === true

  return (
    <div className='min-w-0 flex-1 overflow-y-auto bg-slate-50 px-4 py-5 font-sans select-none sm:px-6 xl:px-8'>
      <div className='w-full'>
        <header className='mb-6 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between'>
          <div>
            <h1 className='text-2xl font-semibold tracking-tight text-slate-900'>Server overview</h1>
            <p className='mt-0.5 text-sm text-slate-500'>
              Live database, storage, and runtime health.
            </p>
          </div>
          {lastRefreshed && (
            <div className='flex items-center gap-2 text-sm text-slate-400 font-mono'>
              <span className='h-2 w-2 rounded-full bg-emerald-500 animate-pulse' />
              <span>System metrics · updated {lastRefreshed.toLocaleTimeString()}</span>
            </div>
          )}
        </header>

        {error && <Alert tone='danger' title='Metrics unavailable' className='mb-6'>{error}</Alert>}

        <div className='stagger mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3'>
          <MetricCard
            label='Total Databases'
            value={stats?.totalDatabases ?? 0}
            icon={ICONS.databases}
            accent='brand'
            loading={loading}
          />
          <MetricCard
            label='Total Collections'
            value={stats?.totalCollections ?? 0}
            icon={ICONS.collections}
            accent='indigo'
            loading={loading}
          />
          <MetricCard
            label='Total Documents'
            value={stats?.totalDocuments ?? 0}
            icon={ICONS.documents}
            accent='cyan'
            loading={loading}
          />
        </div>

        <div className='stagger mb-6 grid grid-cols-1 gap-4 lg:grid-cols-2'>
          <StorageDonut
            title='Disk Storage'
            subtitle='AxioDB data files vs host filesystem capacity'
            used={storage.total ?? 0}
            total={storage.machine ?? 0}
            unit={storage.matrixUnit ?? 'MB'}
            loading={loading}
            color='var(--color-viz-1)'
          />
          <StorageDonut
            title='In-Memory Cache'
            subtitle='Current active documents cached vs configured RAM ceiling'
            used={cache.Storage ?? 0}
            total={cache.Max ?? 0}
            unit={cache.Unit ?? 'MB'}
            loading={loading}
            color='var(--color-viz-2)'
          />
        </div>

        <div className='stagger mb-6 grid grid-cols-1 gap-4 xl:grid-cols-2'>
          <CollectionsChart nodeTree={stats?.nodeTree ?? []} loading={loading} />
          <PerformanceTrendsChart />
        </div>

        <div className='stagger mb-6 grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,0.9fr)_minmax(400px,1.1fr)]'>
          <Card className='min-w-0 overflow-hidden'>
            <CardHeader
              title='Services'
              subtitle='Endpoints and availability'
              action={
                <Badge tone={loading ? 'neutral' : isHealthy ? 'brand' : 'danger'} dot>
                  {loading ? 'Checking' : `${runningServices} of ${services.length} running`}
                </Badge>
              }
            />
            <div className='grid gap-2 p-3 sm:grid-cols-2 xl:grid-cols-1'>
              {services.length === 0 ? (
                <div className='rounded-lg border border-slate-100 px-3 py-4 text-sm text-slate-400 sm:col-span-2 xl:col-span-1'>
                  {loading ? 'Loading services…' : 'No service details available.'}
                </div>
              ) : (
                services.map((service) => {
                  const Icon = serviceIcon(service.name)
                  return (
                    <div key={`${service.name}-${service.port}`} className='flex min-w-0 items-center justify-between gap-3 rounded-lg border border-slate-100 bg-white px-3 py-2.5'>
                      <div className='flex min-w-0 items-center gap-2.5'>
                        <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${service.running ? 'bg-brand-50 text-brand-700' : 'bg-slate-100 text-slate-400'}`}>
                          <Icon className='h-4 w-4' aria-hidden='true' />
                        </span>
                        <div className='min-w-0'>
                          <p className='truncate text-sm font-medium text-slate-800'>{service.name}</p>
                          <p className='font-mono text-[11px] text-slate-400'>Port {service.port}</p>
                        </div>
                      </div>
                      <div className='shrink-0'>
                        <Badge tone={service.running ? 'brand' : 'neutral'} dot>
                          {service.running ? 'Running' : 'Not enabled'}
                        </Badge>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </Card>

          <RuntimeDiagnostics
            processInfo={proc}
            uptimeSeconds={proc.uptimeSeconds ?? healthInfo?.uptimeSeconds}
            memory={memory}
            instance={instance}
            loading={loading}
          />
        </div>

        <div className='stagger grid grid-cols-1 gap-4'>
          <DatabaseTreeView treeDB={stats?.nodeTree ?? []} loading={loading} />
        </div>
      </div>
    </div>
  )
}

export default Dashboard
