import { motion, useReducedMotion } from 'framer-motion'
import { CollectionIcon, DocumentTextIcon } from '@heroicons/react/outline'
import Card from '../ui/Card'
import { EmptyState, Skeleton } from '../ui/Feedback'

interface TreeCollectionEntry {
  name: string
  documentCount?: number
}

export interface TreeDatabaseNode {
  name: string
  collections?: Array<string | TreeCollectionEntry>
}

export interface CollectionsChartProps {
  nodeTree?: TreeDatabaseNode[]
  loading?: boolean
}

const CollectionsChart = ({ nodeTree = [], loading = false }: CollectionsChartProps) => {
  const reducedMotion = useReducedMotion()
  const collections = (Array.isArray(nodeTree) ? nodeTree : [])
    .flatMap((db) =>
      (Array.isArray(db.collections) ? db.collections : []).map((collection) => {
        const isStr = typeof collection === 'string'
        const rawCount = isStr ? 0 : collection.documentCount
        return {
          name: isStr ? collection : collection.name,
          database: db.name,
          documents: typeof rawCount === 'number' && Number.isFinite(rawCount) ? Math.max(0, rawCount) : 0
        }
      })
    )
    .sort((a, b) => b.documents - a.documents)
  const visible = collections.slice(0, 8)
  const total = collections.reduce((sum, collection) => sum + collection.documents, 0)
  const largest = Math.max(1, ...visible.map((collection) => collection.documents))

  return (
    <Card className='min-w-0 overflow-hidden'>
      <header className='flex items-start gap-3 border-b border-ink-200 px-5 py-4'>
        <span className='grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-brand-100 bg-brand-50 text-brand-600'>
          <CollectionIcon className='h-5 w-5' aria-hidden='true' />
        </span>
        <div className='min-w-0 flex-1'>
          <h3 className='text-sm font-semibold text-ink-900'>Documents by collection</h3>
          <p className='mt-1 text-xs leading-5 text-ink-500'>Compare how many documents each collection contains.</p>
        </div>
      </header>
      {loading ? (
        <div className='space-y-5 p-5'>{[0, 1, 2].map((key) => <Skeleton key={key} className='h-12 w-full' />)}</div>
      ) : collections.length === 0 ? (
        <EmptyState icon={<CollectionIcon className='h-6 w-6' />} title='No collections yet' description='Your collection sizes will appear here as you add data.' className='py-10' />
      ) : (
        <>
          <div className='flex items-baseline justify-between gap-4 px-5 pb-2 pt-5'>
            <div className='flex items-baseline gap-2'>
              <span className='text-2xl font-semibold tracking-tight tabular-nums text-ink-900'>{total.toLocaleString()}</span>
              <span className='text-xs text-ink-500'>documents in total</span>
            </div>
            <span className='text-xs text-ink-500'>{collections.length} {collections.length === 1 ? 'collection' : 'collections'}</span>
          </div>
          <ol className='max-h-80 space-y-4 overflow-y-auto px-5 py-4'>
            {visible.map((collection) => (
              <li key={`${collection.database}/${collection.name}`} className='min-w-0'>
                <div className='mb-2 flex items-center justify-between gap-4'>
                  <div className='flex min-w-0 items-center gap-2.5'>
                    <DocumentTextIcon className='h-4 w-4 shrink-0 text-brand-600' aria-hidden='true' />
                    <div className='min-w-0'>
                      <p className='truncate text-sm font-medium text-ink-800' title={collection.name}>{collection.name}</p>
                      <p className='truncate text-xs text-ink-500' title={collection.database}>{collection.database}</p>
                    </div>
                  </div>
                  <p className='shrink-0 text-sm font-semibold tabular-nums text-ink-900'>
                    {collection.documents.toLocaleString()} <span className='text-xs font-normal text-ink-500'>{collection.documents === 1 ? 'document' : 'documents'}</span>
                  </p>
                </div>
                <div className='h-1.5 overflow-hidden rounded-full bg-ink-100' aria-hidden='true'>
                  <motion.div
                    className='h-full rounded-full bg-brand-500'
                    initial={false}
                    animate={{ width: `${(collection.documents / largest) * 100}%` }}
                    transition={{ duration: reducedMotion ? 0 : 0.35, ease: 'easeOut' }}
                  />
                </div>
              </li>
            ))}
          </ol>
          <p className='border-t border-ink-200 bg-ink-100/50 px-5 py-3 text-xs leading-5 text-ink-500'>
            {collections.length > 8 ? 'Showing the 8 largest collections. ' : ''}
            {total === 0 ? 'All collections are currently empty.' : 'Bar lengths are relative to the largest collection.'}
          </p>
        </>
      )}
    </Card>
  )
}

export default CollectionsChart
