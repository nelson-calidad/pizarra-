import { useState, useEffect } from 'react'
import { X, Check, Ban, Play, Clock, ExternalLink, Trash2 } from 'lucide-react'
import type { Activity, Execution, ExecStatus, Role } from '../types'
import { adjustWeekendToBusinessDay, formatDateTime, longDate } from '../lib/dates'
import { BRANCH_LABEL, describeRule, ROLE_LABEL, STATUS_LABEL, VISUAL_LABEL } from '../lib/labels'
import { leadDaysFor, toggleIndividualConfirmation, visualState } from '../lib/planner'
import { visualIcon } from './ExecutionRow'

type Props = {
  execution: Execution
  activity?: Activity
  history: Execution[]
  today: string
  currentUser: Role
  onUpdateExecution: (ex: Execution, patch: Partial<Execution>) => void
  onChangeStatus: (ex: Execution, status: ExecStatus, extra?: Partial<Execution>) => void
  onQuickChangeOwner?: (act: Activity, target: 'RAC' | 'ANALISTA' | 'AMBOS') => void
  onQuickUpdateTime?: (act: Activity, time: string) => void
  onDeleteActivity: (act: Activity) => void
  onClose: () => void
}

function parseTimeFromDesc(desc?: string): string {
  const m = (desc || '').match(/⏰\s*(\d{1,2}:\d{2})/)
  return m ? m[1] : ''
}

function stripTimeFromDesc(desc?: string): string {
  return (desc || '').replace(/^⏰\s*\d{1,2}:\d{2}\s*(·\s*)?/, '').trim()
}

