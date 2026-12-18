'use client'

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Badge } from '@/components/ui/Badge'
import { formatDate } from '@/lib/utils'
import { FileText, FolderOpen, Trash2, Upload } from 'lucide-react'
import type { ContractDetail, ContractDocument } from './types'

const DOC_TYPES: { value: string; label: string; color: string }[] = [
  { value: 'contract', label: 'Contract', color: 'bg-blue-100 text-blue-800' },
  { value: 'quote', label: 'Quote', color: 'bg-purple-100 text-purple-800' },
  { value: 'purchase_order', label: 'Purchase Order', color: 'bg-green-100 text-green-800' },
  { value: 'invoice', label: 'Invoice', color: 'bg-yellow-100 text-yellow-800' },
  { value: 'certificate', label: 'Certificate', color: 'bg-teal-100 text-teal-800' },
  { value: 'other', label: 'Other', color: 'bg-gray-100 text-gray-700' },
]

const ACCEPTED_EXTENSIONS = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'png', 'jpg', 'jpeg']
const MAX_FILE_SIZE = 10 * 1024 * 1024 // 10MB

function extensionOf(name: string): string {
  return name.split('.').pop()?.toLowerCase() ?? ''
}

function stripExtension(name: string): string {
  return name.replace(/\.[^/.]+$/, '')
}

// Unique storage path inside the 'contracts' bucket.
function documentPath(contractId: string, fileName: string): string {
  return `${contractId}/documents/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extensionOf(fileName)}`
}

// Best guess from the file name; the type can be changed after upload.
function guessDocType(fileName: string): string {
  const n = fileName.toLowerCase()
  if (/quot|proposal|estimate/.test(n)) return 'quote'
  if (/purchase.?order|(^|[^a-z])p\.?o([^a-z]|$)/.test(n)) return 'purchase_order'
  if (/invoice/.test(n)) return 'invoice'
  if (/cert/.test(n)) return 'certificate'
  return 'contract'
}

interface ContractDocumentsPanelProps {
  contract: ContractDetail
  documents: ContractDocument[]
  unavailable: boolean
}

