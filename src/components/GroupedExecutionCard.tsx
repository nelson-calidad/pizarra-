import { Users, CheckCircle2, Check, Eye, Send, ClipboardCheck, CheckSquare, MessageSquare } from 'lucide-react'
import type { Activity, Execution, ExecStatus, Role } from '../types'
import { BRANCH_LABEL, describeRule, getActionType, ACTION_TYPE_LABEL } from '../lib/labels'
import type { GroupedExecutionCard as GroupType } from '../lib/planner'

type Props = {
  group: GroupType
  today: string
  currentUser: Role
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
  onChangeStatus,
  onSelect,
  onQuickChangeOwner,
  draggableCard = false,
  isDragging = false,
  isDropTarget = false,
  onCardDragStart,
  onCardDragEnd,
  onCardDragOver,
  onCardDrop
}: Props) {
  if (!group.items || group.items.length === 0) return null

  const act = group.activity
  const mode = act?.completionMode || group.items[0]?.completionMode || 'CUALQUIERA'
  const allCompleted =
    group.items.length > 0 && group.items.every(ex => ex.status === 'REALIZADA')
  const actionType = getActionType(group.activityName, act?.category)

  const recurrenceSubtitle = act
    ? describeRule(act)
    : group.items[0]?.dueDate
    ? group.items[0].dueDate
    : ''

  const hasOverdue = group.items.some(
    ex => ex.status !== 'REALIZADA' && ex.status !== 'NO_REALIZADA' && ex.dueDate < today
  )
  const hasNote = group.items.some(ex => !!(ex.note && ex.note.trim()))

  const handleCardClick = () => {
    const firstPending =
      group.items.find(ex => ex.status !== 'REALIZADA' && ex.status !== 'NO_REALIZADA') ||
      group.items[0]
    if (firstPending) onSelect(firstPending)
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

        <div className="agenda-note-meta-right">
          {currentUser === 'RAC' && act && onQuickChangeOwner ? (
            (() => {
              const currentOwner: 'RAC' | 'ANALISTA' | 'AMBOS' =
                mode === 'CONJUNTA' || mode === 'AMBOS_INDIVIDUAL'
                  ? 'AMBOS'
                  : act.responsible === 'RAC'
                  ? 'RAC'
                  : 'ANALISTA'
              const nextOwner: 'RAC' | 'ANALISTA' | 'AMBOS' =
                currentOwner === 'ANALISTA'
                  ? 'RAC'
                  : currentOwner === 'RAC'
                  ? 'AMBOS'
                  : 'ANALISTA'
              const label =
                currentOwner === 'AMBOS'
                  ? 'Ambos'
                  : currentOwner === 'RAC'
                  ? 'RAC'
                  : 'Analista'
              return (
                <button
                  type="button"
                  className={`agenda-owner-chip owner-${currentOwner.toLowerCase()}`}
                  onClick={e => {
                    e.stopPropagation()
                    onQuickChangeOwner(act, nextOwner)
                  }}
                  title={`Asignada a: ${label} · Clic para cambiar a ${
                    nextOwner === 'AMBOS' ? 'Ambos' : nextOwner === 'RAC' ? 'RAC' : 'Analista'
                  }`}
                >
                  {currentOwner === 'AMBOS' && <Users size={11} />}
                  <span>{label}</span>
                </button>
              )
            })()
          ) : (
            <>
              {mode === 'CONJUNTA' && (
                <span className="agenda-note-tag" title="Trabajo conjunto (RAC + Analista)">
                  <Users size={11} /> Conjunta
                </span>
              )}
              {mode === 'AMBOS_INDIVIDUAL' && (
                <span className="agenda-note-tag" title="Revisión individual por separado">
                  <CheckCircle2 size={11} /> Ambos
                </span>
              )}
            </>
          )}
          {hasNote && (
            <span className="agenda-note-comment-dot" title="Tiene observación">
              <MessageSquare size={12} />
            </span>
          )}
        </div>
      </div>

      <h3 className="agenda-note-title">{group.activityName}</h3>

      {recurrenceSubtitle && (
        <p className="agenda-note-sub">{recurrenceSubtitle}</p>
      )}

      <div className="agenda-note-pills" onClick={e => e.stopPropagation()}>
        {group.items.map(ex => {
          const done = ex.status === 'REALIZADA'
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
              onClick={() =>
                onChangeStatus(ex, done ? 'PENDIENTE' : 'REALIZADA')
              }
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