export function ExecutionDetail({
  execution,
  activity,
  today,
  currentUser,
  onUpdateExecution,
  onChangeStatus,
  onQuickChangeOwner,
  onQuickUpdateTime,
  onDeleteActivity,
  onClose
}: Props) {
  const [note, setNote] = useState(execution.note || '')
  const [evidence, setEvidence] = useState(execution.evidence || '')
  const [reason, setReason] = useState(execution.reason || '')
  const [dueDate, setDueDate] = useState(execution.dueDate)
  const [timeVal, setTimeVal] = useState(parseTimeFromDesc(activity?.description))

  useEffect(() => {
    setNote(execution.note || '')
    setEvidence(execution.evidence || '')
    setReason(execution.reason || '')
    setDueDate(execution.dueDate)
    setTimeVal(parseTimeFromDesc(activity?.description))
  }, [execution, activity?.description])

  const v = visualState(execution, today, leadDaysFor(activity))
  const isRac = currentUser === 'RAC'
  const cleanDesc = stripTimeFromDesc(activity?.description)
  const mode = activity?.completionMode || execution.completionMode || 'CUALQUIERA'
  const currentOwner: 'ANALISTA' | 'RAC' | 'AMBOS' =
    mode === 'CONJUNTA' || mode === 'AMBOS_INDIVIDUAL'
      ? 'AMBOS'
      : (activity?.responsible || execution.executor) === 'RAC'
      ? 'RAC'
      : 'ANALISTA'

  const saveFields = () => {
    onUpdateExecution(execution, {
      note: note.trim() || undefined,
      evidence: evidence.trim() || undefined,
      reason: reason.trim() || undefined,
      dueDate: dueDate || execution.dueDate
    })
  }

  return (
    <aside className="detail-panel">
      <div className="detail-header">
        <div className="detail-header-left">
          <span className={`state-badge state-${v}`}>
            {visualIcon(v)}
            <span>{VISUAL_LABEL[v]}</span>
          </span>
          {execution.branch !== 'GENERAL' && (
            <span className={`branch-pill branch-${execution.branch.toLowerCase()}`}>
              {BRANCH_LABEL[execution.branch]}
            </span>
          )}
        </div>
        <button type="button" className="panel-close-btn" onClick={onClose} title="Cerrar">
          <X size={18} strokeWidth={2} />
        </button>
      </div>

      <div className="detail-content">
        <h2 className="exec-detail-title">
          {activity?.name || execution.activityName || 'Actividad'}
        </h2>
        <p className="exec-detail-desc">
          {longDate(dueDate)}
          {timeVal ? ` · ${timeVal}` : ''}
          {activity && activity.frequency !== 'UNICA' ? ` · ${describeRule(activity)}` : ''}
        </p>
        {cleanDesc && <p className="exec-detail-desc">{cleanDesc}</p>}

        {/* Estado */}
        <div className="status-selector-grid">
          {(['PENDIENTE', 'EN_CURSO', 'REALIZADA', 'NO_REALIZADA'] as ExecStatus[]).map(st => {
            const isIndividual = mode === 'AMBOS_INDIVIDUAL'
            const myDone = execution.confirmations?.[currentUser]?.status === 'REALIZADA'
            const isActive = isIndividual
              ? st === 'REALIZADA'
                ? myDone || execution.status === 'REALIZADA'
                : st === 'PENDIENTE'
                ? !myDone && execution.status !== 'NO_REALIZADA' && execution.status !== 'EN_CURSO'
                : execution.status === st
              : execution.status === st

            return (
              <button
                type="button"
                key={st}
                className={`status-option-btn status-opt-${st.toLowerCase()} ${
                  isActive ? 'active' : ''
                }`}
                onClick={() => {
                  const common = {
                    note: note.trim() || undefined,
                    evidence: evidence.trim() || undefined,
                    reason: reason.trim() || undefined
                  }
                  if (isIndividual && (st === 'REALIZADA' || st === 'PENDIENTE')) {
                    const shouldToggle =
                      (st === 'REALIZADA' && !myDone) || (st === 'PENDIENTE' && myDone)
                    if (shouldToggle) {
                      const patch = toggleIndividualConfirmation(execution, currentUser)
                      onChangeStatus(execution, patch.status || 'PENDIENTE', {
                        ...patch,
                        ...common
                      })
                      return
                    }
                  }
                  onChangeStatus(execution, st, common)
                }}
              >
                {st === 'REALIZADA' && <Check size={13} strokeWidth={2.5} />}
                {st === 'EN_CURSO' && <Play size={12} />}
                {st === 'NO_REALIZADA' && <Ban size={13} />}
                {st === 'PENDIENTE' && <Clock size={12} />}
                <span>{STATUS_LABEL[st]}</span>
              </button>
            )
          })}
        </div>

        {mode === 'AMBOS_INDIVIDUAL' && (
          <p className="exec-detail-desc" style={{ marginTop: -4, fontSize: 12 }}>
            Confirmación individual:{' '}
            <strong>
              RAC {execution.confirmations?.RAC?.status === 'REALIZADA' ? '✓' : '○'}
            </strong>{' '}
            ·{' '}
            <strong>
              Analista {execution.confirmations?.ANALISTA?.status === 'REALIZADA' ? '✓' : '○'}
            </strong>
          </p>
        )}

        {/* Solo RAC: Cuándo y Para quién (súper simple, sin modales feos) */}
        {isRac && (
          <div className="detail-fields-card">
            <div className="quick-field-row">
              <label className="quick-field">
                <span>Cuándo</span>
                <input
                  type="date"
                  value={dueDate}
                  onChange={e => {
                    const raw = e.target.value
                    const adjusted =
                      raw && activity?.businessDaysOnly ? adjustWeekendToBusinessDay(raw) : raw
                    setDueDate(adjusted)
                    if (adjusted) onUpdateExecution(execution, { dueDate: adjusted })
                  }}
                />
              </label>
              <label className="quick-field">
                <span>Hora</span>
                <input
                  type="time"
                  value={timeVal}
                  onChange={e => {
                    const nextT = e.target.value
                    setTimeVal(nextT)
                    if (activity && onQuickUpdateTime) onQuickUpdateTime(activity, nextT)
                  }}
                />
              </label>
            </div>

            {activity && onQuickChangeOwner && (
              <div className="quick-field" style={{ marginTop: 10 }}>
                <span>Para quién</span>
                <div className="quick-seg-row">
                  {(
                    [
                      ['ANALISTA', 'Analista'],
                      ['RAC', 'RAC'],
                      ['AMBOS', 'Ambos']
                    ] as const
                  ).map(([val, lbl]) => (
                    <button
                      key={val}
                      type="button"
                      className={`quick-seg-btn ${currentOwner === val ? 'active' : ''}`}
                      onClick={() => onQuickChangeOwner(activity, val)}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Observación y evidencia (idéntico para RAC y Analista) */}
        <div className="exec-detail-section">
          <span className="detail-section-title">Observaciones</span>
          <textarea
            className="form-textarea"
            rows={4}
            value={note}
            onChange={e => setNote(e.target.value)}
            onBlur={saveFields}
            placeholder="Anotá observaciones, hallazgos o comentarios…"
          />

          <label className="form-block" style={{ marginTop: 12 }}>
            <span className="detail-section-title">Enlace a evidencia (opcional)</span>
            <div className="evidence-input-row">
              <input
                className="form-input"
                value={evidence}
                onChange={e => setEvidence(e.target.value)}
                onBlur={saveFields}
                placeholder="https://drive.google.com/..."
              />
              {evidence && (
                <a
                  href={evidence}
                  target="_blank"
                  rel="noreferrer"
                  className="btn-evidence-open"
                  title="Abrir documento"
                >
                  <ExternalLink size={14} />
                </a>
              )}
            </div>
          </label>

          {execution.status === 'NO_REALIZADA' && (
            <label className="form-block" style={{ marginTop: 10 }}>
              <span className="detail-section-title">Motivo</span>
              <input
                className="form-input"
                value={reason}
                onChange={e => setReason(e.target.value)}
                onBlur={saveFields}
                placeholder="Motivo breve…"
              />
            </label>
          )}
        </div>

        {execution.completedAt && (
          <p className="exec-detail-desc" style={{ marginTop: 4 }}>
            Finalizada el {formatDateTime(execution.completedAt)}
            {execution.completedBy ? ` por ${ROLE_LABEL[execution.completedBy]}` : ''}
          </p>
        )}

        {/* Desactivar / quitar actividad (disponible para RAC y Analista) */}
        {activity && (
          <div className="detail-footer-actions">
            <button
              type="button"
              className="btn-detail-action btn-detail-danger"
              onClick={() => {
                if (window.confirm('¿Desactivar esta actividad de la agenda?')) {
                  onDeleteActivity(activity)
                  onClose()
                }
              }}
            >
              <Trash2 size={14} />
              <span>Desactivar</span>
            </button>
          </div>
        )}
      </div>
    </aside>
  )
}
