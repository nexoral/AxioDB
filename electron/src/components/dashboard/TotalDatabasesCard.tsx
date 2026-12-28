import { DatabaseIcon } from '@heroicons/react/outline'
import { useEffect, useState } from 'react'

export interface TotalDatabasesCardProps {
  totalDatabases: number
}

const TotalDatabasesCard = ({ totalDatabases }: TotalDatabasesCardProps) => {
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const timer = window.setTimeout(() => setLoading(false), 1000)
    return () => window.clearTimeout(timer)
  }, [])

  return (
    <div className='bg-white rounded-lg shadow-md p-6 hover:shadow-lg transition-shadow'>
      <div className='flex justify-between'>
        <div>
          {loading ? (
            <div className='h-8 mt-2 bg-ink-200 rounded animate-pulse w-16 text-center' />
          ) : (
            <p className='text-2xl font-bold text-brand-700 mt-2 text-center'>
              {totalDatabases <= 1
                ? `${totalDatabases} Database`
                : `${totalDatabases} Databases`}
            </p>
          )}
        </div>
        <div className='p-3 bg-info-50 rounded-full'>
          <DatabaseIcon className='h-8 w-8 text-brand-700' />
        </div>
      </div>
    </div>
  )
}

export default TotalDatabasesCard
