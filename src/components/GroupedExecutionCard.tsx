import { Users, CheckCircle2, Check, MessageSquare } from 'lucide-react'
import type { Activity, Execution, ExecStatus, Role } from '../types'
import { BRANCH_LABEL, describeRule, getActionType } from '../lib/labels'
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
    ? act.frequency === 'UNICA'
      ? 'Puntual'
      : describeRule(act)
    : ''

  const hasOverdue = group.items.some(
    ex => ex.status !== 'REALIZADA' && ex.status !== 'NO_REALIZADA' && ex.dueDate < today
  )
  const hasNote = group.items.some(ex => !!(ex.note && ex.note.trim()))
  const isSingleGeneral =
    group.items.length === 1 &&
    (group.items[0].branch === 'AMBAS' || group.items[0].branch === 'GENERAL')

  const handleRowClick = () => {
    const firstPending =
      group.items.find(ex => ex.status !== 'REALIZADA' && ex.status !== 'NO_REALIZADA') ||
      group.items[0]
    if (firstPending) onSelect(firstPending)
  }

  return (
    <div
      className={`agenda-mini-row action-dot-${actionType} ${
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
      onClick={handleRowClick}
      role="button"
      tabIndex={0}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          handleRowClick()
        }
      }}
    >
      <div className="agenda-mini-left">
        {isSingleGeneral ? (
          <button
            type="button"
            className={`agenda-mini-check ${allCompleted ? 'is-checked' : ''}`}
            onClick={e => {
              e.stopPropagation()
              const ex = group.items[0]
              onChangeStatus(ex, allCompleted ? 'PENDIENTE' : 'REALIZADA')
            }}
            aria-label={allCompleted ? 'Reabrir' : 'Marcar hecha'}
          >
            {allCompleted && <Check size={11} strokeWidth={3} />}
          </button>
        ) : (
          <span className={`agenda-mini-dot dot-${actionType}`} aria-hidden="true" />
        )}

        <div className="agenda-mini-text">
          <span className="agenda-mini-title">{group.activityName}</span>
          {recurrenceSubtitle && (
            <span className="agenda-mini-sub">{recurrenceSubtitle}</span>
          )}
        </div>
      </div>

      <div className="agenda-mini-right" onClick={e => e.stopPropagation()}>
        {!isSingleGeneral && (
          <div className="agenda-mini-branches">
            {group.items.map(ex => {
              const done = ex.status === 'REALIZADA'
              const branchKey = (ex.branch || 'GENERAL').toLowerCase()
              const label = BRANCH_LABEL[ex.branch] || ex.branch
              return (
                <button
                  key={ex.id}
                  type="button"
                  className={`agenda-mini-pill branch-${branchKey} ${
                    done ? 'is-checked' : ''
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
                  <span className="agenda-mini-pill-dot">
                    {done && <Check size={9} strokeWidth={3.2} />}
                  </span>
                  <span>{label}</span>
                </button>
              )
            })}
          </div>
        )}

        {hasNote && (
          <span className="agenda-note-comment-dot" title="Tiene observación">
            <MessageSquare size={12} />
          </span>
        )}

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
                onClick={() => onQuickChangeOwner(act, nextOwner)}
                title={`Asignada a: ${label} · Clic para cambiar`}
              >
                {currentOwner === 'AMBOS' && <Users size={10} />}
                <span>{label}</span>
              </button>
            )
          })()
        ) : (
          mode === 'CONJUNTA' || mode === 'AMBOS_INDIVIDUAL' ? (
            <span className="agenda-note-tag">
              {mode === 'CONJUNTA' ? <Users size={10} /> : <CheckCircle2 size={10} />}
              <span>Ambos</span>
            </span>
          ) : null
        )}
      </div>
    </div>
  )
}