export default function ContractDocumentsPanel({ contract, documents, unavailable }: ContractDocumentsPanelProps) {
  const router = useRouter()
  const supabase = createClient()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [dragOver, setDragOver] = useState(false)
  const [uploading, setUploading] = useState<string[]>([])
  const [error, setError] = useState('')
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)

  async function openFile(bucketPath: string) {
    const { data, error } = await supabase.storage.from('contracts').createSignedUrl(bucketPath, 60)
    if (error || !data) { setError(error?.message ?? 'Could not open the file.'); return }
    window.open(data.signedUrl, '_blank')
  }

  async function uploadFiles(incoming: FileList | File[]) {
    const list = Array.from(incoming)
    if (list.length === 0 || unavailable) return

    for (const f of list) {
      if (!ACCEPTED_EXTENSIONS.includes(extensionOf(f.name))) {
        setError(`"${f.name}" is an unsupported type. Use PDF, Word, Excel, PNG, or JPG.`)
        return
      }
      if (f.size > MAX_FILE_SIZE) {
        setError(`"${f.name}" is too large. Maximum size is 10MB.`)
        return
      }
    }

    setError('')
    setUploading(list.map((f) => f.name))

    for (const file of list) {
      const path = documentPath(contract.id, file.name)
      const { error: uploadError } = await supabase.storage.from('contracts').upload(path, file)
      if (uploadError) {
        setError(`Upload failed for "${file.name}": ${uploadError.message}`)
        break
      }
      const { data: urlData } = supabase.storage.from('contracts').getPublicUrl(path)
      const { error: insertError } = await supabase.from('service_contract_documents').insert({
        service_contract_id: contract.id,
        name: stripExtension(file.name),
        document_type: guessDocType(file.name),
        file_path: path,
        file_name: file.name,
        file_url: urlData.publicUrl,
        // File it under the term that is current right now, so it stays
        // identifiable once the contract is renewed.
        term_start: contract.start_date,
        term_end: contract.end_date,
      })
      if (insertError) {
        await supabase.storage.from('contracts').remove([path])
        setError(`Could not save "${file.name}": ${insertError.message}`)
        break
      }
    }

    setUploading([])
    router.refresh()
  }

  async function changeType(doc: ContractDocument, documentType: string) {
    const { error } = await supabase
      .from('service_contract_documents')
      .update({ document_type: documentType })
      .eq('id', doc.id)
    if (error) { setError(error.message); return }
    router.refresh()
  }

  async function deleteDocument(doc: ContractDocument) {
    setError('')
    const { error } = await supabase.from('service_contract_documents').delete().eq('id', doc.id)
    if (error) { setError(error.message); return }
    await supabase.storage.from('contracts').remove([doc.file_path])
    setConfirmDeleteId(null)
    router.refresh()
  }

  function termLabel(doc: ContractDocument): { label: string; prior: boolean } | null {
    if (!doc.term_start || !doc.term_end) return null
    return {
      label: `${formatDate(doc.term_start)} – ${formatDate(doc.term_end)}`,
      prior: doc.term_end < contract.start_date,
    }
  }

  const hasAny = documents.length > 0 || !!contract.file_path

  return (
    <section className="rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="flex items-center gap-2 border-b border-gray-200 px-6 py-4">
        <FolderOpen className="h-5 w-5 text-blue-600" />
        <h2 className="font-semibold text-gray-900">Contract Documents</h2>
        <span className="text-sm text-gray-400">({documents.length + (contract.file_path ? 1 : 0)})</span>
      </div>

      <div className="space-y-4 p-6">
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>
        )}

        {unavailable ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
            Document uploads need the <code className="font-mono text-xs">add_service_contract_documents.sql</code> migration
            to be run in Supabase. The contract&apos;s original file is still shown below.
          </div>
        ) : (
          <>
            <div
              onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
              onDragLeave={(e) => { e.preventDefault(); setDragOver(false) }}
              onDrop={(e) => {
                e.preventDefault()
                setDragOver(false)
                if (e.dataTransfer.files?.length) uploadFiles(e.dataTransfer.files)
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`flex cursor-pointer flex-col items-center gap-1.5 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors ${
                dragOver ? 'border-blue-400 bg-blue-50' : 'border-gray-300 hover:border-blue-400 hover:bg-blue-50'
              }`}
            >
              <Upload className={`h-7 w-7 ${dragOver ? 'text-blue-400' : 'text-gray-400'}`} />
              <p className="text-sm text-gray-700">
                <span className="font-medium text-blue-600">Drop contracts, quotes, POs</span> or click to browse
              </p>
              <p className="text-xs text-gray-500">PDF, Word, Excel, PNG, or JPG up to 10MB. Several at once is fine.</p>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg"
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) uploadFiles(e.target.files)
                e.target.value = ''
              }}
            />
            {uploading.length > 0 && (
              <p className="text-sm text-gray-500">Uploading {uploading.join(', ')}…</p>
            )}
          </>
        )}

        {!hasAny ? (
          <p className="text-sm text-gray-400">No documents yet.</p>
        ) : (
          <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
            {documents.map((doc) => {
              const term = termLabel(doc)
              const type = DOC_TYPES.find((t) => t.value === doc.document_type) ?? DOC_TYPES[DOC_TYPES.length - 1]
              return (
                <li key={doc.id} className="px-4 py-3">
                  <div className="flex items-start gap-3">
                    <FileText className="mt-0.5 h-5 w-5 shrink-0 text-blue-500" />
                    <div className="min-w-0 flex-1">
                      <button
                        onClick={() => openFile(doc.file_path)}
                        className="block max-w-full truncate text-left text-sm font-medium text-blue-700 hover:underline"
                        title={doc.file_name}
                      >
                        {doc.name}
                      </button>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-500">
                        <select
                          value={doc.document_type}
                          onChange={(e) => changeType(doc, e.target.value)}
                          className={`rounded-full border-0 py-0.5 pl-2 pr-6 text-xs font-medium ${type.color} focus:ring-1 focus:ring-blue-500`}
                          aria-label="Document type"
                        >
                          {DOC_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                        </select>
                        {term && (
                          <span className={term.prior ? 'text-gray-400' : ''}>
                            {term.prior ? 'Prior term: ' : 'Term: '}{term.label}
                          </span>
                        )}
                        <span>Added {formatDate(doc.created_at)}</span>
                      </div>
                    </div>
                    {confirmDeleteId === doc.id ? (
                      <div className="flex shrink-0 items-center gap-2 text-xs">
                        <button onClick={() => deleteDocument(doc)} className="font-medium text-red-600 hover:text-red-800">
                          Delete
                        </button>
                        <button onClick={() => setConfirmDeleteId(null)} className="text-gray-500 hover:text-gray-700">
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        onClick={() => setConfirmDeleteId(doc.id)}
                        className="shrink-0 text-gray-400 hover:text-red-500"
                        aria-label={`Delete ${doc.name}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </li>
              )
            })}
            {contract.file_path && contract.file_name && (
              <li className="px-4 py-3">
                <div className="flex items-start gap-3">
                  <FileText className="mt-0.5 h-5 w-5 shrink-0 text-blue-500" />
                  <div className="min-w-0 flex-1">
                    <button
                      onClick={() => openFile(contract.file_path!)}
                      className="block max-w-full truncate text-left text-sm font-medium text-blue-700 hover:underline"
                    >
                      {contract.file_name}
                    </button>
                    <div className="mt-1 flex items-center gap-2 text-xs text-gray-500">
                      <Badge className="bg-blue-100 text-blue-800">Contract</Badge>
                      <span>Attached on the contract form</span>
                    </div>
                  </div>
                </div>
              </li>
            )}
          </ul>
        )}
      </div>
    </section>
  )
}
