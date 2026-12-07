import { useState } from 'react'
import { ListFilter, Search } from 'lucide-react'
import { type Entry, type Ledger } from '../domain'
import { Empty, EntryRow, entryRows, typeName } from './common'
export function History({
  book,
  month,
  onEdit,
}: {
  book: Ledger
  month: string
  onEdit: (e: Entry) => void
}) {
  const [type, setType] = useState(''),
    [tag, setTag] = useState(''),
    [query, setQuery] = useState('')
  const rows = entryRows(book, month).filter(
    (e) =>
      (!type || e.type === type) &&
      (!tag || e.tagIds.includes(tag)) &&
      e.note.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  )
  const groups = new Map<string, Entry[]>()
  for (const row of rows) {
    if (!groups.has(row.date)) groups.set(row.date, [])
    groups.get(row.date)!.push(row)
  }
  return (
    <section className="panel history">
      <div className="history-filters">
        <label className="search">
          <Search size={17} />
          <input
            placeholder="搜索备注"
            aria-label="搜索备注"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <div className="filter-select">
          <ListFilter size={16} />
          <select aria-label="流水类型筛选" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">所有类型</option>
            {Object.entries(typeName).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <select aria-label="标签筛选" value={tag} onChange={(e) => setTag(e.target.value)}>
            <option value="">所有标签</option>
            {book.tags
              .filter((t) => !t.deleted)
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
          </select>
        </div>
      </div>
      <div className="history-count">共 {rows.length} 笔流水</div>
      {Array.from(groups, ([day, entries]) => (
        <div key={day}>
          <h3 className="group-date">{day.replaceAll('-', ' / ')}</h3>
          {entries.map((e) => (
            <EntryRow key={e.id} entry={e} book={book} open={onEdit} />
          ))}
        </div>
      ))}
      {!rows.length && (
        <Empty title="没有符合条件的流水">可以切换月份、调整筛选，或记一笔新的流水。</Empty>
      )}
    </section>
  )
}
