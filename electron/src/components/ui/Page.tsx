import type { ReactNode } from 'react'

export interface PageProps {
  className?: string
  children?: ReactNode
}

const Page = ({ className = '', children }: PageProps) => (
  <div className={`mx-auto w-full max-w-[120rem] px-4 py-8 sm:px-6 lg:px-8 ${className}`}>
    {children}
  </div>
)

export interface PageHeaderProps {
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  children?: ReactNode
  className?: string
}

export const PageHeader = ({ title, description, action, children, className = '' }: PageHeaderProps) => (
  <header className={`mb-8 ${className}`}>
    {children}
    <div className='flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between'>
      <div className='min-w-0'>
        <h1 className='text-2xl font-bold tracking-tight text-ink-900 sm:text-3xl'>{title}</h1>
        {description && <p className='mt-1 text-sm text-ink-500'>{description}</p>}
      </div>
      {action}
    </div>
  </header>
)

export interface ProseProps {
  className?: string
  children?: ReactNode
}

export const Prose = ({ className = '', children }: ProseProps) => (
  <div className={`max-w-[70ch] ${className}`}>{children}</div>
)

export default Page
