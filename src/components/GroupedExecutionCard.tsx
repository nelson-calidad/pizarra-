import { useState } from 'react'
import { Users, CheckCircle2, Check, Eye, Send, ClipboardCheck, CheckSquare, CalendarArrowUp, MessageSquare, Clock } from 'lucide-react'
import type { Activity, Execution, ExecStatus, Role } from '../types'
import { addDays, isWeekend, parseISO, weekday } from '../lib/dates'
import { BRANCH_LABEL, describeRule, getActionType, ACTION_TYPE_LABEL } from '../lib/labels'
import {
  toggleIndividualConfirmation,
  type GroupedExecutionCard as GroupType
} from '../lib/planner'

const SHORT_DAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']

function upcomingWorkdays(fromIso: string, count = 4): { iso: string; label: string }[] {
  const out: { iso: string; label: string }[] = []
  let cursor = addDays(fromIso, 1)
  while (out.length < count) {
    if (!isWeekend(cursor)) {
      const wd = weekday(cursor)
      const { d } = parseISO(cursor)
      out.push({ iso: cursor, label: `${SHORT_DAYS[wd]} ${d}` })
    }
    cursor = addDays(cursor, 1)
  }
  return out
}

type Props = {
  group: GroupType
  today: string
  currentUser: Role
  viewingRole?: Role
  compact?: boolean
  onChangeStatus: (ex: Execution, status: ExecStatus, extra?: Partial<Execution>) => void
  onChangeExecutor: (ex: Execution, executor: Role) => void
  onReschedule?: (ex: Execution, newDate: string) => void
  onSaveObservation: (ex: Execution, note: string, evidence?: string) => void
  onSelect: (ex: Execution) => void
  onEditActivity?: (act: Activity) => void
  onDuplicateActivity?: (act: Activity) => void
  onTogglePauseActivity?: (act: Activity) => void
  onQuickChangeOwner?: (act: Activity, target: 'RAC' | 'ANALISTA' | 'AMBOS') => void
  draggableCard?: boolean
  isDragging?: boolean
  isDropTarget?: boolean
  onCardDragStart?: (e: React.DragEvent) => void
  onCardDragEnd?: () => void
  onCardDragOver?: (e: React.DragEvent) => void
  onCardDrop?: (e: React.DragEvent) => void
}

