import { useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'

export type ModalSize = 'sm' | 'md' | 'lg' | 'xl'
export type ModalTone = 'default' | 'danger'

const SIZES: Record<ModalSize, string> = {
  sm: 'max-w-md',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl'
}

interface ModalPanelProps {
  onClose?: () => void
  title: ReactNode
  subtitle?: ReactNode
  icon?: ReactNode
  size: ModalSize
  tone: ModalTone
  footer?: ReactNode
  dismissible: boolean
  children?: ReactNode
}

function ModalPanel ({ onClose, title, subtitle, icon, size, tone, footer, children, dismissible }: ModalPanelProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const headingId = useId()
  const descriptionId = useId()
  const reducedMotion = useReducedMotion()

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    const previousFocus = document.activeElement
    dialog.showModal()
    const firstField = dialog.querySelector<HTMLElement>('input:not([disabled]), textarea:not([disabled]), select:not([disabled])')
    firstField?.focus()
    return () => {
      dialog.close()
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus()
    }
  }, [])

  const requestClose = () => {
    if (dismissible) onClose?.()
  }

  return (
    <motion.dialog
      ref={dialogRef}
      aria-labelledby={headingId}
      aria-describedby={subtitle ? descriptionId : undefined}
      initial={{ opacity: 0, y: reducedMotion ? 0 : 8, scale: reducedMotion ? 1 : 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: reducedMotion ? 0 : 4, scale: reducedMotion ? 1 : 0.99 }}
      transition={{ duration: reducedMotion ? 0 : 0.18, ease: [0.2, 0.8, 0.2, 1] }}
      onCancel={(event) => { event.preventDefault(); requestClose() }}
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget) return
        const bounds = event.currentTarget.getBoundingClientRect()
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) requestClose()
      }}
      className={`app-dialog ${SIZES[size]}`}
    >
      <div className='flex shrink-0 items-start justify-between gap-4 border-b border-ink-200 px-6 py-5'>
        <div className='flex min-w-0 items-center gap-3'>
          {icon && <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${tone === 'danger' ? 'bg-danger-50 text-danger-600' : 'bg-brand-50 text-brand-600'}`}>{icon}</span>}
          <div className='min-w-0'>
            <h2 id={headingId} className='text-base font-semibold break-words'>{title}</h2>
            {subtitle && <p id={descriptionId} className='mt-1 break-words text-xs leading-relaxed text-ink-500'>{subtitle}</p>}
          </div>
        </div>
        {dismissible && (
          <button type='button' onClick={requestClose} aria-label='Close dialog' className='flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-ink-100 text-ink-500 transition-colors hover:bg-ink-200 hover:text-ink-900'>
            <svg className='h-3.5 w-3.5' fill='none' viewBox='0 0 24 24' stroke='currentColor' strokeWidth='2' aria-hidden='true'><path strokeLinecap='round' d='M6 18L18 6M6 6l12 12' /></svg>
          </button>
        )}
      </div>
      <div className='min-h-0 flex-1 overflow-y-auto overscroll-contain p-6 text-ink-700'>{children}</div>
      {footer && <div className='flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-ink-200 bg-ink-100/70 px-6 py-4'>{footer}</div>}
    </motion.dialog>
  )
}

export interface ModalProps {
  isOpen: boolean
  onClose?: () => void
  title: ReactNode
  subtitle?: ReactNode
  icon?: ReactNode
  size?: ModalSize
  tone?: ModalTone
  footer?: ReactNode
  dismissible?: boolean
  children?: ReactNode
}

const Modal = ({
  isOpen,
  onClose,
  title,
  subtitle,
  icon = null,
  size = 'md',
  tone = 'default',
  footer = null,
  dismissible = true,
  children
}: ModalProps) => createPortal(
  <AnimatePresence>
    {isOpen && <ModalPanel key='dialog' {...{ onClose, title, subtitle, icon, size, tone, footer, dismissible }}>{children}</ModalPanel>}
  </AnimatePresence>,
  document.body
)

export default Modal
