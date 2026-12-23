import { useMemo, useState } from 'react'
import {
  Calendar,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  CornerDownRight,
  Plus,
  Trash2,
  Users
} from 'lucide-react'
import type {
  Activity,
  BranchScope,
  ExecStatus,
  Execution,
  Note,
  PlannerEvent,
  Role
} from '../types'
import {
  addDays,
  capitalize,
  longDate,
  parseISO,
  shortDate,
  weekday,
  weekdayNameByIndex
} from '../lib/dates'
import { BRANCH_LABEL } from '../lib/labels'
import { buildExecutions, matchesFilter } from '../lib/planner'

type Props = {
  agendaNotes: Note[]
  activities: Activity[]
  persistedExecutions: Execution[]
  events: PlannerEvent[]
  today: string
  currentUser: Role
  branchFilter: BranchScope | 'TODAS'
  query: string
  onAddAgendaNote: (data: {
    text: string
    date: string
    time?: string
    assignee: string
  }) => void
  onToggleAgendaNote: (note: Note) => void
  onUpdateAgendaNote: (id: string, patch: Partial<Note>) => void
  onDeleteAgendaNote: (id: string) => void
  onChangeExecutionStatus: (ex: Execution, status: ExecStatus) => void
  onSelectExecution: (ex: Execution) => void
  onOpenFullPlanner: () => void
}

const WEEK_DAYS_SHORT = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']

function startOfWeekMonday(iso: string): string {
  const wd = weekday(iso) // 0=Dom .. 6=Sáb
  const diff = wd === 0 ? -6 : 1 - wd
  return addDays(iso, diff)
}

