import { useMemo, useState } from 'react'
import {
  ChevronLeft, ChevronRight, Plus, Calendar,
  Check, Ban, ChevronDown, ChevronUp, Edit3, Copy, PauseCircle, PlayCircle,
  Trash2, Sparkles, CheckCircle2, Upload, Search, X, MoreVertical, RotateCcw, Eye
} from 'lucide-react'
import type {
  Activity, AgendaView, BranchScope, Execution, ExecStatus, Frequency, Note, PlannerEvent, Role
} from '../types'
import {
  addDays, capitalize, daysInMonth, endOfMonth, fromParts, longDate,
  monthLabel, parseISO, shortDate, weekday, weekdayName, isValidISO, weekdayNameByIndex,
  isWeekend
} from '../lib/dates'
import {
  BRANCH_LABEL, eventTypeLabel, FREQ_LABEL, ROLE_LABEL
} from '../lib/labels'
import {
  buildExecutions, buildTodayView, buildWeekView, buildBacklogView,
  groupExecutionsByActivity, isResolvedForPerson, matchesFilter,
  type DailyBacklogGroup
} from '../lib/planner'
import { ExecutionRow } from './ExecutionRow'
import { GroupedExecutionCard } from './GroupedExecutionCard'
import { ImportModal } from './ImportModal'
import { SUGGESTED_TEMPLATES, type ActivityTemplate } from '../lib/templates'

type Props = {
  activities: Activity[]
  persistedExecutions: Execution[]
  events: PlannerEvent[]
  notes: Note[]
  today: string
  currentUser: Role
  personFilter?: Role | 'TODOS'
  onPersonFilterChange?: (p: Role | 'TODOS') => void
  branchFilter: BranchScope | 'TODAS'
  onBranchFilterChange: (b: BranchScope | 'TODAS') => void
  query: string
  onChangeStatus: (ex: Execution, status: ExecStatus, extra?: Partial<Execution>) => void
  onBatchResolveBacklog: (items: Execution[], status: ExecStatus, reason?: string) => void
  onChangeExecutor: (ex: Execution, executor: Role) => void
  onRescheduleExecution: (ex: Execution, newDate: string) => void
  onSaveObservation: (ex: Execution, note: string, evidence?: string) => void
  onSelectExecution: (ex: Execution) => void
  onSelectNote: (n: Note) => void
  onOpenNewActivity: (prefill?: Partial<Activity>) => void
  onEditActivity: (act: Activity) => void
  onDuplicateActivity: (act: Activity) => void
  onTogglePauseActivity: (act: Activity) => void
  onDeleteActivity: (act: Activity) => void
  onRestoreActivity?: (act: Activity) => void
  onQuickChangeOwner?: (act: Activity, target: 'RAC' | 'ANALISTA' | 'AMBOS') => void
  onQuickAddActivity?: (data: {
    name: string
    date: string
    time?: string
    notes?: string
    responsible: Role
    shared?: boolean
    branch: BranchScope
    completed?: boolean
  }) => void
  onQueryChange?: (q: string) => void
  onOpenEvents: () => void
  onQuickCreateTemplate: (tpl: ActivityTemplate) => void
  onImportActivities: (acts: Activity[]) => void
  isLoading?: boolean
}

