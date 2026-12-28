import { useEffect, useMemo, useRef, useState } from 'react'
import {
  LayoutGrid, List, RefreshCw, Pin, RotateCcw, Check, X, AlertCircle, Trash2, Edit3, Archive,
  User, Users, Copy, ArrowUpRight, CalendarClock, Plus, Search, Lock
} from 'lucide-react'
import type { Note, ChecklistItem, ActivityEntry, Role } from '../types'
import { enqueue, fetchActivity, fetchChecklist, toSheet } from '../services/sheetsApi'
import { addDays } from '../lib/dates'

export const isNoteOverdue = (n: Note, today: string) =>
  n.status === 'PENDIENTE' && !!n.date && n.date < today

export const formatNoteDateLabel = (d: string | undefined, today: string) => {
  if (!d) return 'Sin fecha'
  const clean = d.length >= 10 && /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : d
  const tomorrow = addDays(today, 1)
  if (clean === today) return 'Hoy'
  if (clean === tomorrow) return 'Mañana'
  try {
    const dt = new Date(clean + 'T12:00:00')
    if (isNaN(dt.getTime())) return clean
    return new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'short' }).format(dt)
  } catch {
    return clean
  }
}

type BoardProps = {
  notes: Note[]
  allMemberNotes: Note[]
  archivedCount: number
  today: string
  currentUser: Role
  filter: string
  setFilter: (f: string) => void
  counts: number[]
  query: string
  setQuery: (q: string) => void
  update: (id: string, data: Partial<Note>) => void
  removeNote: (id: string) => void
  select: (n: Note) => void
  onConvertToActivity: (n: Note) => void
  people: string[]
  activeMember: string
  setActiveMember: (m: string) => void
  onReorganize?: () => void
  onRefresh?: () => Promise<void> | void
  onNewNote?: () => void
}

const PRIO_ORDER: Record<string, number> = { URGENTE: 0, ALTA: 1, NORMAL: 2, BAJA: 3 }