export function DailyAgendaSection({
  agendaNotes,
  activities,
  persistedExecutions,
  events,
  today,
  currentUser,
  branchFilter,
  query,
  onAddAgendaNote,
  onToggleAgendaNote,
  onUpdateAgendaNote,
  onDeleteAgendaNote,
  onChangeExecutionStatus,
  onSelectExecution,
  onOpenFullPlanner
}: Props) {
  const [selectedDate, setSelectedDate] = useState<string>(today)
  const [draftText, setDraftText] = useState('')
  const [draftTime, setDraftTime] = useState('')
  const [draftScope, setDraftScope] = useState<'PERSONAL' | 'COMPARTIDA'>('PERSONAL')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingText, setEditingText] = useState('')
  const [showOverdue, setShowOverdue] = useState(true)
  const [showDone, setShowDone] = useState(false)
  const [showScheduled, setShowScheduled] = useState(false)

  const q = query.trim().toLowerCase()

  const filteredNotes = useMemo(() => {
    const active = agendaNotes.filter(n => n.status !== 'ARCHIVADO')
    if (!q) return active
    return active.filter(
      n =>
        n.text.toLowerCase().includes(q) ||
        (n.description || '').toLowerCase().includes(q)
    )
  }, [agendaNotes, q])

  // Días de la semana del día seleccionado (Lun a Dom)
  const weekDays = useMemo(() => {
    const monday = startOfWeekMonday(selectedDate)
    const pendingByDay = new Map<string, number>()
    for (const n of filteredNotes) {
      if (n.status === 'PENDIENTE' && n.date) {
        pendingByDay.set(n.date, (pendingByDay.get(n.date) || 0) + 1)
      }
    }
    return Array.from({ length: 7 }, (_, i) => {
      const iso = addDays(monday, i)
      const parts = parseISO(iso)
      const wd = weekday(iso)
      return {
        iso,
        dayNum: parts.d,
        dayLabel: WEEK_DAYS_SHORT[wd],
        isToday: iso === today,
        isSelected: iso === selectedDate,
        pendingCount: pendingByDay.get(iso) || 0
      }
    })
  }, [selectedDate, filteredNotes, today])

  const dayPending = useMemo(
    () =>
      filteredNotes
        .filter(n => n.status === 'PENDIENTE' && (n.date || today) === selectedDate)
        .sort((a, b) => {
          if (a.time && b.time) return a.time.localeCompare(b.time)
          if (a.time) return -1
          if (b.time) return 1
          return a.createdAt.localeCompare(b.createdAt)
        }),
    [filteredNotes, selectedDate, today]
  )

  const dayDone = useMemo(
    () =>
      filteredNotes
        .filter(n => n.status === 'HECHO' && (n.date || today) === selectedDate)
        .sort((a, b) => (b.completedAt || b.createdAt).localeCompare(a.completedAt || a.createdAt)),
    [filteredNotes, selectedDate, today]
  )

  const overdueNotes = useMemo(
    () =>
      filteredNotes
        .filter(n => n.status === 'PENDIENTE' && !!n.date && n.date < today)
        .sort((a, b) => (a.date || '').localeCompare(b.date || '')),
    [filteredNotes, today]
  )

  // Actividades programadas del día seleccionado (bloque discreto opcional)
  const scheduledForDay = useMemo(() => {
    const filter = { person: 'TODOS' as const, branch: branchFilter, query }
    const all = buildExecutions(
      activities,
      persistedExecutions,
      events,
      selectedDate,
      selectedDate
    )
    const actMap = new Map(activities.map(a => [a.id, a]))
    return all
      .filter(ex => matchesFilter(ex, filter, actMap.get(ex.activityId), today))
      .sort((a, b) => {
        const aDone = a.status === 'REALIZADA' || a.status === 'NO_REALIZADA' ? 1 : 0
        const bDone = b.status === 'REALIZADA' || b.status === 'NO_REALIZADA' ? 1 : 0
        if (aDone !== bDone) return aDone - bDone
        return (a.activityName || '').localeCompare(b.activityName || '')
      })
  }, [activities, persistedExecutions, events, selectedDate, branchFilter, query])

  const scheduledPendingCount = useMemo(
    () =>
      scheduledForDay.filter(
        ex => ex.status !== 'REALIZADA' && ex.status !== 'NO_REALIZADA'
      ).length,
    [scheduledForDay]
  )

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = draftText.trim()
    if (!clean) return
    const assignee =
      draftScope === 'COMPARTIDA'
        ? 'Compartida'
        : currentUser === 'RAC'
        ? 'RAC'
        : 'Analista'
    onAddAgendaNote({
      text: clean,
      date: selectedDate,
      time: draftTime.trim() || undefined,
      assignee
    })
    setDraftText('')
    setDraftTime('')
  }

  const startInlineEdit = (note: Note) => {
    setEditingId(note.id)
    setEditingText(note.text)
  }

  const commitInlineEdit = (note: Note) => {
    const clean = editingText.trim()
    setEditingId(null)
    if (clean && clean !== note.text) {
      onUpdateAgendaNote(note.id, { text: clean })
    }
  }

  const relativeHeading = useMemo(() => {
    if (selectedDate === today) return 'Hoy'
    if (selectedDate === addDays(today, 1)) return 'Mañana'
    if (selectedDate === addDays(today, -1)) return 'Ayer'
    return capitalize(weekdayNameByIndex(weekday(selectedDate)))
  }, [selectedDate, today])

  const bringAllOverdueToToday = () => {
    for (const n of overdueNotes) {
      onUpdateAgendaNote(n.id, { date: today })
    }
  }

  return (
    <div className="daily-agenda-page">
      <div className="daily-agenda-shell">
        {/* Encabezado limpio del día */}
        <div className="daily-agenda-header">
          <div className="daily-agenda-title-block">
            <div className="daily-agenda-kicker">
              <span>{capitalize(longDate(selectedDate))}</span>
              {dayPending.length > 0 && (
                <span className="daily-kicker-dot">
                  · {dayPending.length}{' '}
                  {dayPending.length === 1 ? 'pendiente' : 'pendientes'}
                </span>
              )}
            </div>
            <h1 className="daily-agenda-heading">{relativeHeading}</h1>
          </div>

          <div className="daily-agenda-nav">
            <button
              type="button"
              className="daily-icon-btn"
              onClick={() => setSelectedDate(d => addDays(d, -1))}
              title="Día anterior"
              aria-label="Día anterior"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              className={`daily-today-btn ${selectedDate === today ? 'is-today' : ''}`}
              onClick={() => setSelectedDate(today)}
            >
              Hoy
            </button>
            <button
              type="button"
              className="daily-icon-btn"
              onClick={() => setSelectedDate(d => addDays(d, 1))}
              title="Día siguiente"
              aria-label="Día siguiente"
            >
              <ChevronRight size={16} />
            </button>
            <label className="daily-date-picker-btn" title="Elegir fecha">
              <Calendar size={15} />
              <input
                type="date"
                value={selectedDate}
                onChange={e => e.target.value && setSelectedDate(e.target.value)}
                aria-label="Elegir fecha"
              />
            </label>
          </div>
        </div>

        {/* Tira semanal minimalista */}
        <div className="daily-week-strip" role="tablist" aria-label="Días de la semana">
          {weekDays.map(d => (
            <button
              key={d.iso}
              type="button"
              role="tab"
              aria-selected={d.isSelected}
              className={`daily-week-pill ${d.isSelected ? 'selected' : ''} ${
                d.isToday ? 'today' : ''
              }`}
              onClick={() => setSelectedDate(d.iso)}
            >
              <span className="daily-week-label">{d.dayLabel}</span>
              <span className="daily-week-num">{d.dayNum}</span>
              <span
                className={`daily-week-dot ${d.pendingCount > 0 ? 'has-items' : ''}`}
              />
            </button>
          ))}
        </div>

        {/* Entrada rápida minimalista */}
        <form className="daily-composer" onSubmit={handleSubmit}>
          <div className="daily-composer-main">
            <Plus size={18} className="daily-composer-plus" />
            <input
              type="text"
              className="daily-composer-input"
              value={draftText}
              onChange={e => setDraftText(e.target.value)}
              placeholder={
                selectedDate === today
                  ? 'Anotá algo para hoy y presioná Enter…'
                  : `Anotá algo para el ${shortDate(selectedDate)}…`
              }
              maxLength={220}
            />
          </div>
          <div className="daily-composer-meta">
            <label className="daily-time-chip" title="Hora opcional">
              <Clock size={13} />
              <input
                type="time"
                value={draftTime}
                onChange={e => setDraftTime(e.target.value)}
                aria-label="Hora opcional"
              />
            </label>
            <button
              type="button"
              className={`daily-scope-chip ${draftScope === 'COMPARTIDA' ? 'shared' : ''}`}
              onClick={() =>
                setDraftScope(s => (s === 'PERSONAL' ? 'COMPARTIDA' : 'PERSONAL'))
              }
              title={
                draftScope === 'COMPARTIDA'
                  ? 'Visible para RAC y Analista'
                  : currentUser === 'RAC'
                  ? 'Solo visible para RAC'
                  : 'Agenda de Analista'
              }
            >
              <Users size={13} />
              <span>{draftScope === 'COMPARTIDA' ? 'Compartida' : 'Personal'}</span>
            </button>
            <button
              type="submit"
              className="daily-add-btn"
              disabled={!draftText.trim()}
            >
              Agregar
            </button>
          </div>
        </form>

        {/* Pendientes de días anteriores (calmado) */}
        {selectedDate === today && overdueNotes.length > 0 && (
          <section className="daily-overdue-box">
            <div className="daily-section-bar">
              <button
                type="button"
                className="daily-section-toggle"
                onClick={() => setShowOverdue(v => !v)}
              >
                <ChevronDown
                  size={15}
                  className={showOverdue ? '' : 'rotated'}
                />
                <span>
                  De días anteriores <em>{overdueNotes.length}</em>
                </span>
              </button>
              <button
                type="button"
                className="daily-text-action"
                onClick={bringAllOverdueToToday}
              >
                Traer todo a hoy
              </button>
            </div>
            {showOverdue && (
              <ul className="daily-list">
                {overdueNotes.map(note => (
                  <li key={note.id} className="daily-item is-overdue">
                    <button
                      type="button"
                      className="daily-check"
                      onClick={() => onToggleAgendaNote(note)}
                      aria-label="Marcar como hecha"
                    />
                    <div className="daily-item-body">
                      <span className="daily-item-text">{note.text}</span>
                      <span className="daily-item-meta">
                        {note.date ? shortDate(note.date) : ''}
                        {note.time ? ` · ${note.time}` : ''}
                      </span>
                    </div>
                    <div className="daily-item-actions">
                      <button
                        type="button"
                        className="daily-mini-btn"
                        onClick={() => onUpdateAgendaNote(note.id, { date: today })}
                        title="Mover a hoy"
                      >
                        Hoy
                      </button>
                      <button
                        type="button"
                        className="daily-mini-btn danger"
                        onClick={() => onDeleteAgendaNote(note.id)}
                        title="Eliminar"
                        aria-label="Eliminar"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {/* Lista principal del día */}
        <section className="daily-card">
          {dayPending.length === 0 ? (
            <div className="daily-empty">
              <p>
                {selectedDate === today
                  ? 'Día despejado.'
                  : `Sin pendientes anotados para el ${shortDate(selectedDate)}.`}
              </p>
              <span>Escribí arriba para anotar algo rápido en tu agenda.</span>
            </div>
          ) : (
            <ul className="daily-list">
              {dayPending.map(note => {
                const isEditing = editingId === note.id
                return (
                  <li key={note.id} className="daily-item">
                    <button
                      type="button"
                      className="daily-check"
                      onClick={() => onToggleAgendaNote(note)}
                      aria-label="Marcar como hecha"
                    />
                    <div className="daily-item-body">
                      {isEditing ? (
                        <input
                          type="text"
                          className="daily-inline-input"
                          value={editingText}
                          autoFocus
                          onChange={e => setEditingText(e.target.value)}
                          onBlur={() => commitInlineEdit(note)}
                          onKeyDown={e => {
                            if (e.key === 'Enter') commitInlineEdit(note)
                            if (e.key === 'Escape') setEditingId(null)
                          }}
                        />
                      ) : (
                        <button
                          type="button"
                          className="daily-item-text-btn"
                          onClick={() => startInlineEdit(note)}
                          title="Clic para editar"
                        >
                          {note.text}
                        </button>
                      )}
                      {(note.time || note.assignee === 'Compartida') && (
                        <span className="daily-item-meta">
                          {note.time && (
                            <span className="daily-meta-pill">
                              <Clock size={11} /> {note.time}
                            </span>
                          )}
                          {note.assignee === 'Compartida' && (
                            <span className="daily-meta-pill shared">Compartida</span>
                          )}
                        </span>
                      )}
                    </div>
                    <div className="daily-item-actions">
                      <button
                        type="button"
                        className="daily-mini-btn"
                        onClick={() =>
                          onUpdateAgendaNote(note.id, {
                            date: addDays(selectedDate, 1)
                          })
                        }
                        title="Pasar al día siguiente"
                      >
                        <CornerDownRight size={13} />
                        <span>Mañana</span>
                      </button>
                      <button
                        type="button"
                        className="daily-mini-btn danger"
                        onClick={() => onDeleteAgendaNote(note.id)}
                        title="Eliminar"
                        aria-label="Eliminar"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}

          {/* Hechas del día */}
          {dayDone.length > 0 && (
            <div className="daily-done-wrap">
              <button
                type="button"
                className="daily-section-toggle muted"
                onClick={() => setShowDone(v => !v)}
              >
                <ChevronDown size={14} className={showDone ? '' : 'rotated'} />
                <span>
                  Hechas <em>{dayDone.length}</em>
                </span>
              </button>
              {showDone && (
                <ul className="daily-list daily-list-done">
                  {dayDone.map(note => (
                    <li key={note.id} className="daily-item is-done">
                      <button
                        type="button"
                        className="daily-check checked"
                        onClick={() => onToggleAgendaNote(note)}
                        aria-label="Marcar como pendiente"
                      >
                        <Check size={12} strokeWidth={3} />
                      </button>
                      <div className="daily-item-body">
                        <span className="daily-item-text">{note.text}</span>
                      </div>
                      <div className="daily-item-actions">
                        <button
                          type="button"
                          className="daily-mini-btn danger"
                          onClick={() => onDeleteAgendaNote(note.id)}
                          title="Eliminar"
                          aria-label="Eliminar"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>

        {/* Bloque discreto opcional: Actividades programadas */}
        <section className="daily-scheduled-box">
          <div className="daily-scheduled-bar">
            <button
              type="button"
              className="daily-section-toggle"
              onClick={() => setShowScheduled(v => !v)}
            >
              <CalendarClock size={15} />
              <span>
                Actividades programadas{' '}
                <em>
                  {scheduledPendingCount > 0
                    ? `${scheduledPendingCount} pendientes`
                    : scheduledForDay.length > 0
                    ? 'al día'
                    : '0'}
                </em>
              </span>
              <ChevronDown
                size={14}
                className={showScheduled ? '' : 'rotated'}
              />
            </button>
            <button
              type="button"
              className="daily-text-action"
              onClick={onOpenFullPlanner}
            >
              Abrir planificador completo
            </button>
          </div>

          {showScheduled && (
            <div className="daily-scheduled-body">
              {scheduledForDay.length === 0 ? (
                <p className="daily-scheduled-empty">
                  No hay actividades programadas para este día.
                </p>
              ) : (
                <ul className="daily-list">
                  {scheduledForDay.map(ex => {
                    const done = ex.status === 'REALIZADA'
                    return (
                      <li
                        key={ex.id}
                        className={`daily-item ${done ? 'is-done' : ''}`}
                      >
                        <button
                          type="button"
                          className={`daily-check ${done ? 'checked' : ''}`}
                          onClick={() =>
                            onChangeExecutionStatus(
                              ex,
                              done ? 'PENDIENTE' : 'REALIZADA'
                            )
                          }
                          aria-label={
                            done ? 'Marcar pendiente' : 'Marcar realizada'
                          }
                        >
                          {done && <Check size={12} strokeWidth={3} />}
                        </button>
                        <button
                          type="button"
                          className="daily-item-body daily-exec-btn"
                          onClick={() => onSelectExecution(ex)}
                        >
                          <span className="daily-item-text">
                            {ex.activityName || 'Actividad'}
                          </span>
                          <span className="daily-item-meta">
                            {BRANCH_LABEL[ex.branch] || ex.branch}
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
