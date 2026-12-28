import { useState, type FormEvent } from 'react'
import axios from 'axios'
import apiClient from '../../api/client'
import Modal from '../ui/Modal'
import Button from '../ui/Button'
import { Input } from '../ui/Field'

export interface CreateCollectionModalProps {
  isOpen: boolean
  onClose: () => void
  onCollectionCreated: (collectionName: string) => void
  databaseName: string
}

const CreateCollectionModal = ({
  isOpen,
  onClose,
  onCollectionCreated,
  databaseName
}: CreateCollectionModalProps) => {
  const [collectionName, setCollectionName] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState('')

  const handleClose = () => {
    setCollectionName('')
    setError('')
    setIsSubmitting(false)
    onClose()
  }

  const handleSubmit = async (e?: FormEvent) => {
    e?.preventDefault()

    if (!collectionName.trim()) {
      setError('Collection name is required')
      return
    }

    if (!/^[a-zA-Z0-9_]+$/.test(collectionName)) {
      setError(
        'Collection name can only contain letters, numbers, and underscores'
      )
      return
    }

    setIsSubmitting(true)
    setError('')

    try {
      const response = await apiClient.post<{ statusCode?: number }>('/api/collection/create-collection', {
        dbName: databaseName,
        collectionName
      })

      if (
        response.data.statusCode === 200 ||
        response.data.statusCode === 201
      ) {
        onCollectionCreated(collectionName)
        handleClose()
      } else {
        throw new Error('Failed to create collection')
      }
    } catch (err) {
      console.error('Error creating collection:', err)
      const msg =
        axios.isAxiosError<{ message?: string }>(err) && err.response?.data?.message
          ? err.response.data.message
          : 'Failed to create collection. Please try again.'
      setError(msg)
      setIsSubmitting(false)
    }
  }

  const FolderIcon = (
    <svg className='h-5 w-5' fill='none' viewBox='0 0 24 24' stroke='currentColor' strokeWidth={2}>
      <path strokeLinecap='round' strokeLinejoin='round' d='M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z' />
    </svg>
  )

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title='Create collection'
      subtitle={databaseName}
      icon={FolderIcon}
      size='md'
      footer={
        <>
          <Button variant='secondary' onClick={handleClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button onClick={() => void handleSubmit()} loading={isSubmitting} disabled={!collectionName.trim()}>
            Create collection
          </Button>
        </>
      }
    >
      <form onSubmit={handleSubmit} className='space-y-4'>
        <Input label='Database' value={databaseName} disabled mono className='opacity-70' />

        <Input
          label='Collection name'
          value={collectionName}
          onChange={(event) => setCollectionName(event.target.value)}
          placeholder='users'
          mono
          autoFocus
          error={error || undefined}
          hint='Letters, numbers and underscores only. AxioDB is schema-less, so there is nothing else to define.'
        />

        <button type='submit' className='hidden' aria-hidden='true' tabIndex={-1} />
      </form>
    </Modal>
  )
}

export default CreateCollectionModal