export function GroupedExecutionCard({
  group,
  today,
  currentUser,
  viewingRole,
  onChangeStatus,
  onReschedule,
  onSelect,
  draggableCard = false,
  isDragging = false,
  isDropTarget = false,
  onCardDragStart,
  onCardDragEnd,
  onCardDragOver,
  onCardDrop
}: Props) {
  const [postponeOpen, setPostponeOpen] = useState(false)

  if (!group.items || group.items.length === 0) return null

  const act = group.activity
  const role: Role = viewingRole || currentUser
  const mode = act?.completionMode || group.items[0]?.completionMode || 'CUALQUIERA'
  const isItemDone = (ex: Execution) =>
    ex.status === 'REALIZADA' ||
    (mode === 'AMBOS_INDIVIDUAL' && ex.confirmations?.[role]?.status === 'REALIZADA')
  const allCompleted = group.items.length > 0 && group.items.every(isItemDone)
  const actionType = getActionType(group.activityName, act?.category)

  const recurrenceSubtitle = act
    ? act.frequency === 'UNICA'
      ? 'Puntual'
      : describeRule(act)
    : ''

  const hasOverdue = group.items.some(
    ex => ex.status !== 'REALIZADA' && ex.status !== 'NO_REALIZADA' && ex.dueDate < today
  )
  const hasNote = group.items.some(ex => !!(ex.note && ex.note.trim()))
  const timeMatch = (act?.description || '').match(/⏰\s*(\d{1,2}:\d{2})/)
  const scheduledTime = timeMatch ? timeMatch[1] : null
  const baseDate = group.items[0]?.dueDate || today
  const nextDays = postponeOpen ? upcomingWorkdays(baseDate >= today ? baseDate : today, 4) : []

  const handleCardClick = () => {
    const firstPending =
      group.items.find(ex => ex.status !== 'REALIZADA' && ex.status !== 'NO_REALIZADA') ||
      group.items[0]
    if (firstPending) onSelect(firstPending)
  }

  const handlePostponeTo = (targetIso: string) => {
    if (!onReschedule) return
    group.items
      .filter(ex => ex.status !== 'REALIZADA' && ex.status !== 'NO_REALIZADA')
      .forEach(ex => onReschedule(ex, targetIso))
    setPostponeOpen(false)
  }

  return (
    <article
      className={`agenda-note-card action-tint-${actionType} ${
        allCompleted ? 'is-done' : ''
      } ${hasOverdue ? 'is-overdue' : ''} ${
        draggableCard ? 'is-draggable' : ''
      } ${isDragging ? 'is-dragging' : ''} ${
        isDropTarget ? 'is-drop-target' : ''
      }`}
      draggable={draggableCard}
      onDragStart={onCardDragStart}
      onDragEnd={onCardDragEnd}
      onDragOver={onCardDragOver}
      onDrop={onCardDrop}
      onClick={handleCardClick}
      role="button"
      tabIndex={0}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          handleCardClick()
        }
      }}
    >
      <div className="agenda-note-top">
        <span
          className={`agenda-note-icon action-${actionType}`}
          title={ACTION_TYPE_LABEL[actionType]}
        >
          {actionType === 'revisar' && <Eye size={13} strokeWidth={2.1} />}
          {actionType === 'enviar' && <Send size={12} strokeWidth={2.1} />}
          {actionType === 'controlar' && <ClipboardCheck size={13} strokeWidth={2.1} />}
          {actionType === 'reunirse' && <Users size={13} strokeWidth={2.1} />}
          {actionType === 'otra' && <CheckSquare size={13} strokeWidth={2.1} />}
        </span>

        <div className="agenda-note-meta-right" onClick={e => e.stopPropagation()}>
          {(mode === 'CONJUNTA' || mode === 'AMBOS_INDIVIDUAL') && (
            <span
              className="agenda-note-tag"
              title={
                mode === 'AMBOS_INDIVIDUAL'
                  ? 'Ambos · cada uno marca su propia parte'
                  : 'Actividad conjunta RAC + Analista'
              }
            >
              {mode === 'CONJUNTA' ? <Users size={10} /> : <CheckCircle2 size={10} />}
              <span>Ambos</span>
            </span>
          )}
          {hasNote && (
            <span className="agenda-note-comment-dot" title="Tiene observación">
              <MessageSquare size={12} />
            </span>
          )}
          {!allCompleted && onReschedule && (
            <button
              type="button"
              className={`agenda-postpone-btn ${postponeOpen ? 'is-open' : ''}`}
              onClick={() => setPostponeOpen(v => !v)}
              title="Posponer a otro día de la semana"
              aria-label="Posponer a otro día"
            >
              <CalendarArrowUp size={13} />
            </button>
          )}
        </div>
      </div>

      <h3 className="agenda-note-title">{group.activityName}</h3>

      {(recurrenceSubtitle || scheduledTime) && (
        <p className="agenda-note-sub">
          {scheduledTime && (
            <span className="agenda-time-badge">
              <Clock size={11} /> {scheduledTime}
            </span>
          )}
          {recurrenceSubtitle && <span>{recurrenceSubtitle}</span>}
        </p>
      )}

      {postponeOpen && (
        <div className="agenda-postpone-bar" onClick={e => e.stopPropagation()}>
          <span>Pasar a:</span>
          {nextDays.map(d => (
            <button
              key={d.iso}
              type="button"
              className="agenda-postpone-day"
              onClick={() => handlePostponeTo(d.iso)}
            >
              {d.label}
            </button>
          ))}
        </div>
      )}

      <div className="agenda-note-pills" onClick={e => e.stopPropagation()}>
        {group.items.map(ex => {
          const done = isItemDone(ex)
          const skipped = ex.status === 'NO_REALIZADA'
          const branchKey = (ex.branch || 'GENERAL').toLowerCase()
          const label =
            group.items.length === 1 && (ex.branch === 'AMBAS' || ex.branch === 'GENERAL')
              ? done
                ? 'Hecha'
                : 'Marcar hecha'
              : BRANCH_LABEL[ex.branch] || ex.branch

          return (
            <button
              key={ex.id}
              type="button"
              className={`agenda-check-pill branch-${branchKey} ${
                done ? 'is-checked' : skipped ? 'is-skipped' : ''
              }`}
              onClick={() => {
                if (mode === 'AMBOS_INDIVIDUAL') {
                  const patch = toggleIndividualConfirmation(ex, role)
                  onChangeStatus(ex, patch.status || 'PENDIENTE', patch)
                } else {
                  onChangeStatus(ex, done ? 'PENDIENTE' : 'REALIZADA')
                }
              }}
              title={
                done
                  ? `${label}: realizada (clic para reabrir)`
                  : `Marcar ${label} como realizada`
              }
            >
              <span className="agenda-check-circle">
                {done && <Check size={11} strokeWidth={3} />}
              </span>
              <span>{label}</span>
            </button>
          )
        })}
      </div>
    </article>
  )
}
