import { useEffect, useId, useMemo, useState } from 'react'
import { ChevronRightIcon, CollectionIcon, DatabaseIcon } from '@heroicons/react/outline'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import Card from '../ui/Card'
import { EmptyState, Skeleton } from '../ui/Feedback'

interface NormalizedCollection {
  name: string
  documentCount: number | null
}

interface NormalizedDatabase {
  name: string
  collections: NormalizedCollection[]
  documentCount: number | null
}

type RawCollection = string | { name?: string; documentCount?: number }
type RawDatabase = string | { name?: string; collections?: RawCollection[] }

const numberFormat = new Intl.NumberFormat()

const countLabel = (total: number, noun: string): string =>
  `${numberFormat.format(total)} ${noun}${total === 1 ? '' : 's'}`

const readName = (entry: RawDatabase | RawCollection | null | undefined): string | undefined =>
  typeof entry === 'string' ? entry : entry?.name

const readDocumentCount = (collection: RawCollection): number | null => {
  if (typeof collection === 'string') return null
  const count = collection?.documentCount
  return typeof count === 'number' && Number.isFinite(count) && count >= 0 ? count : null
}

const readDatabase = (database: RawDatabase): NormalizedDatabase | null => {
  const name = readName(database)
  if (typeof name !== 'string' || !name) return null

  const source = typeof database === 'object' && database !== null && Array.isArray(database.collections)
    ? database.collections
    : []
  const collections = source.flatMap<NormalizedCollection>((entry) => {
    const collectionName = readName(entry)
    return typeof collectionName === 'string' && collectionName
      ? [{ name: collectionName, documentCount: readDocumentCount(entry) }]
      : []
  })
  const documentCount = collections.some((collection) => collection.documentCount === null)
    ? null
    : collections.reduce((total, collection) => total + (collection.documentCount ?? 0), 0)

  return { name, collections, documentCount }
}

interface DatabaseSectionProps {
  database: NormalizedDatabase
  isOpen: boolean
  onToggle: () => void
  reducedMotion: boolean | null
}

