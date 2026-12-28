import { CollectionIcon } from '@heroicons/react/outline'
import { useEffect, useState } from 'react'

export interface TotalCollectionsCardProps {
  totalCollections: number
}

const TotalCollectionsCard = ({ totalCollections }: TotalCollectionsCardProps) => {
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const timer = window.setTimeout(() => setLoading(false), 600)
    return () => window.clearTimeout(timer)
  }, [])

  return (
    <div className='bg-white rounded-lg shadow-md p-6 hover:shadow-lg transition-shadow'>
      <div className='flex justify-between'>
        <div>
          {loading ? (
            <div className='h-8 mt-2 bg-ink-200 rounded animate-pulse w-16' />
          ) : (
            <p className='text-2xl font-bold text-indigo-600 mt-2'>
              {totalCollections}{' '}
              {totalCollections <= 1 ? 'Collection' : 'Collections'}
            </p>
          )}
        </div>
        <div className='p-3 bg-indigo-100 rounded-full'>
          <CollectionIcon className='h-8 w-8 text-indigo-600' />
        </div>
      </div>
    </div>
  )
}

export default TotalCollectionsCard
