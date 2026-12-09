import Header from '@/components/layout/Header'
import UploadClient from './UploadClient'

export const dynamic = 'force-dynamic'

const COLUMNS: [string, string][] = [
  ['A', 'Item (required)'],
  ['B', 'Brand'],
  ['C', 'Vendor'],
  ['D', 'Catalog #'],
  ['E', 'Current Quantity (number)'],
  ['F', 'Minimum Quantity (number)'],
  ['G', 'Maximum Quantity (number)'],
  ['H', 'Cycle Count Interval in days (optional)'],
  ['I', 'Order Frequency Period in days (optional)'],
]

const SAMPLE = [
  ['Test Tube', 'Acme', 'Lab Supplies Co', 'TT-001', '50', '20', '100'],
  ['Beaker', 'Pyrex', 'Science Warehouse', 'BK-500', '25', '10', '50'],
]

export default function InventoryUploadPage() {
  return (
    <div>
      <Header title="Upload Inventory" subtitle="Add items in bulk from an Excel file" />
      <div className="mx-auto max-w-4xl space-y-6 p-4 sm:p-6">
        <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold text-gray-900">Instructions</h2>
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-gray-700">
            <li>
              Prepare your Excel file with the following columns in order:
              <ul className="mt-2 grid grid-cols-1 gap-1 sm:grid-cols-2">
                {COLUMNS.map(([col, label]) => (
                  <li key={col}>
                    <strong>Column {col}:</strong> {label}
                  </li>
                ))}
              </ul>
            </li>
            <li>The first row should contain headers and will be skipped.</li>
            <li>Empty quantities use the defaults from Settings. Every row is added as a new item.</li>
            <li>Only .xlsx and .xls files are accepted.</li>
          </ol>
        </div>

        <UploadClient />

        <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
          <h2 className="mb-3 text-base font-semibold text-gray-900">Excel Template Format</h2>
          <div className="overflow-x-auto rounded-lg border border-gray-200">
            <table className="min-w-full divide-y divide-gray-200 text-sm">
              <thead className="bg-gray-50">
                <tr>
                  {['Item', 'Brand', 'Vendor', 'Catalog #', 'Current Quantity', 'Minimum Quantity', 'Max Quantity'].map((h) => (
                    <th key={h} className="whitespace-nowrap px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {SAMPLE.map((row) => (
                  <tr key={row[0]}>
                    {row.map((cell, i) => (
                      <td key={i} className="whitespace-nowrap px-3 py-2 text-gray-700">
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  )
}
