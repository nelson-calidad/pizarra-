import { useEffect, useMemo, useRef, useState } from 'react'
import {
  LayoutGrid, List, RefreshCw, Pin, RotateCcw, Check, X, AlertCircle, Trash2, Edit3, Archive,
  User, Users, Copy, Focus, ArrowUpRight, History, CalendarClock, Plus, Search, Lock
} from 'lucide-react'
import type { Note, ChecklistItem, ActivityEntry } from '../types'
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

export function BoardSection({
  notes,
  archivedCount,
  today,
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
  onReorganize,
  onRefresh,
  onNewNote
}: BoardProps) {
  const [viewMode, setViewMode] = useState<'board' | 'list'>(() => {
    if (filter === 'Hechos' || filter === 'Archivados' || filter === 'Todos') return 'list'
    try {
      const saved = localStorage.getItem('pizarra-view-mode')
      return saved === 'list' || saved === 'board' ? saved : 'board'
    } catch {
      return 'board'
    }
  })

  // Al seleccionar Hechos, Archivados o Todos, cambiar automáticamente a vista de listado
  useEffect(() => {
    if (filter === 'Hechos' || filter === 'Archivados' || filter === 'Todos') {
      setViewMode('list')
    }
  }, [filter])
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
  const [scale, setScale] = useState(() => {
    const saved = Number(localStorage.getItem('pizarra-zoom'))
    return Number.isFinite(saved) && saved >= 0.7 && saved <= 1.4 ? saved : 1
  })
  const [pan, setPan] = useState<{ x: number; y: number }>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('pizarra-pan') || '{}')
      return Number.isFinite(saved.x) && Number.isFinite(saved.y) ? saved : { x: 0, y: 0 }
    } catch { return { x: 0, y: 0 } }
  })
  const [isPanning, setIsPanning] = useState(false)
  const [showActivityLog, setShowActivityLog] = useState(false)
  const panStart = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const boardRef = useRef<HTMLDivElement>(null)

  useEffect(() => { localStorage.setItem('pizarra-zoom', String(scale)) }, [scale])
  useEffect(() => { localStorage.setItem('pizarra-pan', JSON.stringify(pan)) }, [pan])

  const filterList = [
    { key: 'Pendientes', count: counts[1] },
    { key: 'Hoy', count: counts[2] },
    { key: 'Vencidos', count: counts[3] },
    { key: 'Fijadas', count: counts[4] },
    { key: 'Todos', count: counts[0] },
    { key: 'Hechos', count: counts[5] },
    { key: 'Archivados', count: archivedCount }
  ]

  const handleWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) {
      e.preventDefault()
      const delta = e.deltaY < 0 ? 0.05 : -0.05
      setScale(s => Math.min(1.4, Math.max(0.7, Number((s + delta).toFixed(2)))))
    } else {
      setPan(p => ({
        x: Math.max(-1200, Math.min(1200, p.x - e.deltaX)),
        y: Math.max(-1000, Math.min(1000, p.y - e.deltaY))
      }))
    }
  }

  const handlePointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('.card, button, select, input, textarea, .toolbar')) return
    panStart.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y }
    setIsPanning(true)
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!panStart.current || !isPanning) return
    const dx = e.clientX - panStart.current.x
    const dy = e.clientY - panStart.current.y
    setPan({
      x: Math.max(-1400, Math.min(1400, panStart.current.panX + dx)),
      y: Math.max(-1200, Math.min(1200, panStart.current.panY + dy))
    })
  }

  const handlePointerUp = () => {
    panStart.current = null
    setIsPanning(false)
  }

  // En vista tablero: si hay notas en la misma coordenada exacta (como suele pasar en historial),
  // se distribuyen en una cuadrícula virtual de 3 columnas para que NUNCA queden encimadas.
  const displayNotes = useMemo(() => {
    if (viewMode === 'list') return notes
    const occupiedSlots = new Set<string>()
    return notes.map(n => {
      let x = n.x ?? 20
      let y = n.y ?? 20
      const slotKey = `${Math.round(x / 55)}_${Math.round(y / 55)}`
      if (occupiedSlots.has(slotKey)) {
        for (let s = 0; s < 500; s++) {
          const candX = 20 + (s % 3) * 300
          const candY = 20 + Math.floor(s / 3) * 190
          const candKey = `${Math.round(candX / 55)}_${Math.round(candY / 55)}`
          if (!occupiedSlots.has(candKey)) {
            x = candX
            y = candY
            occupiedSlots.add(candKey)
            return { ...n, x, y }
          }
        }
      }
      occupiedSlots.add(slotKey)
      return { ...n, x, y }
    })
  }, [notes, viewMode])

  const centerTasks = () => {
    setScale(1)
    if (notes.length === 0) {
      setPan({ x: 0, y: 0 })
      return
    }
    const avgX = notes.reduce((acc: number, n: Note) => acc + (n.x || 120), 0) / notes.length
    const avgY = notes.reduce((acc: number, n: Note) => acc + (n.y || 120), 0) / notes.length
    const rect = containerRef.current?.getBoundingClientRect()
    const targetW = rect ? rect.width : 900
    const targetH = rect ? rect.height : 600
    setPan({
      x: Math.round(targetW / 2 - avgX - 130),
      y: Math.round(targetH / 2 - avgY - 80)
    })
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
                className={`filter-chip ${filter === item.key && !showActivityLog ? 'chosen' : ''}`}
                onClick={() => {
                  setShowActivityLog(false)
                  setFilter(item.key)
                }}
                key={item.key}
              >
                <span>{item.key}</span>
                {typeof item.count === 'number' && item.count > 0 && (
                  <span
                    className={`chip-badge ${
                      item.key === 'Vencidos' && item.count > 0 ? 'badge-danger' : ''
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            ))}
            <button
              type="button"
              className={`filter-chip ${showActivityLog ? 'chosen' : ''}`}
              onClick={() => setShowActivityLog(s => !s)}
              title="Ver historial de movimientos de notas"
            >
              <History size={12} />
              <span>Historial</span>
            </button>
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

      {showActivityLog ? (
        <BoardActivityLog />
      ) : viewMode === 'list' ? (
        <BoardListView
          notes={notes}
          filter={filter}
          today={today}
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
        <div
          className={`board-wrapper ${isPanning ? 'is-panning' : ''}`}
          ref={containerRef}
          onWheel={handleWheel}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
        >
          <div className="canvas-zoom-control">
            <button
              className="zoom-btn"
              onClick={() => setScale(s => Math.max(0.7, Number((s - 0.1).toFixed(2))))}
              title="Alejar (Ctrl + Rueda abajo)"
            >
              −
            </button>
            <button
              className="zoom-value"
              onClick={() => {
                setScale(1)
                setPan({ x: 0, y: 0 })
              }}
              title="Restablecer tamaño normal (100%)"
            >
              {Math.round(scale * 100)}%
            </button>
            <button
              className="zoom-btn"
              onClick={() => setScale(s => Math.min(1.4, Number((s + 0.1).toFixed(2))))}
              title="Acercar (Ctrl + Rueda arriba)"
            >
              +
            </button>
            <button
              className="zoom-btn-center"
              onClick={centerTasks}
              title="Centrar y ver todas las notas"
            >
              <Focus size={13} strokeWidth={2.2} />
              <span>Centrar</span>
            </button>
            {onReorganize && (
              <button
                className="zoom-btn-center"
                onClick={onReorganize}
                title="Acomodar notas ordenadas en cuadrícula limpia"
              >
                <LayoutGrid size={13} strokeWidth={2.2} />
                <span>Acomodar</span>
              </button>
            )}
            {onRefresh && (
              <button
                className="zoom-btn-center"
                onClick={handleRefresh}
                title="Sincronizar y recargar notas desde Google Sheets"
                disabled={isRefreshing}
              >
                <RefreshCw size={13} strokeWidth={2.2} className={isRefreshing ? "spin" : "" } />
                <span>{isRefreshing ? "Actualizando…" : "Actualizar"}</span>
              </button>
            )}
          </div>

          <div
            ref={boardRef}
            className="board-canvas"
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})`,
              transformOrigin: '0 0',
              transition: isPanning ? 'none' : 'transform 120ms ease-out'
            }}
          >
            {displayNotes.length ? (
              displayNotes.map((n: Note) => (
                <NoteCard
                  note={n}
                  today={today}
                  update={update}
                  removeNote={removeNote}
                  select={select}
                  onConvertToActivity={onConvertToActivity}
                  people={people}
                  scale={scale}
                  key={n.id}
                />
              ))
            ) : (
              <div className="empty" style={{ pointerEvents: 'auto' }}>
                <div className="empty-icon-wrap">
                  <LayoutGrid size={32} strokeWidth={1.6} />
                </div>
                <h2>
                  {activeMember !== 'Todos'
                    ? `No hay notas asignadas a ${activeMember}`
                    : query || filter !== 'Todos'
                    ? 'No hay notas con este filtro'
                    : 'Tu pizarrón está vacío'}
                </h2>
                <p>
                  {activeMember !== 'Todos'
                    ? 'Las notas sin responsable aparecen en el espacio General.'
                    : query || filter !== 'Todos'
                    ? 'Probá cambiando la categoría o el filtro seleccionado.'
                    : 'Anotá rápidamente recordatorios espontáneos, ideas o avisos.'}
                </p>
                {activeMember !== 'Todos' && (
                  <button
                    className="btn-empty-switch"
                    onClick={() => setActiveMember('Todos')}
                  >
                    <Users size={14} strokeWidth={2} />
                    <span>Ver todas las notas (General)</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  )
}

function NoteCard({
  note,
  today,
  update,
  removeNote,
  select,
  onConvertToActivity,
  people,
  scale = 1
}: {
  note: Note
  today: string
  update: (id: string, data: Partial<Note>) => void
  removeNote: (id: string) => void
  select: (n: Note) => void
  onConvertToActivity: (n: Note) => void
  people: string[]
  scale?: number
}) {
  const start = useRef<{ x: number; y: number; l: number; t: number } | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [localPos, setLocalPos] = useState({ x: note.x, y: note.y })
  const localPosRef = useRef({ x: note.x, y: note.y })
  const [showAssign, setShowAssign] = useState(false)

  useEffect(() => {
    localPosRef.current = { x: note.x, y: note.y }
    setLocalPos({ x: note.x, y: note.y })
  }, [note.x, note.y])

  const down = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button, select')) return
    start.current = { x: e.clientX, y: e.clientY, l: note.x, t: note.y }
    setIsDragging(true)
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    e.stopPropagation()
  }

  const move = (e: React.PointerEvent) => {
    if (!start.current) return
    const currentScale = scale || 1
    const next = {
      x: Math.max(0, start.current.l + (e.clientX - start.current.x) / currentScale),
      y: Math.max(0, start.current.t + (e.clientY - start.current.y) / currentScale)
    }
    localPosRef.current = next
    setLocalPos(next)
  }

  const up = () => {
    if (start.current && isDragging) {
      update(note.id, { x: Math.round(localPosRef.current.x), y: Math.round(localPosRef.current.y) })
    }
    start.current = null
    setIsDragging(false)
  }

  const isOverdue = isNoteOverdue(note, today)

  return (
    <article
      className={`card ${note.color} ${note.status === 'HECHO' ? 'done' : ''} ${
        note.pinned ? 'is-pinned' : ''
      } ${isDragging ? 'dragging' : ''}`}
      style={{
        left: localPos.x,
        top: localPos.y,
        width: note.width,
        minHeight: note.height,
        transition: isDragging ? "none" : "left 240ms cubic-bezier(0.2, 0, 0, 1), top 240ms cubic-bezier(0.2, 0, 0, 1)"
      }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onDoubleClick={() => select(note)}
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
        {showAssign ? (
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
        )}
      </div>

      <div className="actions">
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
          {/* Opción discreta: Convertir en actividad */}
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

function BoardActivityLog() {
  const [list, setList] = useState<ActivityEntry[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    fetchActivity()
      .then(data => {
        setList(data.slice().reverse())
        setLoading(false)
      })
      .catch(() => setLoading(false))
  }, [])

  return (
    <div style={{ padding: '24px 38px', overflowY: 'auto' }}>
      <div
        style={{
          maxWidth: 720,
          background: 'var(--surface)',
          border: '1px solid var(--border)',
          borderRadius: 'var(--radius-card)',
          padding: '24px'
        }}
      >
        <h3 style={{ marginTop: 0 }}>Historial de notas</h3>
        {loading ? (
          <p className="nothing">Cargando actividad…</p>
        ) : list.length === 0 ? (
          <p className="nothing">No hay actividad registrada por el momento.</p>
        ) : (
          <div className="activity-timeline">
            {list.map(a => (
              <div className="activity-item" key={a.id}>
                <span className="activity-dot" />
                <div className="activity-text">
                  <span style={{ fontWeight: 600, color: 'var(--text)' }}>
                    {a.actor || 'Sistema'}
                  </span>{' '}
                  <span style={{ color: 'var(--text-secondary)' }}>{a.action}</span>{' '}
                  <span style={{ fontWeight: 500, color: 'var(--accent)' }}>{a.detail}</span>
                  <div className="activity-date">{new Date(a.createdAt).toLocaleString()}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export function NoteDetail({
  note,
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
  update: (id: string, data: Partial<Note>) => void
  removeNote: (id: string) => void
  select: (n: Note) => void
  onConvertToActivity: (n: Note) => void
  activeMember: string
  setActiveMember: (m: string) => void
  onRefresh?: () => Promise<void> | void
  isRefreshing?: boolean
}) {
  const sortedNotes = useMemo(() => {
    return [...notes].sort((a, b) => {
      if (filter === 'Hechos') {
        const da = a.completedAt ? new Date(a.completedAt).getTime() : 0
        const db = b.completedAt ? new Date(b.completedAt).getTime() : 0
        if (db !== da) return db - da
      }
      if (filter === 'Todos') {
        if (a.status !== b.status) {
          return a.status === 'PENDIENTE' ? -1 : 1
        }
      }
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
      if (a.date && b.date) return a.date.localeCompare(b.date)
      if (a.date && !b.date) return -1
      if (!a.date && b.date) return 1
      return (b.createdAt || '').localeCompare(a.createdAt || '')
    })
  }, [notes, filter])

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
              {filter === 'Hechos'
                ? `Notas Hechas (${notes.length})`
                : filter === 'Archivados'
                ? `Notas Archivadas (${notes.length})`
                : filter === 'Todos'
                ? `Todas las Notas (${notes.length})`
                : `Notas (${notes.length})`}
            </h2>
            <p className="board-list-subtitle">
              {filter === 'Hechos'
                ? 'Historial de notas completadas ordenadas por fecha de realización.'
                : filter === 'Archivados'
                ? 'Notas archivadas para consulta histórica.'
                : filter === 'Todos'
                ? 'Listado ordenado con notas pendientes primero y completadas después.'
                : 'Listado prolijo y legible sin solapamientos.'}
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

                    <span className={`list-meta-pill priority-${n.priority.toLowerCase()}`}>
                      <b className={`prio-dot ${n.priority}`} />
                      {n.priority}
                    </span>

                    <span className="list-meta-pill category-pill">
                      {n.category}
                    </span>

                    <span className="list-meta-pill assignee-pill">
                      <User size={11} strokeWidth={2} />
                      {n.assignee || 'Sin asignar'}
                    </span>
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