export function BoardSection({
  notes,
  today,
  currentUser,
  filter,
  setFilter,
  counts,
  query,
  setQuery,
  update,
  removeNote,
  select,
  onConvertToActivity,
  people,
  activeMember,
  setActiveMember,
  onRefresh,
  onNewNote
}: BoardProps) {
  const isHistoryFilter = filter === 'Historial' || filter === 'Hechos' || filter === 'Archivados'
  const [viewMode, setViewMode] = useState<'board' | 'list'>(() => {
    if (isHistoryFilter) return 'list'
    try {
      const saved = localStorage.getItem('pizarra-view-mode')
      return saved === 'list' || saved === 'board' ? saved : 'board'
    } catch {
      return 'board'
    }
  })

  useEffect(() => {
    if (isHistoryFilter) {
      setViewMode('list')
    }
  }, [isHistoryFilter])

  const [isRefreshing, setIsRefreshing] = useState(false)
  const handleRefresh = async () => {
    if (!onRefresh || isRefreshing) return
    setIsRefreshing(true)
    try {
      await onRefresh()
    } finally {
      setTimeout(() => setIsRefreshing(false), 500)
    }
  }

  const [noteOrder, setNoteOrder] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('pizarra-note-order')
      const parsed = raw ? JSON.parse(raw) : []
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  })
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const [dropTargetId, setDropTargetId] = useState<string | null>(null)

  const saveOrder = (next: string[]) => {
    setNoteOrder(next)
    try { localStorage.setItem('pizarra-note-order', JSON.stringify(next)) } catch {}
  }

  const filterList = [
    { key: 'Pendientes', count: counts[1] },
    { key: 'Historial', count: counts[5] }
  ]

  // Orden prolijo: fijadas primero, luego orden manual del usuario (si existe), o prioridad + fecha.
  // Al renderizarse en CSS Grid, NUNCA se solapan ni se desarman.
  const orderedBoardNotes = useMemo(() => {
    const rank = new Map(noteOrder.map((id, i) => [id, i]))
    return [...notes].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
      const ra = rank.has(a.id) ? rank.get(a.id)! : 99999
      const rb = rank.has(b.id) ? rank.get(b.id)! : 99999
      if (ra !== rb) return ra - rb
      const pa = PRIO_ORDER[(a.priority || 'NORMAL').toUpperCase()] ?? 2
      const pb = PRIO_ORDER[(b.priority || 'NORMAL').toUpperCase()] ?? 2
      if (pa !== pb) return pa - pb
      if (a.date && b.date) return a.date.localeCompare(b.date)
      if (a.date) return -1
      if (b.date) return 1
      return (b.createdAt || '').localeCompare(a.createdAt || '')
    })
  }, [notes, noteOrder])

  const handleReorderNotes = (fromId: string, toId: string) => {
    if (!fromId || !toId || fromId === toId) return
    const ids = orderedBoardNotes.map(n => n.id)
    const fromIdx = ids.indexOf(fromId)
    const toIdx = ids.indexOf(toId)
    if (fromIdx < 0 || toIdx < 0) return
    const next = [...ids]
    const [moved] = next.splice(fromIdx, 1)
    next.splice(toIdx, 0, moved)
    saveOrder(next)
  }

  return (
    <section className="board-page">
      <div className="toolbar board-unified-toolbar">
        <div className="toolbar-left">
          <div className="board-scope-pills" aria-label="Pizarras">
            <button
              type="button"
              className={`board-scope-pill ${activeMember === 'Todos' ? 'active' : ''}`}
              onClick={() => setActiveMember('Todos')}
            >
              Todas
            </button>
            {people.map(p => {
              const isPrivate = p.trim().toUpperCase() === 'RAC'
              return (
                <button
                  key={p}
                  type="button"
                  className={`board-scope-pill ${activeMember === p ? 'active' : ''}`}
                  onClick={() => setActiveMember(p)}
                  title={isPrivate ? 'Pizarra privada del RAC' : `Pizarra ${p}`}
                >
                  {isPrivate && <Lock size={11} strokeWidth={2.2} />}
                  <span>{p}</span>
                </button>
              )
            })}
          </div>

          <span className="toolbar-divider" aria-hidden="true" />

          <div className="filter-chips">
            {filterList.map(item => (
              <button
                className={`filter-chip ${
                  (item.key === 'Historial' ? isHistoryFilter : !isHistoryFilter) ? 'chosen' : ''
                }`}
                onClick={() => {
                  setFilter(item.key)
                  if (item.key === 'Pendientes') {
                    try {
                      const saved = localStorage.getItem('pizarra-view-mode')
                      setViewMode(saved === 'list' ? 'list' : 'board')
                    } catch {
                      setViewMode('board')
                    }
                  }
                }}
                key={item.key}
              >
                <span>{item.key}</span>
                {typeof item.count === 'number' && item.count > 0 && (
                  <span className="chip-badge">{item.count}</span>
                )}
              </button>
            ))}
          </div>
        </div>

        <div className="toolbar-right">
          <div className="board-inline-search">
            <Search size={13} className="search-icon" />
            <input
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Buscar nota…"
              aria-label="Buscar nota"
            />
            {query && (
              <button type="button" onClick={() => setQuery('')} title="Limpiar búsqueda">
                <X size={12} />
              </button>
            )}
          </div>

          {onRefresh && (
            <button
              type="button"
              className="btn-board-icon-refresh"
              onClick={handleRefresh}
              disabled={isRefreshing}
              title="Actualizar desde Google Sheets"
              aria-label="Actualizar notas"
            >
              <RefreshCw size={14} strokeWidth={2} className={isRefreshing ? 'spin' : ''} />
            </button>
          )}

          <div className="segmented-control segmented-sm">
            <button
              type="button"
              className={viewMode === 'board' ? 'active' : ''}
              onClick={() => {
                setViewMode('board')
                try { localStorage.setItem('pizarra-view-mode', 'board') } catch {}
              }}
              title="Vista en Tablero de Notas"
            >
              <LayoutGrid size={13} strokeWidth={2} style={{ display: 'inline', verticalAlign: 'middle', marginRight: 4 }} />
              Tablero
            </button>
            <button
              type="button"
              className={viewMode === 'list' ? 'active' : ''}
              onClick={() => {
                setViewMode('list')
                try { localStorage.setItem('pizarra-view-mode', 'list') } catch {}
              }}
              title="Vista en Listado Ordenado"
            >
              <List size={13} strokeWidth={2} style={{ display: 'inline', verticalAlign: 'middle', marginRight: 4 }} />
              Listado
            </button>
          </div>

          {onNewNote && (
            <button
              type="button"
              className="btn-board-new-note"
              onClick={onNewNote}
              title="Crear nueva nota (Ctrl+N)"
            >
              <Plus size={15} strokeWidth={2.4} />
              <span>Nueva nota</span>
            </button>
          )}
        </div>
      </div>

      {viewMode === 'list' ? (
        <BoardListView
          notes={notes}
          filter={filter}
          today={today}
          currentUser={currentUser}
          update={update}
          removeNote={removeNote}
          select={select}
          onConvertToActivity={onConvertToActivity}
          activeMember={activeMember}
          setActiveMember={setActiveMember}
          onRefresh={onRefresh}
          isRefreshing={isRefreshing}
        />
      ) : (
        <div className="board-grid-scroll">
          {orderedBoardNotes.length ? (
            <div className="board-sticky-grid">
              {orderedBoardNotes.map((n: Note) => (
                <NoteCard
                  note={n}
                  today={today}
                  currentUser={currentUser}
                  update={update}
                  removeNote={removeNote}
                  select={select}
                  onConvertToActivity={onConvertToActivity}
                  people={people}
                  isDragging={draggedId === n.id}
                  isDropTarget={dropTargetId === n.id && draggedId !== n.id}
                  onDragStart={() => setDraggedId(n.id)}
                  onDragEnd={() => {
                    setDraggedId(null)
                    setDropTargetId(null)
                  }}
                  onDragOver={e => {
                    e.preventDefault()
                    if (draggedId && draggedId !== n.id) setDropTargetId(n.id)
                  }}
                  onDrop={e => {
                    e.preventDefault()
                    if (draggedId && draggedId !== n.id) {
                      handleReorderNotes(draggedId, n.id)
                    }
                    setDraggedId(null)
                    setDropTargetId(null)
                  }}
                  key={n.id}
                />
              ))}
            </div>
          ) : (
            <div className="empty board-grid-empty">
              <div className="empty-icon-wrap">
                <LayoutGrid size={32} strokeWidth={1.6} />
              </div>
              <h2>
                {activeMember !== 'Todos'
                  ? `No hay notas en ${activeMember}`
                  : query
                  ? 'No hay notas que coincidan'
                  : 'Tu pizarra está despejada'}
              </h2>
              <p>
                {query
                  ? 'Probá con otra palabra clave.'
                  : 'Tocá "+ Nueva nota" para anotar recordatorios o ideas.'}
              </p>
              {activeMember !== 'Todos' && (
                <button
                  className="btn-empty-switch"
                  onClick={() => setActiveMember('Todos')}
                >
                  <Users size={14} strokeWidth={2} />
                  <span>Ver todas las pizarras</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}

function NoteCard({
  note,
  today,
  currentUser,
  update,
  removeNote,
  select,
  onConvertToActivity,
  people,
  isDragging = false,
  isDropTarget = false,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop
}: {
  note: Note
  today: string
  currentUser: Role
  update: (id: string, data: Partial<Note>) => void
  removeNote: (id: string) => void
  select: (n: Note) => void
  onConvertToActivity: (n: Note) => void
  people: string[]
  isDragging?: boolean
  isDropTarget?: boolean
  onDragStart?: () => void
  onDragEnd?: () => void
  onDragOver?: (e: React.DragEvent) => void
  onDrop?: (e: React.DragEvent) => void
}) {
  const [showAssign, setShowAssign] = useState(false)
  const isOverdue = isNoteOverdue(note, today)

  return (
    <article
      className={`card card-grid-item ${note.color} ${note.status === 'HECHO' ? 'done' : ''} ${
        note.pinned ? 'is-pinned' : ''
      } ${isDragging ? 'dragging' : ''} ${isDropTarget ? 'is-drop-target' : ''}`}
      draggable
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onClick={() => select(note)}
    >
      <div className="cardtop">
        <div className="card-badge-row">
          {note.priority && note.priority.toUpperCase() !== 'NORMAL' && (
            <span className={`priority-pill priority-${note.priority.toLowerCase()}`}>
              <b className={`prio-dot ${note.priority}`} />
              {note.priority}
            </span>
          )}
          {note.category && note.category !== 'General' && (
            <span className="category-pill">{note.category}</span>
          )}
        </div>
        {note.pinned && (
          <span className="pin-badge" title="Nota fijada">
            <Pin size={12} strokeWidth={2.4} />
          </span>
        )}
      </div>

      <h3 className="card-title">{note.text}</h3>

      {note.status === 'HECHO' && note.completedAt && (
        <span className="note-completed-date">Hecha el {new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(note.completedAt))}</span>
      )}

      <div className="card-meta">
        <div className="card-meta-left">
          {(note.date || note.time) && (
            <span className={`date-badge ${isOverdue ? 'date-overdue' : ''}`}>
              {isOverdue && <AlertCircle size={12} strokeWidth={2.2} />}
              <span>{isOverdue ? 'Vencida' : formatNoteDateLabel(note.date, today)}</span>
              {note.time && <span className="meta-time">· {note.time}</span>}
            </span>
          )}
          {note.checklistCount && note.checklistCount > 0 ? (
            <span className="checklist-indicator">
              <Check size={11} /> {note.checklistDone || 0}/{note.checklistCount}
            </span>
          ) : null}
        </div>
        {currentUser === 'RAC' && (
          showAssign ? (
            <select
              autoFocus
              className="card-assignee-select"
              value={note.assignee || ''}
              onChange={e => {
                update(note.id, { assignee: e.target.value || undefined })
                setShowAssign(false)
              }}
              onBlur={() => setShowAssign(false)}
              onClick={e => e.stopPropagation()}
            >
              <option value="">Sin asignar</option>
              {(people || []).map((p: string) => (
                <option value={p} key={p}>
                  {p}
                </option>
              ))}
            </select>
          ) : (
            <button
              className={`assignee-pill assignee-pill-btn ${
                note.assignee ? '' : 'assignee-pill-empty'
              }`}
              title="Clic para cambiar pizarra"
              onClick={e => {
                e.stopPropagation()
                setShowAssign(true)
              }}
            >
              <User size={10} strokeWidth={2.2} />
              <span>{note.assignee || 'Asignar'}</span>
            </button>
          )
        )}
      </div>

      <div className="actions" onClick={e => e.stopPropagation()}>
        <button
          className="btn-action-status"
          onClick={() =>
            update(note.id, {
              status: note.status === 'PENDIENTE' ? 'HECHO' : 'PENDIENTE',
              completedAt: note.status === 'PENDIENTE' ? new Date().toISOString() : undefined
            })
          }
        >
          {note.status !== 'PENDIENTE' ? (
            <>
              <RotateCcw size={12} strokeWidth={2} /> Reabrir
            </>
          ) : (
            <>
              <Check size={13} strokeWidth={2.4} /> Hecho
            </>
          )}
        </button>
        <div className="actions-right">
          <button
            className="btn-action-icon"
            onClick={() => onConvertToActivity(note)}
            title="Convertir en actividad operativa"
          >
            <ArrowUpRight size={13} strokeWidth={2.2} />
          </button>
          <button className="btn-action-icon" onClick={() => select(note)} title="Editar nota">
            <Edit3 size={13} strokeWidth={2} />
          </button>
          <button
            className="btn-action-icon btn-action-delete"
            onClick={() => {
              if (window.confirm('¿Seguro que querés eliminar esta nota?')) {
                removeNote(note.id)
              }
            }}
            title="Eliminar nota"
          >
            <Trash2 size={13} strokeWidth={2} />
          </button>
        </div>
      </div>
    </article>
  )
}

export function NoteDetail({
  note,
  currentUser,
  update,
  removeNote,
  archiveNote,
  onConvertToActivity,
  people,
  addPerson,
  close,
  setNotes
}: {
  note: Note
  currentUser: Role
  update: (id: string, data: Partial<Note>) => void
  removeNote: (id: string) => void
  archiveNote: (id: string) => void
  onConvertToActivity: (n: Note) => void
  people: string[]
  addPerson: (name: string) => void
  close: () => void
  setNotes: React.Dispatch<React.SetStateAction<Note[]>>
}) {
  const [f, setF] = useState(note)
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving'>('saved')
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [items, setItems] = useState<ChecklistItem[]>([])
  const [activity, setActivity] = useState<ActivityEntry[]>([])
  const [newChecklist, setNewChecklist] = useState('')

  useEffect(() => {
    setF(note)
    fetchChecklist(note.id).then(setItems).catch(() => {})
    fetchActivity(note.id).then(setActivity).catch(() => {})
  }, [note])

  const save = (x: Partial<Note>) => {
    setF(old => ({ ...old, ...x }))
    setSaveStatus('saving')
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => {
      update(note.id, x)
      setSaveStatus('saved')
    }, 350)
  }

  const colors = ['yellow', 'blue', 'green', 'rose', 'violet', 'peach', 'teal']

  return (
    <aside className="detail-panel">
      <div className="detail-header">
        <div className="detail-header-left">
          <small className="modal-tag">DETALLE DE NOTA</small>
          <span
            className={`save-badge ${
              saveStatus === 'saving' ? 'save-badge-saving' : 'save-badge-saved'
            }`}
          >
            <span className="save-badge-dot" />
            {saveStatus === 'saving' ? 'Guardando…' : 'Guardado'}
          </span>
        </div>
        <div className="detail-header-actions">
          <button
            type="button"
            onClick={() => onConvertToActivity(f)}
            title="Convertir en actividad operativa"
            className="btn-convert-note"
          >
            <ArrowUpRight size={14} strokeWidth={2.2} />
            <span>Convertir en actividad</span>
          </button>
          <button
            onClick={() => {
              const dup: Note = {
                ...f,
                id: crypto.randomUUID(),
                text: f.text + ' (copia)',
                createdAt: new Date().toISOString(),
                completedAt: undefined,
                pinned: false
              }
              setNotes(x => [...x, dup])
              enqueue('createNote', undefined, toSheet(dup))
              close()
            }}
            title="Duplicar nota"
            className="panel-icon-btn"
          >
            <Copy size={16} strokeWidth={2.2} />
          </button>
          <button
            className={`panel-icon-btn ${f.pinned ? 'is-active-pin' : ''}`}
            onClick={() => save({ pinned: !f.pinned })}
            title={f.pinned ? 'Desfijar de la pizarra' : 'Fijar en la pizarra'}
          >
            <Pin size={16} strokeWidth={2.2} />
          </button>
          <button className="panel-close-btn" onClick={close} title="Cerrar panel">
            <X size={18} strokeWidth={2} />
          </button>
        </div>
      </div>

      <div className="detail-content">
        <textarea
          className="detail-title-input"
          value={f.text}
          onChange={e => save({ text: e.target.value })}
          placeholder="Título de la nota..."
        />
        <textarea
          className="desc-input"
          placeholder="Agregá notas adicionales o descripción…"
          value={f.description || ''}
          onChange={e => save({ description: e.target.value })}
        />

        <div className="detail-fields-card">
          <label className="field-row">
            <span className="field-label">Fecha</span>
            <input
              type="date"
              className="field-input"
              value={f.date || ''}
              onChange={e => save({ date: e.target.value || undefined })}
            />
          </label>
          <label className="field-row">
            <span className="field-label">Hora</span>
            <input
              type="time"
              className="field-input"
              value={f.time || ''}
              onChange={e => save({ time: e.target.value || undefined })}
            />
          </label>
          <label className="field-row">
            <span className="field-label">Categoría</span>
            <select
              className="field-select"
              value={f.category}
              onChange={e => save({ category: e.target.value })}
            >
              {['General', 'Calidad', 'Ventas', 'Postventa', 'Personal', 'Ideas'].map(x => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <label className="field-row">
            <span className="field-label">Prioridad</span>
            <select
              className="field-select"
              value={f.priority}
              onChange={e => save({ priority: e.target.value })}
            >
              {['BAJA', 'NORMAL', 'ALTA', 'URGENTE'].map(x => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          {currentUser === 'RAC' && (
          <label className="field-row">
            <span className="field-label">Responsable</span>
            <select
              className="field-select"
              value={f.assignee || ''}
              onChange={e => {
                if (e.target.value === '__add__') {
                  const name = window.prompt('Nombre de la persona:')
                  if (name && name.trim()) {
                    addPerson(name.trim())
                    save({ assignee: name.trim() })
                  }
                } else {
                  save({ assignee: e.target.value || undefined })
                }
              }}
            >
              <option value="">Sin asignar</option>
              {people.map((p: string) => (
                <option value={p} key={p}>
                  {p}
                </option>
              ))}
              <option value="__add__">+ Agregar persona...</option>
            </select>
          </label>
          )}
        </div>

        <div className="checklist-section">
          <span className="detail-section-title">Checklist</span>
          {items.map(item => (
            <div className="checklist-item" key={item.id}>
              <input
                type="checkbox"
                checked={item.done}
                onChange={() => {
                  setItems(x => x.map(i => (i.id === item.id ? { ...i, done: !i.done } : i)))
                  enqueue('updateChecklistItem', item.id, { COMPLETADO: !item.done })
                }}
              />
              <span style={{ textDecoration: item.done ? 'line-through' : 'none', flex: 1 }}>
                {item.text}
              </span>
              <button
                className="btn-detail-action btn-detail-danger"
                onClick={() => {
                  setItems(x => x.filter(i => i.id !== item.id))
                  enqueue('deleteChecklistItem', item.id)
                }}
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
          <div className="checklist-add-row">
            <input
              value={newChecklist}
              onChange={e => setNewChecklist(e.target.value)}
              placeholder="Nuevo ítem..."
              onKeyDown={e => {
                if (e.key === 'Enter' && newChecklist.trim()) {
                  const item: ChecklistItem = {
                    id: crypto.randomUUID(),
                    noteId: note.id,
                    text: newChecklist.trim(),
                    done: false,
                    order: items.length
                  }
                  setItems(x => [...x, item])
                  setNewChecklist('')
                  enqueue('createChecklistItem', item.id, {
                    ID: item.id,
                    NOTA_ID: note.id,
                    TEXTO: item.text,
                    COMPLETADO: false,
                    ORDEN: item.order
                  })
                }
              }}
            />
          </div>
        </div>

        <div className="activity-section">
          <span className="detail-section-title">Actividad reciente</span>
          <div className="activity-timeline">
            {activity.map(a => (
              <div className="activity-item" key={a.id}>
                <span className="activity-dot" />
                <div className="activity-text">
                  <b>{a.actor || 'Sistema'}</b> {a.action} {a.detail}
                  <div className="activity-date">{new Date(a.createdAt).toLocaleString()}</div>
                </div>
              </div>
            ))}
            {activity.length === 0 && (
              <span style={{ fontSize: 12, color: '#666' }}>No hay actividad reciente.</span>
            )}
          </div>
        </div>

        <div className="color-section">
          <span className="field-label">Color de tarjeta</span>
          <div className="colors-palette">
            {colors.map(c => (
              <button
                className={`color-picker-btn ${c} ${f.color === c ? 'color-active' : ''}`}
                onClick={() => save({ color: c })}
                key={c}
                title={c}
              />
            ))}
          </div>
        </div>

        <div className="detail-footer-actions">
          <button
            className={`btn-complete ${f.status === 'HECHO' ? 'complete-reopen' : ''}`}
            onClick={() =>
              save({
                status: f.status === 'HECHO' ? 'PENDIENTE' : 'HECHO',
                completedAt: f.status === 'HECHO' ? undefined : new Date().toISOString()
              })
            }
          >
            {f.status === 'HECHO' ? (
              <>
                <RotateCcw size={16} strokeWidth={2} />
                <span>Reabrir nota</span>
              </>
            ) : (
              <>
                <Check size={16} strokeWidth={2.4} />
                <span>Marcar como hecha</span>
              </>
            )}
          </button>

          <div className="detail-secondary-actions">
            <button
              className="btn-detail-action"
              onClick={() => {
                if (window.confirm('¿Archivar esta nota? Podrás consultarla en el filtro Archivados.')) {
                  archiveNote(f.id)
                }
              }}
              title="Archivar nota"
            >
              <Archive size={15} strokeWidth={2} />
              <span>Archivar</span>
            </button>
            <button
              className="btn-detail-action btn-detail-danger"
              onClick={() => {
                if (
                  window.confirm(
                    '¿Eliminar definitivamente esta nota? Esta acción no se puede deshacer.'
                  )
                ) {
                  removeNote(f.id)
                }
              }}
              title="Eliminar definitivamente"
            >
              <Trash2 size={15} strokeWidth={2} />
              <span>Eliminar</span>
            </button>
          </div>
        </div>
      </div>
    </aside>
  )
}



function formatCompletedDate(isoString: string): string {
  try {
    const d = new Date(isoString)
    if (isNaN(d.getTime())) return isoString
    return new Intl.DateTimeFormat('es-AR', {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    }).format(d)
  } catch {
    return isoString
  }
}

function BoardListView({
  notes,
  filter,
  today,
  currentUser,
  update,
  removeNote,
  select,
  onConvertToActivity,
  activeMember,
  setActiveMember,
  onRefresh,
  isRefreshing
}: {
  notes: Note[]
  filter: string
  today: string
  currentUser: Role
  update: (id: string, data: Partial<Note>) => void
  removeNote: (id: string) => void
  select: (n: Note) => void
  onConvertToActivity: (n: Note) => void
  activeMember: string
  setActiveMember: (m: string) => void
  onRefresh?: () => Promise<void> | void
  isRefreshing?: boolean
}) {
  const isHistory = filter === 'Historial' || filter === 'Hechos' || filter === 'Archivados'
  const sortedNotes = useMemo(() => {
    return [...notes].sort((a, b) => {
      if (isHistory) {
        const da = a.completedAt ? new Date(a.completedAt).getTime() : 0
        const db = b.completedAt ? new Date(b.completedAt).getTime() : 0
        if (db !== da) return db - da
      }
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
      if (a.date && b.date) return a.date.localeCompare(b.date)
      if (a.date && !b.date) return -1
      if (!a.date && b.date) return 1
      return (b.createdAt || '').localeCompare(a.createdAt || '')
    })
  }, [notes, isHistory])

  if (notes.length === 0) {
    return (
      <div className="board-list-empty">
        <div className="empty-icon-wrap">
          <List size={32} strokeWidth={1.6} />
        </div>
        <h2>No hay notas en esta vista</h2>
        <p>
          {activeMember !== 'Todos'
            ? `No hay notas asignadas a ${activeMember} con el filtro seleccionado.`
            : 'Probá seleccionando otro filtro o categoría.'}
        </p>
        {activeMember !== 'Todos' && (
          <button className="btn-empty-switch" onClick={() => setActiveMember('Todos')}>
            <Users size={14} strokeWidth={2} />
            <span>Ver todas las notas (General)</span>
          </button>
        )}
      </div>
    )
  }

  return (
    <div className="board-list-wrapper">
      <div className="board-list-container">
        <div className="board-list-header">
          <div>
            <h2 className="board-list-title">
              {isHistory ? `Historial (${notes.length})` : `Pendientes (${notes.length})`}
            </h2>
            <p className="board-list-subtitle">
              {isHistory
                ? 'Notas realizadas y archivadas ordenadas por fecha.'
                : 'Notas pendientes en listado ordenado.'}
            </p>
          </div>
          {onRefresh && (
            <button
              type="button"
              className="btn-list-action"
              onClick={() => void onRefresh()}
              disabled={isRefreshing}
              title="Sincronizar con Google Sheets"
            >
              <RefreshCw size={13} strokeWidth={2.2} className={isRefreshing ? 'spin' : ''} />
              <span>{isRefreshing ? 'Actualizando…' : 'Actualizar'}</span>
            </button>
          )}
        </div>

        <div className="board-list-items">
          {sortedNotes.map((n: Note) => {
            const isOverdue = isNoteOverdue(n, today)
            const isDone = n.status === 'HECHO'
            return (
              <div
                key={n.id}
                className={`board-list-row note-border-${n.color} ${isDone ? 'is-done' : ''}`}
                onClick={() => select(n)}
              >
                <button
                  type="button"
                  className={`board-list-check-btn ${isDone ? 'done' : ''}`}
                  onClick={e => {
                    e.stopPropagation()
                    update(n.id, {
                      status: isDone ? 'PENDIENTE' : 'HECHO',
                      completedAt: isDone ? undefined : new Date().toISOString()
                    })
                  }}
                  title={isDone ? 'Reabrir nota (volver a Pendientes)' : 'Marcar como hecha'}
                >
                  {isDone ? <Check size={14} strokeWidth={2.6} /> : <span className="check-ring" />}
                </button>

                <div className="board-list-content">
                  <div className="board-list-text-row">
                    <span className={`board-list-text ${isDone ? 'done-text' : ''}`}>
                      {n.text}
                    </span>
                    {n.pinned && (
                      <span className="pinned-badge" title="Nota fijada">
                        <Pin size={11} strokeWidth={2.4} />
                      </span>
                    )}
                  </div>

                  {n.description && (
                    <p className="board-list-desc">
                      {n.description}
                    </p>
                  )}

                  <div className="board-list-meta">
                    {isDone && n.completedAt && (
                      <span className="list-meta-pill completed-pill">
                        <Check size={11} strokeWidth={2.4} />
                        Hecha el {formatCompletedDate(n.completedAt)}
                      </span>
                    )}

                    {(n.date || n.time) && (
                      <span className={`list-meta-pill ${isOverdue ? 'meta-overdue' : ''}`}>
                        <CalendarClock size={11} strokeWidth={2} />
                        {formatNoteDateLabel(n.date, today)}
                        {n.time ? ` · ${n.time}` : ''}
                      </span>
                    )}

                    {n.priority && n.priority.toUpperCase() !== 'NORMAL' && (
                      <span className={`list-meta-pill priority-${n.priority.toLowerCase()}`}>
                        <b className={`prio-dot ${n.priority}`} />
                        {n.priority}
                      </span>
                    )}

                    {n.category && n.category !== 'General' && (
                      <span className="list-meta-pill category-pill">
                        {n.category}
                      </span>
                    )}

                    {currentUser === 'RAC' && n.assignee && (
                      <span className="list-meta-pill assignee-pill">
                        <User size={11} strokeWidth={2} />
                        {n.assignee}
                      </span>
                    )}
                  </div>
                </div>

                <div className="board-list-actions" onClick={e => e.stopPropagation()}>
                  <button
                    type="button"
                    className="btn-list-action"
                    onClick={() =>
                      update(n.id, {
                        status: isDone ? 'PENDIENTE' : 'HECHO',
                        completedAt: isDone ? undefined : new Date().toISOString()
                      })
                    }
                    title={isDone ? 'Reabrir nota' : 'Marcar como Hecha'}
                  >
                    {isDone ? <RotateCcw size={12} strokeWidth={2} /> : <Check size={13} strokeWidth={2.2} />}
                    <span>{isDone ? 'Reabrir' : 'Hecho'}</span>
                  </button>

                  <button
                    type="button"
                    className="btn-list-icon"
                    onClick={() => onConvertToActivity(n)}
                    title="Convertir en actividad operativa"
                  >
                    <ArrowUpRight size={14} strokeWidth={2.2} />
                  </button>

                  <button
                    type="button"
                    className="btn-list-icon"
                    onClick={() => select(n)}
                    title="Editar nota"
                  >
                    <Edit3 size={14} strokeWidth={2} />
                  </button>

                  <button
                    type="button"
                    className="btn-list-icon btn-list-delete"
                    onClick={() => {
                      if (window.confirm('¿Seguro que querés eliminar esta nota?')) {
                        removeNote(n.id)
                      }
                    }}
                    title="Eliminar nota"
                  >
                    <Trash2 size={14} strokeWidth={2} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