export function AgendaSection({
  activities,
  persistedExecutions,
  events,
  today,
  currentUser,
  personFilter = 'TODOS',
  branchFilter,
  query,
  onChangeStatus,
  onBatchResolveBacklog,
  onChangeExecutor,
  onRescheduleExecution,
  onSaveObservation,
  onSelectExecution,
  onOpenNewActivity,
  onEditActivity,
  onDuplicateActivity,
  onTogglePauseActivity,
  onDeleteActivity,
  onRestoreActivity,
  onQuickChangeOwner,
  onQuickAddActivity,
  onOpenEvents,
  onQuickCreateTemplate,
  onImportActivities,
  isLoading = false
}: Props) {
  // Vista inicial de Agenda: HOY (Punto 3)
  const [agendaView, setAgendaView] = useState<AgendaView>('today')
  const [showCatalog, setShowCatalog] = useState(false)
  const [showCompletedToday, setShowCompletedToday] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [previewAsAnalyst, setPreviewAsAnalyst] = useState(false)
  const [showTodayList, setShowTodayList] = useState(true)
  const [showWeekList, setShowWeekList] = useState(false)
  const [quickText, setQuickText] = useState('')
  const [quickTime, setQuickTime] = useState('')
  const [quickOwner, setQuickOwner] = useState<'RAC' | 'ANALISTA' | 'AMBOS'>('RAC')
  const [showDailyInCal, setShowDailyInCal] = useState(false)
  const [quickDrawer, setQuickDrawer] = useState<{
    open: boolean
    name: string
    date: string
    time: string
    notes: string
    owner: 'ANALISTA' | 'RAC' | 'AMBOS'
    branch: BranchScope
    completed: boolean
  }>({
    open: false,
    name: '',
    date: today,
    time: '',
    notes: '',
    owner: 'ANALISTA',
    branch: 'GENERAL',
    completed: false
  })

  const openQuickDrawer = (prefill?: Partial<typeof quickDrawer>) => {
    setQuickDrawer({
      open: true,
      name: prefill?.name ?? quickText.trim(),
      date: prefill?.date ?? selectedDay,
      time: prefill?.time ?? quickTime,
      notes: prefill?.notes ?? '',
      owner: prefill?.owner ?? (isAnalystMode ? 'ANALISTA' : quickOwner),
      branch:
        prefill?.branch ??
        (branchFilter === 'JUJUY' || branchFilter === 'SALTA' ? branchFilter : 'GENERAL'),
      completed: prefill?.completed ?? false
    })
  }

  const handleSaveQuickDrawer = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = quickDrawer.name.trim()
    if (!clean || !onQuickAddActivity) return
    onQuickAddActivity({
      name: clean,
      date: quickDrawer.date || selectedDay,
      time: quickDrawer.time.trim() || undefined,
      notes: quickDrawer.notes.trim() || undefined,
      responsible: quickDrawer.owner === 'RAC' ? 'RAC' : 'ANALISTA',
      shared: quickDrawer.owner === 'AMBOS',
      branch: quickDrawer.branch,
      completed: quickDrawer.completed
    })
    setQuickText('')
    setQuickTime('')
    setQuickDrawer(d => ({ ...d, open: false, name: '', time: '', notes: '', completed: false }))
  }
  const [cardOrder, setCardOrder] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('agenda-today-card-order')
      const parsed = raw ? JSON.parse(raw) : []
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  })
  const [dragItem, setDragItem] = useState<{
    activityId: string
    zone: 'today' | 'week'
    items: Execution[]
  } | null>(null)
  const [dropZone, setDropZone] = useState<'today' | 'week' | null>(null)
  const [dropCardId, setDropCardId] = useState<string | null>(null)

  const isAnalystMode = currentUser === 'ANALISTA' || (currentUser === 'RAC' && previewAsAnalyst)
  const effectivePerson: Role | 'TODOS' = isAnalystMode
    ? 'ANALISTA'
    : currentUser === 'RAC'
    ? 'RAC'
    : personFilter

  const saveCardOrder = (next: string[]) => {
    setCardOrder(next)
    try { localStorage.setItem('agenda-today-card-order', JSON.stringify(next)) } catch {}
  }

  const nextWorkdayISO = (iso: string) => {
    let d = addDays(iso, 1)
    while (isWeekend(d)) d = addDays(d, 1)
    return d
  }

  const handleToggleAnalystPreview = (enable: boolean) => {
    setPreviewAsAnalyst(enable)
    if (enable) {
      setShowCatalog(false)
      if (agendaView !== 'today' && agendaView !== 'week') setAgendaView('today')
    }
  }

  // Fecha seleccionada en la vista diaria (por defecto Hoy)
  const [selectedDay, setSelectedDay] = useState(today)

  // Fecha de referencia para Semana y Mes
  const [weekRef, setWeekRef] = useState(today)
  const initParts = parseISO(today)
  const [calYear, setCalYear] = useState(initParts.y)
  const [calMonth, setCalMonth] = useState(initParts.m)
  const [selectedCalDate, setSelectedCalDate] = useState(today)

  const actMap = useMemo(() => new Map(activities.map(a => [a.id, a])), [activities])
  const activeActivities = useMemo(
    () => activities.filter(a => a.state !== 'INACTIVA'),
    [activities]
  )

  const filter = useMemo(
    () => ({ person: effectivePerson, branch: 'TODAS' as const, query }),
    [effectivePerson, query]
  )

  // ---- Modelo HOY (o día seleccionado) ----
  const todayModel = useMemo(
    () => buildTodayView(activities, persistedExecutions, events, selectedDay, filter),
    [activities, persistedExecutions, events, selectedDay, filter]
  )

  const groupedTodayTasks = useMemo(() => {
    const groups = groupExecutionsByActivity(todayModel.todayTasks, actMap)
    if (!cardOrder.length) return groups
    const rank = new Map(cardOrder.map((id, idx) => [id, idx]))
    return [...groups].sort((a, b) => {
      const ra = rank.has(a.activityId) ? rank.get(a.activityId)! : 9999
      const rb = rank.has(b.activityId) ? rank.get(b.activityId)! : 9999
      return ra - rb
    })
  }, [todayModel.todayTasks, actMap, cardOrder])

  const pendingFulfillmentsToday = useMemo(
    () =>
      todayModel.todayTasks.filter(
        e => !isResolvedForPerson(e, effectivePerson, actMap.get(e.activityId))
      ).length,
    [todayModel.todayTasks, effectivePerson, actMap]
  )

  // Resto de la semana: flexibles próximas + pendientes de los días restantes de la semana
  const weekUpcomingGroups = useMemo(() => {
    const wd = weekday(selectedDay)
    const daysToSun = wd === 0 ? 0 : 7 - wd
    const fromNext = addDays(selectedDay, 1)
    const toSun = addDays(selectedDay, Math.max(daysToSun, 1))
    const weekRest =
      fromNext <= toSun
        ? buildExecutions(activities, persistedExecutions, events, fromNext, toSun).filter(e => {
            const act = actMap.get(e.activityId)
            if (act?.frequency === 'DIARIA') return false
            return (
              !isResolvedForPerson(e, effectivePerson, act) &&
              matchesFilter(e, filter, act, selectedDay)
            )
          })
        : []
    const todayIds = new Set(todayModel.todayTasks.map(e => e.id))
    const mergedMap = new Map<string, Execution>()
    for (const ex of [...todayModel.flexibleSoon, ...weekRest]) {
      if (!todayIds.has(ex.id) && !mergedMap.has(ex.id)) {
        mergedMap.set(ex.id, ex)
      }
    }
    return groupExecutionsByActivity(Array.from(mergedMap.values()), actMap)
  }, [activities, persistedExecutions, events, selectedDay, filter, actMap, todayModel.flexibleSoon, todayModel.todayTasks])

  const handleReorderToday = (fromId: string, toId: string) => {
    if (fromId === toId) return
    const ids = groupedTodayTasks.map(g => g.activityId)
    const fromIdx = ids.indexOf(fromId)
    const toIdx = ids.indexOf(toId)
    if (fromIdx < 0 || toIdx < 0) return
    const next = [...ids]
    const [moved] = next.splice(fromIdx, 1)
    next.splice(toIdx, 0, moved)
    saveCardOrder(next)
  }

  const handleDropToZone = (targetZone: 'today' | 'week') => {
    if (!dragItem) return
    if (dragItem.zone === 'week' && targetZone === 'today') {
      dragItem.items
        .filter(ex => ex.status !== 'REALIZADA' && ex.status !== 'NO_REALIZADA')
        .forEach(ex => onRescheduleExecution(ex, selectedDay))
    } else if (dragItem.zone === 'today' && targetZone === 'week') {
      const targetDate = nextWorkdayISO(selectedDay)
      dragItem.items
        .filter(ex => ex.status !== 'REALIZADA' && ex.status !== 'NO_REALIZADA')
        .forEach(ex => onRescheduleExecution(ex, targetDate))
    }
    setDragItem(null)
    setDropZone(null)
    setDropCardId(null)
  }

  const groupedCompletedToday = useMemo(
    () => groupExecutionsByActivity(todayModel.completedToday, actMap),
    [todayModel.completedToday, actMap]
  )

  const todayEvents = useMemo(
    () =>
      events.filter(
        ev =>
          ev.state === 'ACTIVO' &&
          ev.date === selectedDay &&
          (branchFilter === 'TODAS' || ev.branch === 'AMBAS' || ev.branch === branchFilter)
      ),
    [events, selectedDay, branchFilter]
  )

  // ---- Modelo SEMANA ----
  const weekModel = useMemo(
    () => buildWeekView(activities, persistedExecutions, events, weekRef, today, filter),
    [activities, persistedExecutions, events, weekRef, today, filter]
  )

  // ---- Modelo ANTERIORES ----
  const backlogModel = useMemo(
    () => buildBacklogView(activities, persistedExecutions, events, today, filter),
    [activities, persistedExecutions, events, today, filter]
  )

  const groupedBacklogTasks = useMemo(
    () => groupExecutionsByActivity(backlogModel.overdueTasks, actMap),
    [backlogModel.overdueTasks, actMap]
  )

  // ---- Modelo MES ----
  const mStart = fromParts(calYear, calMonth, 1)
  const mEnd = endOfMonth(mStart)
  const startDow = weekday(mStart)
  const totalDays = daysInMonth(calYear, calMonth)

  const monthExecutions = useMemo(() => {
    const raw = buildExecutions(activities, persistedExecutions, events, mStart, mEnd)
    return raw.filter(e => matchesFilter(e, filter, actMap.get(e.activityId), today))
  }, [activities, persistedExecutions, events, mStart, mEnd, filter, actMap, today])

  const monthEvents = useMemo(
    () =>
      events.filter(
        ev =>
          ev.state === 'ACTIVO' &&
          ev.date >= mStart &&
          ev.date <= mEnd &&
          (branchFilter === 'TODAS' || ev.branch === 'AMBAS' || ev.branch === branchFilter)
      ),
    [events, mStart, mEnd, branchFilter]
  )

  const stepMonth = (dir: -1 | 1) => {
    const total = calYear * 12 + (calMonth - 1) + dir
    const ny = Math.floor(total / 12)
    const nm = (total % 12) + 1
    setCalYear(ny)
    setCalMonth(nm)
    setSelectedCalDate(fromParts(ny, nm, 1))
  }

  const naturalDayTitle = useMemo(() => {
    const raw = longDate(selectedDay).replace(/\s+de\s+\d{4}$/i, '')
    return raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : raw
  }, [selectedDay])

  return (
    <section className="agenda-page">
      {/* UNA SOLA BARRA SUPERIOR: Fecha/Navegación a la izquierda · Agenda / Calendario (+ RAC) a la derecha */}
      <div className="agenda-toolbar agenda-single-topbar">
        <div className="agenda-topbar-left">
          {!showCatalog && agendaView === 'month' ? (
            <>
              <div className="today-day-switcher">
                <button
                  type="button"
                  className="today-day-btn"
                  onClick={() => stepMonth(-1)}
                  title="Mes anterior"
                  aria-label="Mes anterior"
                >
                  <ChevronLeft size={15} />
                </button>
                <button
                  type="button"
                  className="today-day-pill"
                  onClick={() => {
                    setCalYear(initParts.y)
                    setCalMonth(initParts.m)
                    setSelectedCalDate(today)
                  }}
                >
                  Hoy
                </button>
                <button
                  type="button"
                  className="today-day-btn"
                  onClick={() => stepMonth(1)}
                  title="Mes siguiente"
                  aria-label="Mes siguiente"
                >
                  <ChevronRight size={15} />
                </button>
              </div>
              <h1 className="today-title">{capitalize(monthLabel(mStart.slice(0, 7)))}</h1>
            </>
          ) : !showCatalog ? (
            <>
              <div className="today-day-switcher" role="group" aria-label="Cambiar de día">
                <button
                  type="button"
                  className="today-day-btn"
                  onClick={() => setSelectedDay(d => addDays(d, -1))}
                  title="Día anterior"
                  aria-label="Día anterior"
                >
                  <ChevronLeft size={15} />
                </button>
                <button
                  type="button"
                  className={`today-day-pill ${selectedDay === today ? 'is-active' : ''}`}
                  onClick={() => setSelectedDay(today)}
                >
                  Hoy
                </button>
                <button
                  type="button"
                  className={`today-day-pill ${selectedDay === addDays(today, 1) ? 'is-active' : ''}`}
                  onClick={() => setSelectedDay(addDays(today, 1))}
                >
                  Mañana
                </button>
                <button
                  type="button"
                  className="today-day-btn"
                  onClick={() => setSelectedDay(d => addDays(d, 1))}
                  title="Día siguiente"
                  aria-label="Día siguiente"
                >
                  <ChevronRight size={15} />
                </button>
                <label className="today-day-btn today-day-picker" title="Elegir fecha">
                  <Calendar size={14} />
                  <input
                    type="date"
                    value={selectedDay}
                    onChange={e => e.target.value && setSelectedDay(e.target.value)}
                    aria-label="Elegir fecha"
                  />
                </label>
              </div>
              <h1 className="today-title">{naturalDayTitle}</h1>
            </>
          ) : (
            <h1 className="today-title">Catálogo de actividades</h1>
          )}
        </div>

        <div className="agenda-topbar-right">
          <div className="agenda-views-tabs" role="tablist" aria-label="Secciones de Agenda">
            <button
              type="button"
              role="tab"
              aria-selected={!showCatalog && agendaView !== 'month'}
              className={`agenda-tab-btn ${!showCatalog && agendaView !== 'month' ? 'active' : ''}`}
              onClick={() => {
                setShowCatalog(false)
                setAgendaView('today')
              }}
            >
              <span>Agenda</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={!showCatalog && agendaView === 'month'}
              className={`agenda-tab-btn ${!showCatalog && agendaView === 'month' ? 'active' : ''}`}
              onClick={() => {
                setShowCatalog(false)
                setAgendaView('month')
              }}
            >
              <Calendar size={14} />
              <span>Calendario</span>
            </button>

            {currentUser === 'RAC' && !isAnalystMode && (
              <button
                type="button"
                role="tab"
                aria-selected={showCatalog}
                className={`agenda-tab-btn ${showCatalog ? 'active' : ''}`}
                onClick={() => setShowCatalog(true)}
              >
                <span>Catálogo</span>
                <em className="tab-pill tone-muted">{activeActivities.length}</em>
              </button>
            )}
          </div>

          {currentUser === 'RAC' && (
            <div className="segmented-control segmented-xs agenda-role-switch" aria-label="Modo de vista">
              <button
                type="button"
                className={!previewAsAnalyst ? 'active' : ''}
                onClick={() => handleToggleAnalystPreview(false)}
                title="Ver todas las actividades y Catálogo (RAC)"
              >
                RAC
              </button>
              <button
                type="button"
                className={previewAsAnalyst ? 'active' : ''}
                onClick={() => handleToggleAnalystPreview(true)}
                title="Ver y gestionar desde la vista de la Analista"
              >
                <Eye size={12} style={{ display: 'inline', verticalAlign: 'middle', marginRight: 3 }} />
                Analista
              </button>
            </div>
          )}
        </div>
      </div>

      {/* PANEL DE CATÁLOGO DE ACTIVIDADES */}
      {showCatalog ? (
        <CatalogView
          activities={activities}
          onOpenNewActivity={onOpenNewActivity}
          onEditActivity={onEditActivity}
          onDuplicateActivity={onDuplicateActivity}
          onTogglePauseActivity={onTogglePauseActivity}
          onDeleteActivity={onDeleteActivity}
          onRestoreActivity={onRestoreActivity}
          onQuickChangeOwner={onQuickChangeOwner}
          onQuickCreateTemplate={onQuickCreateTemplate}
          onOpenImport={() => setImportOpen(true)}
          onClose={() => setShowCatalog(false)}
        />
      ) : isLoading && activeActivities.length === 0 ? (
        <div className="agenda-loading-screen" role="status" aria-live="polite">
          <div className="agenda-loading-card">
            <div className="spinner-subtle" />
            <span className="agenda-loading-title">Cargando actividades…</span>
            <span className="agenda-loading-sub">Sincronizando con Google Sheets</span>
          </div>
        </div>
      ) : activeActivities.length === 0 && persistedExecutions.length === 0 ? (
        <OnboardingEmpty
          onOpenNewActivity={onOpenNewActivity}
          onQuickCreateTemplate={onQuickCreateTemplate}
          onOpenImport={() => setImportOpen(true)}
        />
      ) : agendaView === 'today' ? (
        /* =========================================================
           VISTA 1: HOY (La pantalla más importante)
           ========================================================= */
        <div className="today-container">
          {todayEvents.length > 0 && (
            <div className="today-events-strip">
              {todayEvents.map(ev => (
                <div className="today-event-chip" key={ev.id} onClick={onOpenEvents}>
                  <span>★ {selectedDay === today ? 'Hoy' : shortDate(selectedDay)}: {ev.title || eventTypeLabel(ev.type)}</span>
                  <span className={`branch-pill branch-${ev.branch.toLowerCase()}`}>
                    {BRANCH_LABEL[ev.branch]}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Entrada rápida: Enter agrega directo, o "Agregar" abre el panel completo (hora, día, observaciones, finalizada) */}
          {onQuickAddActivity && (
            <form
              className="agenda-quick-add"
              onSubmit={e => {
                e.preventDefault()
                const clean = quickText.trim()
                if (!clean) {
                  openQuickDrawer()
                  return
                }
                onQuickAddActivity({
                  name: clean,
                  date: selectedDay,
                  time: quickTime.trim() || undefined,
                  responsible: isAnalystMode
                    ? 'ANALISTA'
                    : quickOwner === 'RAC'
                    ? 'RAC'
                    : 'ANALISTA',
                  shared: !isAnalystMode && quickOwner === 'AMBOS',
                  branch: 'GENERAL'
                })
                setQuickText('')
                setQuickTime('')
              }}
            >
              <Plus size={16} className="agenda-quick-plus" />
              <input
                type="text"
                className="agenda-quick-input"
                value={quickText}
                onChange={e => setQuickText(e.target.value)}
                placeholder={
                  currentUser === 'RAC'
                    ? `Anotar para ${
                        isAnalystMode
                          ? 'Analista'
                          : quickOwner === 'ANALISTA'
                          ? 'Analista'
                          : quickOwner === 'AMBOS'
                          ? 'Ambos'
                          : 'RAC'
                      } (${selectedDay === today ? 'hoy' : shortDate(selectedDay)})…`
                    : `Anotar tarea o reunión para ${selectedDay === today ? 'hoy' : shortDate(selectedDay)}…`
                }
                maxLength={180}
              />
              <label className="agenda-quick-time" title="Hora opcional">
                <input
                  type="time"
                  value={quickTime}
                  onChange={e => setQuickTime(e.target.value)}
                  aria-label="Hora opcional"
                />
              </label>
              {currentUser === 'RAC' && !isAnalystMode && (
                <button
                  type="button"
                  className={`agenda-quick-chip ${
                    quickOwner === 'ANALISTA'
                      ? 'is-analista'
                      : quickOwner === 'AMBOS'
                      ? 'is-ambos'
                      : 'is-rac'
                  }`}
                  onClick={() =>
                    setQuickOwner(o =>
                      o === 'RAC' ? 'ANALISTA' : o === 'ANALISTA' ? 'AMBOS' : 'RAC'
                    )
                  }
                  title="Elegir a quién derivar (RAC / Analista / Ambos)"
                >
                  {quickOwner === 'ANALISTA'
                    ? '→ Analista'
                    : quickOwner === 'AMBOS'
                    ? '→ Ambos'
                    : '→ RAC'}
                </button>
              )}
              <button
                type="button"
                className="agenda-quick-submit"
                onClick={() => openQuickDrawer()}
                title="Abrir panel para elegir día, hora, observaciones o marcar finalizada"
              >
                Agregar
              </button>
            </form>
          )}

          {/* Actividades para el día seleccionado (protagonista con barra de progreso) */}
          {(() => {
            const totalDayFulfillments =
              pendingFulfillmentsToday + todayModel.completedToday.length
            const doneDayFulfillments = todayModel.completedToday.length
            const pct =
              totalDayFulfillments > 0
                ? Math.round((doneDayFulfillments / totalDayFulfillments) * 100)
                : 0
            const allDoneDay = totalDayFulfillments > 0 && pendingFulfillmentsToday === 0
            return (
              <div
                className={`exec-group exec-group-today agenda-mini-section ${
                  dropZone === 'today' ? 'is-drop-zone-active' : ''
                }`}
                onDragOver={e => {
                  e.preventDefault()
                  if (dragItem && dropZone !== 'today') setDropZone('today')
                }}
                onDragLeave={e => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    setDropZone(z => (z === 'today' ? null : z))
                  }
                }}
                onDrop={e => {
                  e.preventDefault()
                  handleDropToZone('today')
                }}
              >
                <button
                  type="button"
                  className="agenda-mini-sec-head agenda-today-hero-head"
                  onClick={() => setShowTodayList(v => !v)}
                  aria-expanded={showTodayList}
                >
                  <span className="agenda-mini-sec-left">
                    {showTodayList ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                    <span className="agenda-today-hero-label">
                      {selectedDay === today
                        ? 'Para hoy'
                        : selectedDay === addDays(today, 1)
                        ? 'Para mañana'
                        : selectedDay === addDays(today, -1)
                        ? 'Ayer'
                        : `Para el ${shortDate(selectedDay)}`}
                    </span>
                  </span>
                  {totalDayFulfillments > 0 && (
                    <span className="today-progress-wrap">
                      <span className={`today-progress-text ${allDoneDay ? 'is-complete' : ''}`}>
                        {allDoneDay
                          ? '¡Día completado!'
                          : `${doneDayFulfillments} de ${totalDayFulfillments} hechas`}
                      </span>
                      <span className="today-progress-track" aria-hidden="true">
                        <span
                          className={`today-progress-fill ${allDoneDay ? 'is-complete' : ''}`}
                          style={{ width: `${pct}%` }}
                        />
                      </span>
                    </span>
                  )}
                </button>
            {showTodayList && (
              todayModel.todayTasks.length === 0 ? (
                <div className="agenda-mini-empty">
                  <CheckCircle2 size={16} />
                  <span>
                    {selectedDay === today
                      ? 'Día despejado. Podés anotar arriba o desplegar "En esta semana".'
                      : `Sin pendientes para el ${shortDate(selectedDay)}.`}
                  </span>
                </div>
              ) : (
                <div className="agenda-mini-list">
                  {groupedTodayTasks.map(group => (
                    <GroupedExecutionCard
                      key={group.activityId}
                      group={group}
                      today={today}
                      currentUser={currentUser}
                      viewingRole={isAnalystMode ? 'ANALISTA' : currentUser}
                      draggableCard={true}
                      isDragging={dragItem?.activityId === group.activityId && dragItem.zone === 'today'}
                      isDropTarget={dropCardId === group.activityId}
                      onCardDragStart={() =>
                        setDragItem({ activityId: group.activityId, zone: 'today', items: group.items })
                      }
                      onCardDragEnd={() => {
                        setDragItem(null)
                        setDropZone(null)
                        setDropCardId(null)
                      }}
                      onCardDragOver={e => {
                        e.preventDefault()
                        if (dragItem?.zone === 'today' && dragItem.activityId !== group.activityId) {
                          setDropCardId(group.activityId)
                        }
                      }}
                      onCardDrop={e => {
                        e.preventDefault()
                        e.stopPropagation()
                        if (dragItem?.zone === 'today') {
                          handleReorderToday(dragItem.activityId, group.activityId)
                          setDragItem(null)
                          setDropZone(null)
                          setDropCardId(null)
                        } else {
                          handleDropToZone('today')
                        }
                      }}
                      onChangeStatus={onChangeStatus}
                      onChangeExecutor={onChangeExecutor}
                      onReschedule={onRescheduleExecution}
                      onSaveObservation={onSaveObservation}
                      onSelect={onSelectExecution}
                      onEditActivity={onEditActivity}
                      onDuplicateActivity={onDuplicateActivity}
                      onTogglePauseActivity={onTogglePauseActivity}
                      onQuickChangeOwner={onQuickChangeOwner}
                    />
                  ))}
                </div>
              )
            )}
              </div>
            )
          })()}

          {/* 3. Apartado secundario plegable: En esta semana (oculto por defecto para no agobiar) */}
          {(weekUpcomingGroups.length > 0 || dragItem?.zone === 'today') && (
            <div
              className={`exec-group group-secondary exec-group-week agenda-mini-section ${
                dropZone === 'week' ? 'is-drop-zone-active' : ''
              }`}
              onDragOver={e => {
                e.preventDefault()
                if (dragItem && dropZone !== 'week') setDropZone('week')
              }}
              onDragLeave={e => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                  setDropZone(z => (z === 'week' ? null : z))
                }
              }}
              onDrop={e => {
                e.preventDefault()
                handleDropToZone('week')
              }}
            >
              <button
                type="button"
                className="agenda-mini-sec-head"
                onClick={() => setShowWeekList(v => !v)}
                aria-expanded={showWeekList}
              >
                <span className="agenda-mini-sec-left">
                  {showWeekList ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  <span>En esta semana</span>
                  <span className="agenda-mini-sec-hint">clic para ver · arrastrá hacia arriba para pasar a hoy</span>
                </span>
                <span className="agenda-mini-sec-count">{weekUpcomingGroups.length}</span>
              </button>
              {showWeekList && (
                <div className="agenda-mini-list">
                  {weekUpcomingGroups.map(group => (
                    <GroupedExecutionCard
                      key={group.activityId}
                      group={group}
                      today={today}
                      currentUser={currentUser}
                      viewingRole={isAnalystMode ? 'ANALISTA' : currentUser}
                      draggableCard={true}
                      isDragging={dragItem?.activityId === group.activityId && dragItem.zone === 'week'}
                      onCardDragStart={() =>
                        setDragItem({ activityId: group.activityId, zone: 'week', items: group.items })
                      }
                      onCardDragEnd={() => {
                        setDragItem(null)
                        setDropZone(null)
                        setDropCardId(null)
                      }}
                      onChangeStatus={onChangeStatus}
                      onChangeExecutor={onChangeExecutor}
                      onReschedule={onRescheduleExecution}
                      onSaveObservation={onSaveObservation}
                      onSelect={onSelectExecution}
                      onEditActivity={onEditActivity}
                      onDuplicateActivity={onDuplicateActivity}
                      onTogglePauseActivity={onTogglePauseActivity}
                      onQuickChangeOwner={onQuickChangeOwner}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 4. Realizadas (mismo diseño prolijo que En esta semana) */}
          {todayModel.completedToday.length > 0 && (
            <div className="exec-group exec-group-week agenda-mini-section">
              <button
                type="button"
                className="agenda-mini-sec-head"
                onClick={() => setShowCompletedToday(s => !s)}
                aria-expanded={showCompletedToday}
              >
                <span className="agenda-mini-sec-left">
                  {showCompletedToday ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  <Check size={13} style={{ color: '#10b981' }} />
                  <span>Realizadas</span>
                </span>
                <span className="agenda-mini-sec-count">{todayModel.completedToday.length}</span>
              </button>
              {showCompletedToday && (
                <div className="agenda-mini-list">
                  {groupedCompletedToday.map(group => (
                    <GroupedExecutionCard
                      key={group.activityId}
                      group={group}
                      today={today}
                      currentUser={currentUser}
                      viewingRole={isAnalystMode ? 'ANALISTA' : currentUser}
                      compact
                      onChangeStatus={onChangeStatus}
                      onChangeExecutor={onChangeExecutor}
                      onSaveObservation={onSaveObservation}
                      onSelect={onSelectExecution}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      ) : agendaView === 'week' ? (
        /* =========================================================
           VISTA 2: SEMANA (Lunes a Domingo + Flexibles de la semana)
           ========================================================= */
        <div className="week-container">
          <div className="period-nav-group">
            <button
              type="button"
              className="period-arrow-btn"
              onClick={() => setWeekRef(d => addDays(d, -7))}
              title="Semana anterior"
            >
              <ChevronLeft size={16} />
            </button>
            <h2 className="week-range-title">
              Semana del {shortDate(weekModel.weekStart)} al {shortDate(weekModel.weekEnd)}
            </h2>
            <button
              type="button"
              className="period-arrow-btn"
              onClick={() => setWeekRef(d => addDays(d, 7))}
              title="Semana siguiente"
            >
              <ChevronRight size={16} />
            </button>
            {weekModel.weekStart !== buildWeekView([], [], [], today, today).weekStart && (
              <button
                type="button"
                className="btn-today-chip"
                onClick={() => setWeekRef(today)}
              >
                Esta semana
              </button>
            )}
          </div>

          {/* Vencidas no resueltas de la semana */}
          {weekModel.overdueWeek && weekModel.overdueWeek.length > 0 && (
            <div className="exec-group group-overdue week-flexibles-box">
              <div className="exec-group-header">
                <h2>Vencidas pendientes de la semana</h2>
                <span className="group-count-pill tone-danger">
                  {weekModel.overdueWeek.length}
                </span>
              </div>
              <div className="exec-group-list">
                {weekModel.overdueWeek.map(ex => (
                  <ExecutionRow
                    key={ex.id}
                    execution={ex}
                    activity={actMap.get(ex.activityId)}
                    today={today}
                    currentUser={currentUser}
                    onChangeStatus={onChangeStatus}
                    onChangeExecutor={onChangeExecutor}
                    onReschedule={onRescheduleExecution}
                    onSaveObservation={onSaveObservation}
                    onSelect={onSelectExecution}
                    onEditActivity={onEditActivity}
                    onDuplicateActivity={onDuplicateActivity}
                    onTogglePauseActivity={onTogglePauseActivity}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Semanales flexibles sin día rígido */}
          {((weekModel.flexibleWeekly && weekModel.flexibleWeekly.length > 0) ||
            (!weekModel.flexibleWeekly && weekModel.flexibleWeek.length > 0)) && (
            <div className="exec-group week-flexibles-box">
              <div className="exec-group-header">
                <h2>Flexibles de la semana</h2>
                <span className="group-count-pill tone-info">
                  {(weekModel.flexibleWeekly || weekModel.flexibleWeek).filter(
                    e => e.status !== 'REALIZADA'
                  ).length}{' '}
                  pendientes
                </span>
              </div>
              <div className="exec-group-list">
                {(weekModel.flexibleWeekly || weekModel.flexibleWeek).map(ex => (
                  <ExecutionRow
                    key={ex.id}
                    execution={ex}
                    activity={actMap.get(ex.activityId)}
                    today={today}
                    currentUser={currentUser}
                    compact={ex.status === 'REALIZADA'}
                    onChangeStatus={onChangeStatus}
                    onChangeExecutor={onChangeExecutor}
                    onReschedule={onRescheduleExecution}
                    onSaveObservation={onSaveObservation}
                    onSelect={onSelectExecution}
                    onEditActivity={onEditActivity}
                    onDuplicateActivity={onDuplicateActivity}
                    onTogglePauseActivity={onTogglePauseActivity}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Ventanas mensuales abiertas durante la semana */}
          {weekModel.monthWindows && weekModel.monthWindows.length > 0 && (
            <div className="exec-group week-flexibles-box">
              <div className="exec-group-header">
                <h2>Ventanas mensuales activas</h2>
                <span className="group-count-pill tone-neutral">
                  {weekModel.monthWindows.filter(e => e.status !== 'REALIZADA').length} pendientes
                </span>
              </div>
              <div className="exec-group-list">
                {weekModel.monthWindows.map(ex => (
                  <ExecutionRow
                    key={ex.id}
                    execution={ex}
                    activity={actMap.get(ex.activityId)}
                    today={today}
                    currentUser={currentUser}
                    compact={ex.status === 'REALIZADA'}
                    onChangeStatus={onChangeStatus}
                    onChangeExecutor={onChangeExecutor}
                    onReschedule={onRescheduleExecution}
                    onSaveObservation={onSaveObservation}
                    onSelect={onSelectExecution}
                    onEditActivity={onEditActivity}
                    onDuplicateActivity={onDuplicateActivity}
                    onTogglePauseActivity={onTogglePauseActivity}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Días de lunes a domingo (destacando días laborables) */}
          <div className="week-days-stack">
            {weekModel.days.map(day => {
              const dayEvents = events.filter(
                ev =>
                  ev.state === 'ACTIVO' &&
                  ev.date === day.date &&
                  (branchFilter === 'TODAS' ||
                    ev.branch === 'AMBAS' ||
                    ev.branch === branchFilter)
              )
              if (day.items.length === 0 && dayEvents.length === 0) {
                return (
                  <div
                    key={day.date}
                    className={`week-day-card is-empty-compact ${day.isToday ? 'is-today' : ''}`}
                  >
                    <span className="week-day-label">
                      {capitalize(weekdayName(day.date))} {shortDate(day.date)}
                      {day.isToday && <em className="today-pill-badge" style={{ marginLeft: 6 }}>HOY</em>}
                    </span>
                    <small className="weekend-quiet">Sin actividades programadas</small>
                  </div>
                )
              }

              return (
                <div
                  key={day.date}
                  className={`week-day-card ${day.isToday ? 'is-today' : ''} ${
                    day.isBusinessDay ? 'is-workday' : 'is-weekend'
                  }`}
                >
                  <div className="week-day-header">
                    <div className="week-day-title">
                      <b>{capitalize(weekdayName(day.date))}</b>
                      <span>{shortDate(day.date)}</span>
                      {day.isToday && <em className="today-pill-badge">HOY</em>}
                    </div>
                    <span className="week-day-count">
                      {day.items.filter(i => i.status === 'REALIZADA').length}/{day.items.length}
                    </span>
                  </div>

                  {dayEvents.map(ev => (
                    <div key={ev.id} className="week-event-banner" onClick={onOpenEvents}>
                      ★ {ev.title || eventTypeLabel(ev.type)} ({BRANCH_LABEL[ev.branch]})
                    </div>
                  ))}

                  {day.items.length === 0 ? (
                    <p className="week-day-empty">Sin actividades fijas programadas.</p>
                  ) : (
                    <div className="exec-group-list">
                      {day.items.map(ex => (
                        <ExecutionRow
                          key={ex.id}
                          execution={ex}
                          activity={actMap.get(ex.activityId)}
                          today={today}
                          currentUser={currentUser}
                          compact={ex.status === 'REALIZADA'}
                          onChangeStatus={onChangeStatus}
                          onChangeExecutor={onChangeExecutor}
                          onReschedule={onRescheduleExecution}
                          onSaveObservation={onSaveObservation}
                          onSelect={onSelectExecution}
                          onEditActivity={onEditActivity}
                          onDuplicateActivity={onDuplicateActivity}
                          onTogglePauseActivity={onTogglePauseActivity}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      ) : agendaView === 'month' ? (
        /* =========================================================
           VISTA 3: CALENDARIO A PANTALLA COMPLETA (estilo Google/Notion Calendar)
           ========================================================= */
        <div className="fullcal-container">
          <div className="fullcal-subbar">
            <label className="fullcal-toggle-daily">
              <input
                type="checkbox"
                checked={showDailyInCal}
                onChange={e => setShowDailyInCal(e.target.checked)}
              />
              <span>Mostrar diarias</span>
            </label>
            <button
              type="button"
              className="btn-agenda-new-compact"
              onClick={() => openQuickDrawer({ date: selectedCalDate || today })}
            >
              <Plus size={14} strokeWidth={2.4} />
              <span>Agendar</span>
            </button>
          </div>

          <div className="fullcal-board">
            <div className="fullcal-weekdays">
              {['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map(d => (
                <div key={d}>{d}</div>
              ))}
            </div>
            <div className="fullcal-grid">
              {(() => {
                // Empezar la semana el Lunes (0=Lun .. 6=Dom)
                const mondayLead = startDow === 0 ? 6 : startDow - 1
                const blanks = Array.from({ length: mondayLead }, (_, i) => (
                  <div className="fullcal-cell is-empty" key={'b' + i} />
                ))
                const dayCells = Array.from({ length: totalDays }, (_, i) => {
                  const day = i + 1
                  const ds = fromParts(calYear, calMonth, day)
                  const isWknd = isWeekend(ds)
                  const dayRawExecs = monthExecutions.filter(e => {
                    const act = actMap.get(e.activityId)
                    if (!showDailyInCal && act?.frequency === 'DIARIA') return false
                    if (isWknd && act?.businessDaysOnly && e.status !== 'REALIZADA') return false
                    return e.dueDate === ds
                  })
                  const groupedDay = groupExecutionsByActivity(dayRawExecs, actMap).sort((a, b) => {
                    const ta = (a.activity?.description || '').match(/⏰\s*(\d{1,2}:\d{2})/)?.[1] || '99:99'
                    const tb = (b.activity?.description || '').match(/⏰\s*(\d{1,2}:\d{2})/)?.[1] || '99:99'
                    return ta.localeCompare(tb)
                  })
                  const dayEvents = monthEvents.filter(ev => ev.date === ds)

                  return (
                    <div
                      key={day}
                      className={`fullcal-cell ${ds === today ? 'is-today' : ''} ${
                        isWknd ? 'is-weekend' : ''
                      }`}
                      onDoubleClick={() => openQuickDrawer({ date: ds })}
                    >
                      <div className="fullcal-day-top">
                        <span className="fullcal-day-num">{day}</span>
                        <button
                          type="button"
                          className="fullcal-day-add"
                          onClick={e => {
                            e.stopPropagation()
                            openQuickDrawer({ date: ds })
                          }}
                          title={`Agendar el ${shortDate(ds)}`}
                          aria-label={`Agendar el ${shortDate(ds)}`}
                        >
                          <Plus size={12} />
                        </button>
                      </div>

                      <div className="fullcal-items">
                        {dayEvents.map(ev => (
                          <button
                            key={ev.id}
                            type="button"
                            className="fullcal-pill is-event"
                            onClick={onOpenEvents}
                            title={ev.title || eventTypeLabel(ev.type)}
                          >
                            <span>★ {ev.title || eventTypeLabel(ev.type)}</span>
                          </button>
                        ))}
                        {groupedDay.map(g => {
                          const done = g.items.every(ex => ex.status === 'REALIZADA')
                          const isPunctual = g.activity?.frequency === 'UNICA'
                          const timeStr = (g.activity?.description || '').match(/⏰\s*(\d{1,2}:\d{2})/)?.[1]
                          const targetExec =
                            g.items.find(ex => ex.status !== 'REALIZADA') || g.items[0]
                          return (
                            <button
                              key={g.activityId}
                              type="button"
                              className={`fullcal-pill ${
                                done ? 'is-done' : isPunctual ? 'is-punctual' : 'is-recurring'
                              }`}
                              onClick={() => targetExec && onSelectExecution(targetExec)}
                              title={`${timeStr ? timeStr + ' · ' : ''}${g.activityName}`}
                            >
                              {done && <Check size={10} strokeWidth={3} />}
                              {timeStr && <span className="fullcal-pill-time">{timeStr}</span>}
                              <span className="fullcal-pill-name">{g.activityName}</span>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )
                })
                const totalCells = blanks.length + dayCells.length
                const tailCount = totalCells % 7 === 0 ? 0 : 7 - (totalCells % 7)
                const tails = Array.from({ length: tailCount }, (_, i) => (
                  <div className="fullcal-cell is-empty" key={'t' + i} />
                ))
                return [...blanks, ...dayCells, ...tails]
              })()}
            </div>
          </div>
        </div>
      ) : (
        /* =========================================================
           VISTA 4: ANTERIORES (Compromisos vencidos no registrados)
           ========================================================= */
        <div className="backlog-container">
          <div className="today-header-line" style={{ marginBottom: 16 }}>
            <div>
              <h1 className="today-title">Actividades de períodos anteriores</h1>
              <p className="today-sub">
                {backlogModel.totalCount === 0
                  ? 'No hay actividades anteriores pendientes de registro.'
                  : `${backlogModel.totalCount} ${
                      backlogModel.totalCount === 1 ? 'fecha pendiente' : 'fechas pendientes'
                    } de registro`}
              </p>
            </div>
          </div>

          {backlogModel.totalCount === 0 ? (
            <div className="today-done-banner">
              <CheckCircle2 size={20} />
              <span>Todo al día. No tenés compromisos anteriores sin registrar.</span>
            </div>
          ) : (
            <div className="exec-group-list">
              {/* Acumulaciones compactas de actividades diarias */}
              {backlogModel.dailyBacklog.map(bg => (
                <DailyBacklogRow
                  key={`${bg.activityId}__${bg.branch}`}
                  group={bg}
                  onResolveAll={(status, reason) =>
                    onBatchResolveBacklog(bg.items, status, reason)
                  }
                />
              ))}

              {/* Tareas no diarias agrupadas por actividad */}
              {groupedBacklogTasks.map(group => (
                <GroupedExecutionCard
                  key={group.activityId}
                  group={group}
                  today={today}
                  currentUser={currentUser}
                  onChangeStatus={onChangeStatus}
                  onChangeExecutor={onChangeExecutor}
                  onReschedule={onRescheduleExecution}
                  onSaveObservation={onSaveObservation}
                  onSelect={onSelectExecution}
                  onEditActivity={onEditActivity}
                  onDuplicateActivity={onDuplicateActivity}
                  onTogglePauseActivity={onTogglePauseActivity}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* PANEL LATERAL RÁPIDO: AGREGAR TAREA / REUNIÓN CON HORA, DÍA, OBSERVACIONES Y ESTADO */}
      {quickDrawer.open && (
        <div
          className="quick-drawer-shade"
          onClick={e => {
            if (e.target === e.currentTarget) setQuickDrawer(d => ({ ...d, open: false }))
          }}
        >
          <aside className="quick-drawer" role="dialog" aria-modal="true" aria-label="Nueva tarea o reunión">
            <div className="quick-drawer-head">
              <div>
                <span className="quick-drawer-kicker">Agenda</span>
                <h3>Nueva tarea o reunión</h3>
              </div>
              <button
                type="button"
                className="quick-drawer-close"
                onClick={() => setQuickDrawer(d => ({ ...d, open: false }))}
                aria-label="Cerrar"
              >
                <X size={18} />
              </button>
            </div>

            <form className="quick-drawer-form" onSubmit={handleSaveQuickDrawer}>
              <label className="quick-field">
                <span>Actividad o reunión</span>
                <input
                  type="text"
                  required
                  autoFocus
                  maxLength={180}
                  value={quickDrawer.name}
                  onChange={e => setQuickDrawer(d => ({ ...d, name: e.target.value }))}
                  placeholder="Ej. Reunión con taller, HHEE con Fer…"
                />
              </label>

              <div className="quick-field-row">
                <label className="quick-field">
                  <span>Día</span>
                  <input
                    type="date"
                    required
                    value={quickDrawer.date}
                    onChange={e => setQuickDrawer(d => ({ ...d, date: e.target.value }))}
                  />
                </label>

                <label className="quick-field">
                  <span>Hora (opcional)</span>
                  <input
                    type="time"
                    value={quickDrawer.time}
                    onChange={e => setQuickDrawer(d => ({ ...d, time: e.target.value }))}
                  />
                </label>
              </div>

              <div className="quick-field">
                <span>Sucursal (opcional · elegí una o ambas)</span>
                <div className="quick-seg-row">
                  {(() => {
                    const hasJujuy = quickDrawer.branch === 'JUJUY' || quickDrawer.branch === 'AMBAS'
                    const hasSalta = quickDrawer.branch === 'SALTA' || quickDrawer.branch === 'AMBAS'
                    const toggleBranch = (target: 'JUJUY' | 'SALTA') => {
                      const nextJ = target === 'JUJUY' ? !hasJujuy : hasJujuy
                      const nextS = target === 'SALTA' ? !hasSalta : hasSalta
                      const nextBranch: BranchScope =
                        nextJ && nextS
                          ? 'AMBAS'
                          : nextJ
                          ? 'JUJUY'
                          : nextS
                          ? 'SALTA'
                          : 'GENERAL'
                      setQuickDrawer(d => ({ ...d, branch: nextBranch }))
                    }
                    return (
                      <>
                        <button
                          type="button"
                          className={`quick-seg-btn ${hasJujuy ? 'active' : ''}`}
                          onClick={() => toggleBranch('JUJUY')}
                        >
                          {hasJujuy ? '✓ Jujuy' : 'Jujuy'}
                        </button>
                        <button
                          type="button"
                          className={`quick-seg-btn ${hasSalta ? 'active' : ''}`}
                          onClick={() => toggleBranch('SALTA')}
                        >
                          {hasSalta ? '✓ Salta' : 'Salta'}
                        </button>
                      </>
                    )
                  })()}
                </div>
              </div>

              {currentUser === 'RAC' && (
                <div className="quick-field">
                  <span>Responsable</span>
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
                        className={`quick-seg-btn ${quickDrawer.owner === val ? 'active' : ''}`}
                        onClick={() => setQuickDrawer(d => ({ ...d, owner: val }))}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <label className="quick-field">
                <span>Observaciones</span>
                <textarea
                  rows={4}
                  value={quickDrawer.notes}
                  onChange={e => setQuickDrawer(d => ({ ...d, notes: e.target.value }))}
                  placeholder="Notas, temas a tratar, detalles o resultados…"
                />
              </label>

              <label className="quick-done-toggle">
                <input
                  type="checkbox"
                  checked={quickDrawer.completed}
                  onChange={e => setQuickDrawer(d => ({ ...d, completed: e.target.checked }))}
                />
                <span>Marcar como finalizada</span>
              </label>

              <div className="quick-drawer-actions">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setQuickDrawer(d => ({ ...d, open: false }))}
                >
                  Cancelar
                </button>
                <button type="submit" className="btn-agenda-new-compact" style={{ height: 36, padding: '0 18px' }}>
                  <Check size={14} />
                  <span>Guardar</span>
                </button>
              </div>
            </form>
          </aside>
        </div>
      )}

      {/* MODAL DE IMPORTACIÓN MASIVA */}
      {importOpen && (
        <ImportModal
          existingActivities={activities}
          currentUser={currentUser}
          onImport={acts => {
            onImportActivities(acts)
            setImportOpen(false)
          }}
          onClose={() => setImportOpen(false)}
        />
      )}
    </section>
  )
}

/** Fila compacta para resolver acumulaciones de actividades diarias vencidas sin borrar historial. */
function DailyBacklogRow({
  group,
  onResolveAll
}: {
  group: DailyBacklogGroup
  onResolveAll: (status: ExecStatus, reason?: string) => void
}) {
  const [expanded, setExpanded] = useState(false)
  return (
    <div className="daily-backlog-row">
      <div className="daily-backlog-main">
        <div className="daily-backlog-info">
          <b>{group.activityName}</b>
          <span className={`branch-pill branch-${group.branch.toLowerCase()}`}>
            {BRANCH_LABEL[group.branch]}
          </span>
          <span className="backlog-count-badge">
            {group.items.length} días anteriores sin registrar (
            {shortDate(group.items[0].dueDate)} al{' '}
            {shortDate(group.items[group.items.length - 1].dueDate)})
          </span>
        </div>
        <div className="daily-backlog-actions">
          <button
            type="button"
            className="btn-secondary-sm"
            onClick={() => onResolveAll('NO_REALIZADA', 'Cierre de días atrasados')}
            title="Marcar los días anteriores como No realizados conservando el historial"
          >
            <Ban size={12} /> Cerrar atraso como No realizado
          </button>
          <button
            type="button"
            className="btn-success-sm"
            onClick={() => onResolveAll('REALIZADA')}
            title="Marcar todos como realizados"
          >
            <Check size={12} /> Marcar realizados
          </button>
          <button
            type="button"
            className="btn-exec-icon"
            onClick={() => setExpanded(e => !e)}
            title="Ver fechas"
          >
            {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
        </div>
      </div>
      {expanded && (
        <div className="daily-backlog-dates">
          {group.items.map(i => (
            <span key={i.id} className="backlog-date-chip">
              {shortDate(i.dueDate)}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

function getCatalogSecondaryInfo(act: Activity): string {
  const parts: string[] = []

  // Frecuencia
  const freqLabel =
    act.frequency === 'EVENTO'
      ? 'Por evento'
      : act.frequency === 'UNICA'
      ? 'Puntual'
      : FREQ_LABEL[act.frequency] || act.frequency
  parts.push(freqLabel)

  // Regla
  if (act.frequency === 'DIARIA') {
    parts.push(act.businessDaysOnly ? 'Días hábiles' : 'Todos los días')
  } else if (act.frequency === 'SEMANAL') {
    if (isValidISO(act.startDate)) {
      const wName = capitalize(weekdayNameByIndex(weekday(act.startDate)))
      parts.push(act.flexible ? `Flexible (vence ${wName})` : wName)
    }
  } else if (['MENSUAL', 'TRIMESTRAL', 'SEMESTRAL', 'ANUAL'].includes(act.frequency)) {
    if (act.windowStartDay && act.windowEndDay && act.windowEndDay >= act.windowStartDay) {
      parts.push(`Del ${act.windowStartDay} al ${act.windowEndDay}`)
    } else if (isValidISO(act.startDate)) {
      const { d } = parseISO(act.startDate)
      parts.push(d >= 29 ? 'Día 31 (o último)' : `Día ${d}`)
    }
  } else if (act.frequency === 'EVENTO') {
    if (act.eventType && !act.name.toUpperCase().includes(act.eventType.toUpperCase())) {
      parts.push(eventTypeLabel(act.eventType))
    }
  } else if (act.frequency === 'UNICA') {
    if (isValidISO(act.startDate)) {
      parts.push(shortDate(act.startDate))
    }
  }

  // Sucursal
  const branchText =
    act.branch === 'AMBAS'
      ? 'Jujuy y Salta'
      : act.branch === 'JUJUY'
      ? 'Jujuy'
      : act.branch === 'SALTA'
      ? 'Salta'
      : 'General'
  parts.push(branchText)

  return parts.filter(Boolean).join(' · ')
}

const FREQUENCY_ORDER: { freq: Frequency; label: string }[] = [
  { freq: 'DIARIA', label: 'Diarias' },
  { freq: 'SEMANAL', label: 'Semanales' },
  { freq: 'MENSUAL', label: 'Mensuales' },
  { freq: 'TRIMESTRAL', label: 'Trimestrales' },
  { freq: 'SEMESTRAL', label: 'Semestrales' },
  { freq: 'ANUAL', label: 'Anuales' },
  { freq: 'EVENTO', label: 'Por evento' },
  { freq: 'UNICA', label: 'Puntuales' }
]

function CatalogView({
  activities,
  onOpenNewActivity,
  onEditActivity,
  onDuplicateActivity,
  onTogglePauseActivity,
  onDeleteActivity,
  onRestoreActivity,
  onQuickChangeOwner,
  onQuickCreateTemplate,
  onOpenImport,
  onClose
}: {
  activities: Activity[]
  onOpenNewActivity: (prefill?: Partial<Activity>) => void
  onEditActivity: (act: Activity) => void
  onDuplicateActivity: (act: Activity) => void
  onTogglePauseActivity: (act: Activity) => void
  onDeleteActivity: (act: Activity) => void
  onRestoreActivity?: (act: Activity) => void
  onQuickChangeOwner?: (act: Activity, target: 'RAC' | 'ANALISTA' | 'AMBOS') => void
  onQuickCreateTemplate: (tpl: ActivityTemplate) => void
  onOpenImport: () => void
  onClose: () => void
}) {
  const [searchQuery, setSearchQuery] = useState('')
  const [filterTab, setFilterTab] = useState<'ACTIVAS' | 'PAUSADAS' | 'TODAS' | 'ELIMINADAS'>('ACTIVAS')
  const [openGroup, setOpenGroup] = useState<string | null>(null)
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null)
  const [menuOpensUp, setMenuOpensUp] = useState(false)

  // Conteos reales sobre actividades maestras
  const masterActivities = useMemo(
    () => activities.filter(a => a.state !== 'INACTIVA'),
    [activities]
  )
  const totalMaster = masterActivities.length
  const activeMaster = useMemo(
    () => masterActivities.filter(a => a.state === 'ACTIVA').length,
    [masterActivities]
  )
  const pausedMaster = useMemo(
    () => masterActivities.filter(a => a.state === 'PAUSADA').length,
    [masterActivities]
  )
  const deletedMaster = useMemo(
    () => activities.filter(a => a.state === 'INACTIVA').length,
    [activities]
  )

  // Base filtrada por pestaña
  const baseActivities = useMemo(() => {
    if (filterTab === 'ACTIVAS') return masterActivities.filter(a => a.state === 'ACTIVA')
    if (filterTab === 'PAUSADAS') return masterActivities.filter(a => a.state === 'PAUSADA')
    if (filterTab === 'TODAS') return masterActivities
    return activities.filter(a => a.state === 'INACTIVA')
  }, [filterTab, masterActivities, activities])

  // Filtrado instantáneo por búsqueda
  const normalizedQuery = useMemo(
    () => searchQuery.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''),
    [searchQuery]
  )

  const isSearching = normalizedQuery.length > 0

  const filteredActivities = useMemo(() => {
    if (!isSearching) return baseActivities
    const norm = (s?: string) =>
      (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    return baseActivities.filter(act => {
      const sec = norm(getCatalogSecondaryInfo(act))
      return (
        norm(act.name).includes(normalizedQuery) ||
        norm(act.description).includes(normalizedQuery) ||
        norm(act.category).includes(normalizedQuery) ||
        norm(act.eventType).includes(normalizedQuery) ||
        sec.includes(normalizedQuery)
      )
    })
  }, [baseActivities, isSearching, normalizedQuery])

  // Agrupación dinámica por frecuencia
  const groupedSections = useMemo(() => {
    const map = new Map<string, Activity[]>()
    for (const a of filteredActivities) {
      const f = a.frequency || 'UNICA'
      const list = map.get(f) || []
      list.push(a)
      map.set(f, list)
    }

    const sections: { freq: Frequency; label: string; items: Activity[] }[] = []
    const seen = new Set<string>()

    for (const { freq, label } of FREQUENCY_ORDER) {
      const items = map.get(freq)
      if (items && items.length > 0) {
        sections.push({ freq, label, items })
        seen.add(freq)
      }
    }

    // Cualquier frecuencia adicional no prevista
    for (const [f, items] of map.entries()) {
      if (!seen.has(f) && items.length > 0) {
        sections.push({
          freq: f as Frequency,
          label: capitalize(f.toLowerCase()),
          items
        })
      }
    }

    return sections
  }, [filteredActivities])

  const toggleGroup = (freq: string) => {
    setOpenGroup(curr => (curr === freq ? null : freq))
  }

  return (
    <div className="catalog-container">
      {/* Header */}
      <div className="catalog-header-top">
        <div className="catalog-header-info">
          <h2>Mis actividades</h2>
          <div className="catalog-counts-summary">
            <span>
              {totalMaster} {totalMaster === 1 ? 'actividad' : 'actividades'} · {activeMaster} {activeMaster === 1 ? 'activa' : 'activas'} · {pausedMaster} {pausedMaster === 1 ? 'pausada' : 'pausadas'}
            </span>
          </div>
        </div>

        <div className="catalog-header-actions">
          <button
            type="button"
            className="btn-secondary"
            onClick={onOpenImport}
            title="Importar actividades masivamente desde archivo JSON"
          >
            <Upload size={14} />
            <span>Importar</span>
          </button>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Volver a Agenda
          </button>
          <button
            type="button"
            className="btn-new-note"
            onClick={() => onOpenNewActivity()}
          >
            <Plus size={16} strokeWidth={2.4} />
            <span>+ Nueva actividad</span>
          </button>
        </div>
      </div>

      {/* Barra de herramientas: Buscador y Filtros */}
      <div className="catalog-toolbar">
        <div className="catalog-search-wrap">
          <Search size={15} className="catalog-search-icon" />
          <input
            type="text"
            className="catalog-search-input"
            placeholder="Buscar actividad por nombre, categoría o palabra clave…"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
          />
          {searchQuery && (
            <button
              type="button"
              className="catalog-search-clear"
              onClick={() => setSearchQuery('')}
              title="Limpiar búsqueda"
            >
              <X size={14} />
            </button>
          )}
        </div>

        <div className="catalog-filter-tabs">
          <button
            type="button"
            className={`catalog-filter-tab ${filterTab === 'ACTIVAS' ? 'active' : ''}`}
            onClick={() => setFilterTab('ACTIVAS')}
          >
            Activas ({activeMaster})
          </button>
          <button
            type="button"
            className={`catalog-filter-tab ${filterTab === 'PAUSADAS' ? 'active' : ''}`}
            onClick={() => setFilterTab('PAUSADAS')}
          >
            Pausadas ({pausedMaster})
          </button>
          <button
            type="button"
            className={`catalog-filter-tab ${filterTab === 'TODAS' ? 'active' : ''}`}
            onClick={() => setFilterTab('TODAS')}
          >
            Todas ({totalMaster})
          </button>
          {deletedMaster > 0 && (
            <button
              type="button"
              className={`catalog-filter-tab tab-danger ${filterTab === 'ELIMINADAS' ? 'active' : ''}`}
              onClick={() => setFilterTab('ELIMINADAS')}
            >
              Eliminadas ({deletedMaster})
            </button>
          )}
        </div>
      </div>

      {/* Contenido: Listado agrupado con acordeón */}
      {masterActivities.length === 0 && filterTab !== 'ELIMINADAS' ? (
        <OnboardingEmpty
          onOpenNewActivity={onOpenNewActivity}
          onQuickCreateTemplate={onQuickCreateTemplate}
          onOpenImport={onOpenImport}
        />
      ) : filteredActivities.length === 0 ? (
        <div className="planner-empty-box" style={{ padding: '36px 16px' }}>
          <p>
            {isSearching
              ? `No se encontraron actividades que coincidan con «${searchQuery}».`
              : filterTab === 'ELIMINADAS'
              ? 'No hay actividades eliminadas en la papelera.'
              : filterTab === 'PAUSADAS'
              ? 'No hay actividades pausadas actualmente.'
              : 'No hay actividades en esta vista.'}
          </p>
          {isSearching && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setSearchQuery('')}
            >
              Limpiar búsqueda
            </button>
          )}
        </div>
      ) : (
        <div className="catalog-groups">
          {groupedSections.map(sec => {
            const isOpen = isSearching || openGroup === sec.freq
            return (
              <div
                key={sec.freq}
                className={`catalog-group-section ${isOpen ? 'is-open' : ''} ${sec.items.some(act => act.id === activeMenuId) ? 'has-open-menu' : ''}`}
              >
                <button
                  type="button"
                  className="catalog-group-header"
                  onClick={() => toggleGroup(sec.freq)}
                  aria-expanded={isOpen}
                >
                  <div className="catalog-group-title-wrap">
                    <ChevronRight
                      size={16}
                      className={`catalog-group-chevron ${isOpen ? 'is-open' : ''}`}
                    />
                    <span>{sec.label}</span>
                    <span className="catalog-group-count">({sec.items.length})</span>
                  </div>
                </button>

                {isOpen && (
                  <div className="catalog-group-items">
                    {sec.items.map(act => (
                      <div
                        key={act.id}
                        className={`catalog-compact-row ${act.state === 'PAUSADA' ? 'is-paused' : ''} ${act.state === 'INACTIVA' ? 'is-inactive' : ''}`}
                      >
                        <div className="catalog-compact-main">
                          <div className="catalog-compact-title">
                            <span>{act.name}</span>
                            {act.state === 'PAUSADA' && (
                              <span className="catalog-pill-paused">Pausada</span>
                            )}
                            {act.state === 'INACTIVA' && (
                              <span className="catalog-pill-deleted">Eliminada</span>
                            )}
                          </div>
                          <div className="catalog-compact-sub">
                            {getCatalogSecondaryInfo(act)}
                          </div>
                        </div>

                        <div className="catalog-compact-actions">
                          {act.state === 'INACTIVA' ? (
                            <button
                              type="button"
                              className="btn-catalog-restore"
                              onClick={() => onRestoreActivity?.(act)}
                              title="Restaurar actividad a la agenda"
                            >
                              <RotateCcw size={13} />
                              <span>Restaurar</span>
                            </button>
                          ) : (
                            <>
                              {onQuickChangeOwner && (
                                <div className="catalog-owner-switch" role="group" aria-label="Responsable">
                                  {(
                                    [
                                      ['ANALISTA', 'Analista'],
                                      ['RAC', 'RAC'],
                                      ['AMBOS', 'Ambos']
                                    ] as const
                                  ).map(([val, lbl]) => {
                                    const cur: 'RAC' | 'ANALISTA' | 'AMBOS' =
                                      act.completionMode === 'CONJUNTA' ||
                                      act.completionMode === 'AMBOS_INDIVIDUAL'
                                        ? 'AMBOS'
                                        : act.responsible === 'RAC'
                                        ? 'RAC'
                                        : 'ANALISTA'
                                    return (
                                      <button
                                        key={val}
                                        type="button"
                                        className={`catalog-owner-btn owner-${val.toLowerCase()} ${
                                          cur === val ? 'is-active' : ''
                                        }`}
                                        onClick={() => onQuickChangeOwner(act, val)}
                                      >
                                        {lbl}
                                      </button>
                                    )
                                  })}
                                </div>
                              )}
                              <div className="catalog-menu-container">
                              <button
                                type="button"
                                className="btn-catalog-more"
                                onClick={e => {
                                  if (activeMenuId === act.id) {
                                    setActiveMenuId(null)
                                    return
                                  }
                                  const rect = e.currentTarget.getBoundingClientRect()
                                  setMenuOpensUp(window.innerHeight - rect.bottom < 190 && rect.top > 190)
                                  setActiveMenuId(act.id)
                                }}
                                title="Opciones"
                                aria-label="Opciones de actividad"
                                aria-expanded={activeMenuId === act.id}
                              >
                                <MoreVertical size={16} />
                              </button>

                              {activeMenuId === act.id && (
                                <>
                                  <div
                                    className="catalog-menu-backdrop"
                                    onClick={() => setActiveMenuId(null)}
                                  />
                                  <div className={`catalog-dropdown-menu ${menuOpensUp ? 'opens-up' : ''}`}>
                                    <button
                                      type="button"
                                      className="catalog-dropdown-item"
                                      onClick={() => {
                                        setActiveMenuId(null)
                                        onEditActivity(act)
                                      }}
                                    >
                                      <Edit3 size={13} />
                                      <span>Editar</span>
                                    </button>
                                    <button
                                      type="button"
                                      className="catalog-dropdown-item"
                                      onClick={() => {
                                        setActiveMenuId(null)
                                        onDuplicateActivity(act)
                                      }}
                                    >
                                      <Copy size={13} />
                                      <span>Duplicar</span>
                                    </button>
                                    <button
                                      type="button"
                                      className="catalog-dropdown-item"
                                      onClick={() => {
                                        setActiveMenuId(null)
                                        onTogglePauseActivity(act)
                                      }}
                                    >
                                      {act.state === 'PAUSADA' ? (
                                        <>
                                          <PlayCircle size={13} />
                                          <span>Reactivar</span>
                                        </>
                                      ) : (
                                        <>
                                          <PauseCircle size={13} />
                                          <span>Pausar</span>
                                        </>
                                      )}
                                    </button>
                                    <div className="catalog-dropdown-divider" />
                                    <button
                                      type="button"
                                      className="catalog-dropdown-item item-danger"
                                      onClick={() => {
                                        setActiveMenuId(null)
                                        if (
                                          window.confirm(
                                            '¿Eliminar esta actividad? Dejará de aparecer en la agenda. Su historial se conservará.'
                                          )
                                        ) {
                                          onDeleteActivity(act)
                                        }
                                      }}
                                    >
                                      <Trash2 size={13} />
                                      <span>Eliminar</span>
                                    </button>
                                  </div>
                                </>
                              )}
                            </div>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function OnboardingEmpty({
  onOpenNewActivity,
  onQuickCreateTemplate,
  onOpenImport
}: {
  onOpenNewActivity: (prefill?: Partial<Activity>) => void
  onQuickCreateTemplate: (tpl: ActivityTemplate) => void
  onOpenImport: () => void
}) {
  return (
    <div className="planner-onboarding">
      <div className="onboarding-head">
        <h2>Tu Agenda de Calidad está lista</h2>
        <p>
          Agregá tus actividades habituales con <b>+ Nueva actividad</b> o cargá tu catálogo completo:
        </p>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 4 }}>
          <button
            type="button"
            className="btn-new-note"
            onClick={() => onOpenNewActivity()}
          >
            <Plus size={16} strokeWidth={2.4} />
            <span>+ Nueva actividad</span>
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={onOpenImport}
            title="Importar catálogo desde archivo JSON"
          >
            <Upload size={14} />
            <span>Importar actividades</span>
          </button>
        </div>
      </div>

      <div className="onboarding-templates">
        <div className="onboarding-templates-title">
          <Sparkles size={15} />
          <span>Ejemplos rápidos de Calidad (clic para agregar)</span>
        </div>
        <div className="onboarding-grid">
          {SUGGESTED_TEMPLATES.slice(0, 8).map(t => (
            <div className="onboarding-card" key={t.name}>
              <div className="onboarding-card-info">
                <b>{t.name}</b>
                <small>
                  {FREQ_LABEL[t.frequency]} · {BRANCH_LABEL[t.branch]} · {ROLE_LABEL[t.responsible]}
                </small>
              </div>
              <button
                type="button"
                className="btn-add-suggested"
                onClick={() => onQuickCreateTemplate(t)}
              >
                + Agregar
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

