import { useEffect, useMemo, useRef, useState } from 'react'
import {
  LayoutGrid, List, RefreshCw, Pin, RotateCcw, Check, X, AlertCircle, Trash2, Edit3, Archive,
  User, Users, Copy, Focus, ArrowUpRight, CalendarClock, Plus, Search, Lock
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
  onReorganize,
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

  const [scale, setScale] = useState(() => {
    const saved = Number(localStorage.getItem('pizarra-zoom'))
    return Number.isFinite(saved) && saved >= 0.5 && saved <= 1.6 ? saved : 1
  })
  const [pan, setPan] = useState<{ x: number; y: number }>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('pizarra-pan') || '{}')
      return Number.isFinite(saved.x) && Number.isFinite(saved.y) ? saved : { x: 0, y: 0 }
    } catch {
      return { x: 0, y: 0 }
    }
  })
  const [isPanning, setIsPanning] = useState(false)
  const panStart = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const boardRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    try { localStorage.setItem('pizarra-zoom', String(scale)) } catch {}
  }, [scale])
  useEffect(() => {
    try { localStorage.setItem('pizarra-pan', JSON.stringify(pan)) } catch {}
  }, [pan])

  const filterList = [
    { key: 'Pendientes', count: counts[1] },
    { key: 'Historial', count: counts[5] }
  ]

  const handleWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) {
      e.preventDefault()
      const delta = e.deltaY < 0 ? 0.08 : -0.08
      setScale(s => Math.min(1.6, Math.max(0.5, Number((s + delta).toFixed(2)))))
    } else {
      setPan(p => ({
        x: Math.max(-1600, Math.min(1600, p.x - e.deltaX)),
        y: Math.max(-1400, Math.min(1400, p.y - e.deltaY))
      }))
    }
  }

  const handlePointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('.card, button, select, input, textarea, .toolbar, .canvas-zoom-control')) return
    panStart.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y }
    setIsPanning(true)
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!panStart.current || !isPanning) return
    const dx = e.clientX - panStart.current.x
    const dy = e.clientY - panStart.current.y
    setPan({
      x: Math.max(-1600, Math.min(1600, panStart.current.panX + dx)),
      y: Math.max(-1400, Math.min(1400, panStart.current.panY + dy))
    })
  }

  const handlePointerUp = () => {
    panStart.current = null
    setIsPanning(false)
  }

  // Evitar cualquier solapamiento entre notas en el tablero
  const boxesOverlap = (
    ax: number,
    ay: number,
    aw: number,
    ah: number,
    bx: number,
    by: number,
    bw: number,
    bh: number,
    gap = 14
  ) => ax < bx + bw + gap && ax + aw + gap > bx && ay < by + bh + gap && ay + ah + gap > by

  const displayNotes = useMemo(() => {
    if (viewMode === 'list') return notes
    const placed: { x: number; y: number; w: number; h: number }[] = []
    return notes.map(n => {
      const w = n.width || 264
      const h = n.height || 168
      let x = Math.max(16, n.x ?? 24)
      let y = Math.max(16, n.y ?? 24)
      if (placed.some(p => boxesOverlap(x, y, w, h, p.x, p.y, p.w, p.h))) {
        for (let s = 0; s < 500; s++) {
          const candX = 24 + (s % 4) * 288
          const candY = 24 + Math.floor(s / 4) * 192
          if (!placed.some(p => boxesOverlap(candX, candY, w, h, p.x, p.y, p.w, p.h))) {
            x = candX
            y = candY
            break
          }
        }
      }
      placed.push({ x, y, w, h })
      return { ...n, x, y }
    })
  }, [notes, viewMode])

  const resolveDropPosition = (movedId: string, rawX: number, rawY: number) => {
    const snap = (v: number) => Math.max(16, Math.round(v / 16) * 16)
    let x = snap(rawX)
    let y = snap(rawY)
    const others = displayNotes.filter(n => n.id !== movedId)
    const target = displayNotes.find(n => n.id === movedId)
    const w = target?.width || 264
    const h = target?.height || 168

    const collides = (cx: number, cy: number) =>
      others.some(o => boxesOverlap(cx, cy, w, h, o.x, o.y, o.width || 264, o.height || 168))

    if (!collides(x, y)) return { x, y }

    // Buscar el espacio libre más cercano en espiral para que nunca se encimen
    for (let ring = 1; ring <= 14; ring++) {
      const stepX = 288
      const stepY = 192
      const candidates = [
        [x + ring * stepX, y],
        [x, y + ring * stepY],
        [x - ring * stepX, y],
        [x, y - ring * stepY],
        [x + ring * stepX, y + ring * stepY],
        [x - ring * stepX, y + ring * stepY]
      ]
      for (const [cx, cy] of candidates) {
        const sx = snap(cx)
        const sy = snap(cy)
        if (!collides(sx, sy)) return { x: sx, y: sy }
      }
    }
    return { x, y }
  }

  const centerTasks = () => {
    setScale(1)
    if (displayNotes.length === 0) {
      setPan({ x: 0, y: 0 })
      return
    }
    const minX = Math.min(...displayNotes.map(n => n.x))
    const minY = Math.min(...displayNotes.map(n => n.y))
    setPan({ x: Math.round(24 - minX), y: Math.round(24 - minY) })
  }

  return (
    <section className="board-page">
      <div className="toolbar board-unified-toolbar">
        <div className="toolbar-left">
          {currentUser === 'RAC' && (
            <>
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
            </>
          )}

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
              type="button"
              className="zoom-btn"
              onClick={() => setScale(s => Math.max(0.5, Number((s - 0.1).toFixed(2))))}
              title="Alejar (Ctrl + Rueda abajo)"
            >
              −
            </button>
            <button
              type="button"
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
              type="button"
              className="zoom-btn"
              onClick={() => setScale(s => Math.min(1.6, Number((s + 0.1).toFixed(2))))}
              title="Acercar (Ctrl + Rueda arriba)"
            >
              +
            </button>
            <button
              type="button"
              className="zoom-btn-center"
              onClick={centerTasks}
              title="Centrar vista"
            >
              <Focus size={13} strokeWidth={2.2} />
              <span>Centrar</span>
            </button>
            {onReorganize && (
              <button
                type="button"
                className="zoom-btn-center"
                onClick={onReorganize}
                title="Acomodar notas ordenadas por prioridad"
              >
                <LayoutGrid size={13} strokeWidth={2.2} />
                <span>Acomodar</span>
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
                  currentUser={currentUser}
                  update={update}
                  removeNote={removeNote}
                  select={select}
                  onConvertToActivity={onConvertToActivity}
                  people={people}
                  scale={scale}
                  resolveDrop={resolveDropPosition}
                  key={n.id}
                />
              ))
            ) : (
              <div className="empty" style={{ pointerEvents: 'auto' }}>
                <div className="empty-icon-wrap">
                  <LayoutGrid size={32} strokeWidth={1.6} />
                </div>
                <h2>
                  {query
                    ? 'No hay notas que coincidan'
                    : 'Tu pizarra está despejada'}
                </h2>
                <p>
                  {query
                    ? 'Probá con otra palabra clave.'
                    : 'Tocá "+ Nueva nota" para anotar recordatorios o ideas.'}
                </p>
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
  currentUser,
  update,
  removeNote,
  select,
  onConvertToActivity,
  people,
  scale = 1,
  resolveDrop
}: {
  note: Note
  today: string
  currentUser: Role
  update: (id: string, data: Partial<Note>) => void
  removeNote: (id: string) => void
  select: (n: Note) => void
  onConvertToActivity: (n: Note) => void
  people: string[]
  scale?: number
  resolveDrop: (id: string, x: number, y: number) => { x: number; y: number }
}) {
  const start = useRef<{ x: number; y: number; l: number; t: number; moved: boolean } | null>(null)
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
    start.current = { x: e.clientX, y: e.clientY, l: note.x, t: note.y, moved: false }
    setIsDragging(true)
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    e.stopPropagation()
  }

  const move = (e: React.PointerEvent) => {
    if (!start.current) return
    const dx = e.clientX - start.current.x
    const dy = e.clientY - start.current.y
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) start.current.moved = true
    const currentScale = scale || 1
    const next = {
      x: Math.max(0, start.current.l + dx / currentScale),
      y: Math.max(0, start.current.t + dy / currentScale)
    }
    localPosRef.current = next
    setLocalPos(next)
  }

  const up = () => {
    if (start.current && isDragging) {
      if (start.current.moved) {
        const finalPos = resolveDrop(note.id, localPosRef.current.x, localPosRef.current.y)
        localPosRef.current = finalPos
        setLocalPos(finalPos)
        update(note.id, { x: finalPos.x, y: finalPos.y })
      } else {
        select(note)
      }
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
        width: note.width || 264,
        minHeight: note.height || 168,
        transition: isDragging
          ? 'none'
          : 'left 220ms cubic-bezier(0.2, 0, 0, 1), top 220ms cubic-bezier(0.2, 0, 0, 1)'
      }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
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