const DatabaseSection = ({ database, isOpen, onToggle, reducedMotion }: DatabaseSectionProps) => {
  const detailsId = useId()
  const { name, collections, documentCount } = database

  return (
    <li className={`rounded-xl border bg-white transition-colors ${isOpen ? 'border-brand-200' : 'border-ink-200'}`}>
      <button
        type='button'
        onClick={onToggle}
        aria-expanded={isOpen}
        aria-controls={detailsId}
        className={`flex w-full min-w-0 items-center gap-3 rounded-xl px-3 py-3 text-left transition-colors focus-visible:outline-offset-0 sm:gap-4 sm:px-4 ${
          isOpen ? 'bg-brand-50/60 hover:bg-brand-50' : 'hover:bg-ink-100'
        }`}
      >
        <span className='grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-100 text-brand-700'>
          <DatabaseIcon className='h-5 w-5' aria-hidden='true' />
        </span>
        <span className='min-w-0 flex-1'>
          <span className='block truncate text-sm font-semibold text-ink-900' title={name}>{name}</span>
          <span className='mt-0.5 flex flex-wrap items-center gap-x-2 text-xs leading-5 tabular-nums text-ink-600'>
            <span>{countLabel(collections.length, 'collection')}</span>
            <span aria-hidden='true'>·</span>
            <span>{documentCount === null ? 'Document count unavailable' : countLabel(documentCount, 'document')}</span>
          </span>
        </span>
        <ChevronRightIcon
          className={`h-4 w-4 shrink-0 transition-transform duration-200 ${isOpen ? 'rotate-90 text-brand-700' : 'text-ink-500'}`}
          aria-hidden='true'
        />
      </button>

      <div id={detailsId} aria-hidden={!isOpen}>
        <AnimatePresence initial={false}>
          {isOpen && (
            <motion.div
              key='collections'
              initial={{ height: reducedMotion ? 'auto' : 0, opacity: reducedMotion ? 1 : 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: reducedMotion ? 0 : 0.19, ease: [0.2, 0.8, 0.2, 1] }}
              className='overflow-hidden'
            >
              {collections.length === 0 ? (
                <p className='px-4 py-3 text-sm text-ink-600 sm:px-5'>No collections in this database.</p>
              ) : (
                <div className='px-3 pt-1 pb-2 sm:px-4'>
                  <div aria-hidden='true' className='flex justify-between gap-2 border-b border-ink-200 px-2 py-2 text-xs font-medium text-ink-500'>
                    <span>Collection</span>
                    <span>Documents</span>
                  </div>
                  <ul className='divide-y divide-ink-200/70'>
                    {collections.map((collection) => (
                      <li key={collection.name} className='flex min-w-0 items-center gap-2 rounded-sm px-2 py-2'>
                        <span className='grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-warn-50 text-warn-700'>
                          <CollectionIcon className='h-4 w-4' aria-hidden='true' />
                        </span>
                        <span className='min-w-0 flex-1 truncate text-[13px] text-ink-800' title={collection.name}>{collection.name}</span>
                        {collection.documentCount === null ? (
                          <span className='shrink-0 text-[13px] text-ink-500' title='Document count unavailable'>
                            <span aria-hidden='true'>—</span><span className='sr-only'>Document count unavailable</span>
                          </span>
                        ) : (
                          <span className='shrink-0 text-[13px] tabular-nums text-ink-700'>
                            {numberFormat.format(collection.documentCount)}<span className='sr-only'> documents</span>
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </li>
  )
}

export interface DatabaseTreeViewProps {
  treeDB?: RawDatabase[]
  loading?: boolean
}

const DatabaseTreeView = ({ treeDB = [], loading = false }: DatabaseTreeViewProps) => {
  const headingId = useId()
  const reducedMotion = useReducedMotion()
  const [expanded, setExpanded] = useState<Set<string> | null>(null)

  const tree = useMemo(
    () => (Array.isArray(treeDB) ? treeDB.map(readDatabase).filter((d): d is NormalizedDatabase => d !== null) : []),
    [treeDB]
  )
  const firstDatabase = tree[0]?.name

  useEffect(() => {
    if (firstDatabase) setExpanded((current) => current ?? new Set([firstDatabase]))
  }, [firstDatabase])

  const toggle = (name: string) => {
    setExpanded((current) => {
      const next = new Set(current ?? (firstDatabase ? [firstDatabase] : []))
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  return (
    <Card className='min-w-0 overflow-hidden' aria-busy={loading}>
      <header className='flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-ink-200 px-4 py-4 sm:px-5'>
        <h2 id={headingId} className='text-base font-semibold text-ink-900'>Database structure</h2>
        {loading ? (
          <Skeleton className='h-4 w-20' />
        ) : (
          <span className='text-[13px] tabular-nums text-ink-500'>{countLabel(tree.length, 'database')}</span>
        )}
      </header>

      {loading ? (
        <div className='space-y-2.5 bg-ink-100 p-3 sm:p-4' role='status'>
          <span className='sr-only'>Loading database structure</span>
          {[0, 1, 2].map((row) => (
            <div key={row} className='flex items-center gap-3 rounded-xl border border-ink-200 bg-white p-3 sm:gap-4 sm:px-4'>
              <Skeleton className='h-10 w-10 shrink-0 rounded-xl' />
              <div className='min-w-0 flex-1 space-y-2'>
                <Skeleton className='h-4 w-32 max-w-full' />
                <Skeleton className='h-3 w-44 max-w-full' />
              </div>
            </div>
          ))}
        </div>
      ) : tree.length === 0 ? (
        <EmptyState
          className='py-12'
          icon={<DatabaseIcon className='h-6 w-6' aria-hidden='true' />}
          title='No databases yet'
          description='Databases and their collections will appear here.'
        />
      ) : (
        <div role='region' aria-labelledby={headingId} tabIndex={0} className='max-h-[min(32rem,65vh)] overflow-y-auto bg-ink-100 focus-visible:outline-offset-[-3px]'>
          <ul className='space-y-2.5 p-3 sm:p-4'>
            {tree.map((database) => (
              <DatabaseSection
                key={database.name}
                database={database}
                isOpen={expanded?.has(database.name) ?? (database.name === firstDatabase)}
                onToggle={() => toggle(database.name)}
                reducedMotion={reducedMotion}
              />
            ))}
          </ul>
        </div>
      )}
    </Card>
  )
}

export default DatabaseTreeView
