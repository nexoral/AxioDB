import { useState, useEffect, useMemo, type FormEvent } from 'react'
import apiClient from '../../api/client'
import Modal from '../ui/Modal'
import Button from '../ui/Button'
import { Alert } from '../ui/Feedback'
import ObjectEditor from '../query/ObjectEditor'
import { formatLiteral, parseLiteral, validateDocument } from '../query/queryLanguage'
import type { DocumentRecord } from './DocumentCard'

export interface UpdateDocumentModalProps {
  isOpen: boolean
  onClose: () => void
  onDocumentUpdated: (doc: DocumentRecord) => void
  document: DocumentRecord | null
  databaseName: string
  collectionName: string
  fields?: string[]
}

const UpdateDocumentModal = ({
  isOpen,
  onClose,
  onDocumentUpdated,
  document,
  databaseName,
  collectionName,
  fields = []
}: UpdateDocumentModalProps) => {
  const [documentData, setDocumentData] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const candidateFields = useMemo(() => {
    const set = new Set(fields)
    if (document && typeof document === 'object') {
      Object.keys(document).forEach((k) => {
        if (k !== '_id' && k !== 'documentId' && k !== 'updatedAt') {
          set.add(k)
        }
      })
    }
    return Array.from(set)
  }, [fields, document])

  useEffect(() => {
    if (isOpen && document) {
      const { _id: _ignoredId, documentId: _ignoredDocId, updatedAt: _ignoredUpdated, ...docCopy } = document
      void _ignoredId
      void _ignoredDocId
      void _ignoredUpdated
      setDocumentData(formatLiteral(docCopy))
      setError('')
      setLoading(false)
    }
  }, [isOpen, document])

  const handleSubmit = async (e?: FormEvent) => {
    e?.preventDefault()
    setError('')

    try {
      const parsedData = parseLiteral(documentData) as Record<string, unknown>
      setLoading(true)

      const docId = String(document?._id || document?.documentId || '')
      const response = await apiClient.put<{ data?: { document?: DocumentRecord } }>(
        `/api/operation/update/by-id/?dbName=${encodeURIComponent(databaseName)}&collectionName=${encodeURIComponent(collectionName)}&documentId=${encodeURIComponent(docId)}`,
        { ...parsedData }
      )

      if (response.status === 200) {
        const updatedDocument: DocumentRecord = response.data.data?.document || {
          ...parsedData,
          documentId: document?.documentId,
          updatedAt: new Date().toISOString()
        }

        onDocumentUpdated(updatedDocument)
        onClose()
      } else {
        throw new Error('Failed to update document')
      }
    } catch (err) {
      const errorObj = err instanceof Error ? err : new Error(String(err))
      setError(
        errorObj.name === 'LiteralSyntaxError'
          ? errorObj.message
          : `Error updating document: ${errorObj.message}`
      )
      setLoading(false)
    }
  }

  const hasErrors = validateDocument(documentData).some((d) => d.severity === 'error')

  const PencilIcon = (
    <svg className='h-5 w-5' fill='none' viewBox='0 0 24 24' stroke='currentColor' strokeWidth={2}>
      <path strokeLinecap='round' strokeLinejoin='round' d='M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z' />
    </svg>
  )

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title='Update document'
      subtitle={document?.documentId}
      icon={PencilIcon}
      size='lg'
      footer={
        <>
          <Button variant='secondary' onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button onClick={() => void handleSubmit()} loading={loading} disabled={hasErrors}>
            Save changes
          </Button>
        </>
      }
    >
      <form onSubmit={handleSubmit}>
        <label className='mb-1.5 block text-sm font-medium text-ink-700'>Document</label>
        <ObjectEditor
          value={documentData}
          onChange={setDocumentData}
          onSubmit={hasErrors ? undefined : () => void handleSubmit()}
          fields={candidateFields}
        />
        <p className='mt-2 text-xs text-ink-500'>
          JavaScript object syntax - unquoted keys and single quotes are fine.{' '}
          <kbd className='rounded border border-ink-300 bg-ink-50 px-1 font-mono'>Ctrl</kbd>
          {' + '}
          <kbd className='rounded border border-ink-300 bg-ink-50 px-1 font-mono'>Enter</kbd>
          {' '}saves. documentId and updatedAt are managed by AxioDB.
        </p>
        {error && <Alert tone='danger' className='mt-3'>{error}</Alert>}
      </form>

      <Alert tone='warn' className='mt-4' title='Updates are a shallow merge'>
        Fields you list replace their existing values; fields you omit are left untouched.
        There is no $set or $inc - nested objects are replaced wholesale, not merged.
      </Alert>
    </Modal>
  )
}

export default UpdateDocumentModal
