import { useState } from 'react'
import axios from 'axios'
import apiClient from '../../api/client'
import Modal from '../ui/Modal'
import Button from '../ui/Button'
import { Alert } from '../ui/Feedback'

export interface DeleteCollectionModalProps {
  isOpen: boolean
  onClose: () => void
  onCollectionDeleted: (collectionName: string) => void
  databaseName: string
  collectionName: string
}

const DeleteCollectionModal = ({
  isOpen,
  onClose,
  onCollectionDeleted,
  databaseName,
  collectionName
}: DeleteCollectionModalProps) => {
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState('')

  const handleClose = () => {
    setError('')
    setIsSubmitting(false)
    onClose()
  }

  const handleDelete = async () => {
    setIsSubmitting(true)
    setError('')

    try {
      const response = await apiClient.delete<{ statusCode?: number }>(
        `/api/collection/delete-collection/?dbName=${encodeURIComponent(databaseName)}&collectionName=${encodeURIComponent(collectionName)}`
      )

      if (response.data.statusCode === 200) {
        onCollectionDeleted(collectionName)
        handleClose()
      } else {
        throw new Error('Failed to delete collection')
      }
    } catch (err) {
      console.error('Error deleting collection:', err)
      const msg =
        axios.isAxiosError<{ message?: string }>(err) && err.response?.data?.message
          ? err.response.data.message
          : 'Failed to delete collection. Please try again.'
      setError(msg)
      setIsSubmitting(false)
    }
  }

  const WarningIcon = (
    <svg className='h-5 w-5' fill='none' viewBox='0 0 24 24' stroke='currentColor' strokeWidth={2}>
      <path strokeLinecap='round' strokeLinejoin='round' d='M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z' />
    </svg>
  )

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title='Delete collection'
      subtitle={`${databaseName} \u203a ${collectionName}`}
      icon={WarningIcon}
      tone='danger'
      size='md'
      footer={
        <>
          <Button variant='secondary' onClick={handleClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button variant='danger' onClick={handleDelete} loading={isSubmitting}>
            Delete permanently
          </Button>
        </>
      }
    >
      <Alert tone='danger' title='This cannot be undone'>
        Deleting <strong>{collectionName}</strong> removes every document it holds, along
        with its indexes.
      </Alert>

      {error && <Alert tone='danger' className='mt-4'>{error}</Alert>}
    </Modal>
  )
}

export default DeleteCollectionModal
