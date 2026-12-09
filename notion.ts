import { fetch } from "scripting"

export const TOKEN_KEY = "notion.todos.write-token.v1"
const FALLBACK_TOKEN_KEYS = [
  "notion.habit-dashboard.write-token.v1",
  "notion.gym-tracker.token.v1",
]

export const DB_CONFIG_KEY = "notion.todos.db-config.v1"
export const SNAPSHOT_KEY = "notion.todos.snapshot.v1"
export const UI_STATE_KEY = "notion.todos.ui-state.v1"
export const LAST_ERROR_KEY = "notion.todos.last-error.v1"
export const OPTIMISTIC_TS_KEY = "notion.todos.optimistic-ts.v1"
export const OP_SEQ_KEY = "notion.todos.op-seq.v1"
export const CONFIRMED_WRITES_KEY = "notion.todos.confirmed-writes.v1"
export const PENDING_OPS_KEY = "notion.todos.pending-ops.v1"

interface ConfirmedWriteEntry {
  done?: boolean
  completedAtIso?: string | null
  pinnedToday?: boolean
  ts: number
}

export interface PendingTodoOp {
  opId: number
  todoId: string
  done?: boolean
  completedAtIso?: string | null
  pinnedToday?: boolean
  queuedAt: number
  sendingAt?: number
}

const CONFIRMED_WRITE_TTL_MS = 30000
const SENDING_CLAIM_TTL_MS = 12000
let inMemoryFlushChain: Promise<void> = Promise.resolve()

export const ZONE = "Europe/Berlin"
const DAY_MS = 86400000
export const WEEKDAYS_SHORT = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"] as const

export type TodoPriority = "Hoch" | "Mittel" | "Niedrig" | ""
export type TodoTab = "today" | "week" | "open" | "done"

export interface TodoDbConfig {
  dataSourceId: string
  databaseId?: string
}

export interface TodoItem {
  id: string
  title: string
  done: boolean
  deadlineIso: string | null
  pinnedToday: boolean
  priority: TodoPriority
  category: string
  completedAtIso: string | null
  createdAtIso: string
}

export interface CachedTodoSnapshot {
  todayUtc: number
  items: TodoItem[]
  updatedAt: number
}

export interface TodoWidgetUIState {
  activeTab: TodoTab
  pageByTab: Record<TodoTab, number>
  showCompletedInline: boolean
  lastCompletedId: string | null
}

export type DeadlineBadgeKind = "overdue" | "today" | "tomorrow" | "upcoming" | "pinned" | "none"

export interface EnrichedTodoItem extends TodoItem {
  dayDiff: number | null
  badgeText: string
  badgeKind: DeadlineBadgeKind
  completedToday: boolean
}

export const fullDateFmt = new Intl.DateTimeFormat("de-DE", {
  timeZone: ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
})

export const shortDateFmt = new Intl.DateTimeFormat("de-DE", {
  timeZone: ZONE,
  day: "2-digit",
  month: "2-digit",
})

export const clockFmt = new Intl.DateTimeFormat("de-DE", {
  timeZone: ZONE,
  hour: "2-digit",
  minute: "2-digit",
})

const isoDateFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
})

export function berlinIsoDate(date: Date): string {
  return isoDateFmt.format(date)
}

export function berlinDateUtc(date: Date): number {
  const parts = Object.fromEntries(fullDateFmt.formatToParts(date).map((x) => [x.type, x.value]))
  return Date.UTC(+parts.year, +parts.month - 1, +parts.day)
}

export function parseIsoToBerlinUtc(iso: string | null): number | null {
  if (!iso) return null
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!m) return null
  return Date.UTC(+m[1], +m[2] - 1, +m[3])
}

export function weekdayShortFromUtc(utcMs: number): string {
  const jsDay = new Date(utcMs).getUTCDay()
  return WEEKDAYS_SHORT[(jsDay + 6) % 7]
}

export function addDaysIso(base: Date, days: number): string {
  const utc = berlinDateUtc(base) + days * DAY_MS
  const d = new Date(utc)
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, "0")
  const day = String(d.getUTCDate()).padStart(2, "0")
  return `${y}-${m}-${day}`
}

export function getSavedToken(): string | null {
  const own = Keychain.get(TOKEN_KEY)
  if (own) return own
  for (const k of FALLBACK_TOKEN_KEYS) {
    const shared = Keychain.get(k)
    if (shared) return shared
  }
  return null
}

export function saveToken(token: string): boolean {
  return Keychain.set(TOKEN_KEY, token)
}

export function getDbConfig(): TodoDbConfig | null {
  return Storage.get<TodoDbConfig>(DB_CONFIG_KEY) || null
}

export function saveDbConfig(cfg: TodoDbConfig): void {
  Storage.set(DB_CONFIG_KEY, cfg)
}

export function getUIState(): TodoWidgetUIState {
  const raw = Storage.get<TodoWidgetUIState>(UI_STATE_KEY)
  return {
    activeTab: raw?.activeTab || "today",
    pageByTab: {
      today: raw?.pageByTab?.today ?? 0,
      week: raw?.pageByTab?.week ?? 0,
      open: raw?.pageByTab?.open ?? 0,
      done: raw?.pageByTab?.done ?? 0,
    },
    showCompletedInline: raw?.showCompletedInline !== false,
    lastCompletedId: raw?.lastCompletedId || null,
  }
}

export function saveUIState(state: TodoWidgetUIState): void {
  Storage.set(UI_STATE_KEY, state)
}

export function getLastActionError(): string | null {
  return Storage.get<string>(LAST_ERROR_KEY) || null
}

export function setLastActionError(msg: string | null): void {
  if (msg) {
    Storage.set(LAST_ERROR_KEY, msg)
  } else {
    Storage.remove(LAST_ERROR_KEY)
  }
}

export function markOptimisticRender(): void {
  Storage.set(OPTIMISTIC_TS_KEY, Date.now())
}

export function clearOptimisticRender(): void {
  Storage.remove(OPTIMISTIC_TS_KEY)
}

export function isOptimisticWindowActive(): boolean {
  const ts = Storage.get<number>(OPTIMISTIC_TS_KEY)
  return typeof ts === "number" && Date.now() - ts < 15000
}

export function nextOpSeq(): number {
  const next = (Storage.get<number>(OP_SEQ_KEY) ?? 0) + 1
  Storage.set(OP_SEQ_KEY, next)
  return next
}

export function currentOpSeq(): number {
  return Storage.get<number>(OP_SEQ_KEY) ?? 0
}

export function getCachedSnapshot(now: Date): CachedTodoSnapshot | null {
  const snap = Storage.get<CachedTodoSnapshot>(SNAPSHOT_KEY)
  if (!snap || snap.todayUtc !== berlinDateUtc(now) || !Array.isArray(snap.items)) {
    return null
  }
  return snap
}

/**
 * Returns the latest cached snapshot even across a midnight boundary (updating todayUtc),
 * so the very first tap in the morning still knows each item's current done/pinned state.
 */
export function getLatestSnapshotForMutation(now: Date): CachedTodoSnapshot | null {
  const snap = Storage.get<CachedTodoSnapshot>(SNAPSHOT_KEY)
  if (!snap || !Array.isArray(snap.items)) {
    return null
  }
  return {
    ...snap,
    todayUtc: berlinDateUtc(now),
  }
}

function recordConfirmedWrite(id: string, patch: Omit<ConfirmedWriteEntry, "ts">): void {
  const nowTs = Date.now()
  const raw = Storage.get<Record<string, ConfirmedWriteEntry>>(CONFIRMED_WRITES_KEY) || {}
  const cleaned: Record<string, ConfirmedWriteEntry> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (v && nowTs - v.ts < CONFIRMED_WRITE_TTL_MS) {
      cleaned[k] = v
    }
  }
  cleaned[id] = { ...cleaned[id], ...patch, ts: nowTs }
  Storage.set(CONFIRMED_WRITES_KEY, cleaned)
}

function getActiveConfirmedWrites(): Record<string, ConfirmedWriteEntry> {
  const nowTs = Date.now()
  const raw = Storage.get<Record<string, ConfirmedWriteEntry>>(CONFIRMED_WRITES_KEY) || {}
  const active: Record<string, ConfirmedWriteEntry> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (v && nowTs - v.ts < CONFIRMED_WRITE_TTL_MS) {
      active[k] = v
    }
  }
  return active
}

export function saveSnapshot(snap: CachedTodoSnapshot): void {
  Storage.set(SNAPSHOT_KEY, snap)
}

export function getPendingTodoOps(): PendingTodoOp[] {
  const list = Storage.get<PendingTodoOp[]>(PENDING_OPS_KEY)
  return Array.isArray(list) ? list : []
}

function savePendingTodoOps(ops: PendingTodoOp[]): void {
  if (ops.length === 0) {
    Storage.remove(PENDING_OPS_KEY)
  } else {
    Storage.set(PENDING_OPS_KEY, ops)
  }
}

export function enqueuePendingTodoOp(
  todoId: string,
  patch: { done?: boolean; completedAtIso?: string | null; pinnedToday?: boolean }
): void {
  const nowTs = Date.now()
  const ops = getPendingTodoOps()
  // Coalesce into existing unclaimed op for the same todoId so rapid double-taps merge cleanly
  for (let i = ops.length - 1; i >= 0; i--) {
    const existing = ops[i]
    const isClaimed = Boolean(existing.sendingAt && nowTs - existing.sendingAt < SENDING_CLAIM_TTL_MS)
    if (existing.todoId === todoId && !isClaimed) {
      ops[i] = {
        ...existing,
        ...patch,
        queuedAt: nowTs,
      }
      savePendingTodoOps(ops)
      return
    }
  }
  ops.push({
    opId: nextOpSeq(),
    todoId,
    ...patch,
    queuedAt: nowTs,
  })
  savePendingTodoOps(ops)
}

export function areSnapshotsEqual(a: CachedTodoSnapshot | null, b: CachedTodoSnapshot | null): boolean {
  if (!a || !b || a.items.length !== b.items.length) return false
  const mapA = new Map(a.items.map((i) => [i.id, i]))
  for (const itemB of b.items) {
    const itemA = mapA.get(itemB.id)
    if (!itemA) return false
    if (
      itemA.done !== itemB.done ||
      itemA.pinnedToday !== itemB.pinnedToday ||
      itemA.title !== itemB.title ||
      itemA.deadlineIso !== itemB.deadlineIso ||
      itemA.priority !== itemB.priority
    ) {
      return false
    }
  }
  return true
}

export function extractNotionId(raw: string): string | null {
  const clean = raw.trim()
  const dashed = clean.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i)
  if (dashed) return dashed[1].toLowerCase()
  const hex32 = clean.match(/([0-9a-f]{32})/i)
  if (hex32) {
    const h = hex32[1].toLowerCase()
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
  }
  return null
}

async function notionReq(token: string, path: string, method = "GET", body?: unknown): Promise<any> {
  const res = await fetch(`https://api.notion.com/v1${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Notion-Version": "2025-09-03",
      "Content-Type": "application/json",
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })

  if (!res.ok) {
    let detail = ""
    try {
      const errJson = await res.json()
      detail = errJson?.message || ""
    } catch {
      // ignore parse error
    }
    if (res.status === 401) throw new Error("Notion-Token ungültig (401).")
    if (res.status === 403) {
      throw new Error("Notion 403: Bitte in Notion-Integration „Inhalte aktualisieren“ aktivieren.")
    }
    if (res.status === 404) {
      throw new Error("Aufgabe/DB in Notion nicht gefunden oder nicht geteilt (404).")
    }
    throw new Error(`Notion API ${res.status}${detail ? `: ${detail}` : ""}`)
  }
  return await res.json()
}

function readText(prop: any): string {
  const arr = prop?.title || prop?.rich_text || []
  return arr.map((x: any) => x.plain_text || "").join("").trim()
}

/**
 * Checks via Notion Search whether an "Aufgaben" / "To-Dos" data source already exists
 * so re-importing from GitHub NEVER creates duplicate Notion tables.
 */
export async function findExistingTodoDatabase(token: string): Promise<TodoDbConfig | null> {
  try {
    const res = await notionReq(token, "/search", "POST", {
      filter: { property: "object", value: "data_source" },
      page_size: 100,
    })
    const results: any[] = Array.isArray(res?.results) ? res.results : []

    for (const ds of results) {
      if (ds.archived || ds.in_trash) continue
      const titlePlain = (ds.title || [])
        .map((t: any) => t.plain_text || "")
        .join("")
        .trim()
        .toLowerCase()
      const props = ds.properties || {}
      const hasTodoProps = Boolean(props.Aufgabe && props.Erledigt && (props.Deadline || props.Heute))
      const matchesTitle =
        titlePlain === "aufgaben" ||
        titlePlain === "to-dos" ||
        titlePlain === "todos" ||
        (titlePlain.includes("aufgaben") && hasTodoProps)

      if (hasTodoProps || matchesTitle) {
        return {
          dataSourceId: ds.id,
          databaseId: ds.parent?.database_id,
        }
      }
    }
  } catch {
    // Non-fatal fallback
  }
  return null
}

export async function discoverParentPageId(token: string): Promise<string | null> {
  try {
    // Place "Aufgaben" on the exact same parent page as existing "Gewohnheiten" or "Trainingsplan" DBs
    const dsSearch = await notionReq(token, "/search", "POST", {
      filter: { property: "object", value: "data_source" },
      page_size: 50,
    })
    const sibling = (dsSearch?.results || []).find((ds: any) => {
      if (ds.archived || ds.in_trash) return false
      const t = (ds.title || []).map((x: any) => x.plain_text || "").join("").trim().toLowerCase()
      return t === "gewohnheiten" || t === "habits" || t === "trainingsplan"
    })
    if (sibling?.database_parent?.type === "page_id" && sibling.database_parent.page_id) {
      return sibling.database_parent.page_id
    }
    const dbId = sibling?.parent?.database_id || sibling?.database_parent?.database_id
    if (dbId) {
      const db = await notionReq(token, `/databases/${dbId}`, "GET")
      if (db?.parent?.type === "page_id" && db?.parent?.page_id) {
        return db.parent.page_id
      }
    }
  } catch {
    // fallback to page search
  }

  try {
    const search = await notionReq(token, "/search", "POST", {
      filter: { property: "object", value: "page" },
      page_size: 20,
    })
    const topPage = (search?.results || []).find(
      (p: any) =>
        !p.archived &&
        !p.in_trash &&
        (p.parent?.type === "workspace" || p.parent?.type === "page_id")
    )
    if (topPage?.id) return topPage.id
  } catch {
    // ignore
  }
  return null
}

export async function autoCreateAndSeedTodoDatabase(
  token: string,
  parentPageId: string
): Promise<TodoDbConfig> {
  const db = await notionReq(token, "/databases", "POST", {
    parent: { type: "page_id", page_id: parentPageId },
    icon: { type: "emoji", emoji: "✅" },
    title: [{ type: "text", text: { content: "Aufgaben" } }],
    initial_data_source: {
      properties: {
        Aufgabe: { title: {} },
        Erledigt: { checkbox: {} },
        Deadline: { date: {} },
        Heute: { checkbox: {} },
        Priorität: {
          select: {
            options: [
              { name: "Hoch", color: "red" },
              { name: "Mittel", color: "yellow" },
              { name: "Niedrig", color: "blue" },
            ],
          },
        },
        Kategorie: {
          select: {
            options: [
              { name: "Alltag", color: "blue" },
              { name: "Arbeit", color: "purple" },
              { name: "Besorgung", color: "green" },
              { name: "Projekt", color: "orange" },
            ],
          },
        },
        Erledigt_Am: { date: {} },
      },
    },
  })

  const dataSourceId: string | undefined = db?.data_sources?.[0]?.id
  if (!dataSourceId) {
    throw new Error("Aufgaben-Datenbank wurde erstellt, aber data_source_id fehlt.")
  }

  // Seed 2 starter examples so the widget immediately shows how deadlines & backlog look
  const now = new Date()
  const starterRows = [
    {
      title: "Notion-Todos Widget auf den Homescreen legen",
      deadline: berlinIsoDate(now),
      pinnedToday: true,
      priority: "Hoch",
      category: "Alltag",
    },
    {
      title: "KI-Agent Zugriff auf „Aufgaben“-Tabelle geben",
      deadline: addDaysIso(now, 2),
      pinnedToday: false,
      priority: "Mittel",
      category: "Projekt",
    },
  ]

  await Promise.all(
    starterRows.map((r) =>
      notionReq(token, "/pages", "POST", {
        parent: { type: "data_source_id", data_source_id: dataSourceId },
        properties: {
          Aufgabe: { title: [{ text: { content: r.title } }] },
          Erledigt: { checkbox: false },
          Deadline: { date: { start: r.deadline } },
          Heute: { checkbox: r.pinnedToday },
          Priorität: { select: { name: r.priority } },
          Kategorie: { select: { name: r.category } },
        },
      })
    )
  )

  const cfg: TodoDbConfig = { dataSourceId, databaseId: db?.id }
  saveDbConfig(cfg)
  return cfg
}

export async function ensureTodoDbConfig(token: string): Promise<TodoDbConfig | null> {
  const existingLocal = getDbConfig()
  if (existingLocal?.dataSourceId) return existingLocal
  const discovered = await findExistingTodoDatabase(token)
  if (discovered) {
    saveDbConfig(discovered)
    return discovered
  }
  return null
}

function parseTodoRow(row: any): TodoItem | null {
  if (row.archived || row.in_trash) return null
  const p = row.properties || {}
  // Support "Aufgabe" or fallback "Name" if user renamed title column
  const titleProp = p.Aufgabe || p.Name || Object.values(p).find((v: any) => v?.type === "title")
  const title = readText(titleProp)
  if (!title) return null

  const done = Boolean(p.Erledigt?.checkbox)
  const deadlineIso: string | null = p.Deadline?.date?.start || null
  const pinnedToday = Boolean(p.Heute?.checkbox)
  const rawPrio = p["Priorität"]?.select?.name || p.Prioritaet?.select?.name || ""
  const priority: TodoPriority =
    rawPrio === "Hoch" || rawPrio === "Mittel" || rawPrio === "Niedrig" ? rawPrio : ""
  const category: string = p.Kategorie?.select?.name || ""
  const completedAtIso: string | null =
    p.Erledigt_Am?.date?.start || (done ? row.last_edited_time || null : null)

  return {
    id: row.id,
    title,
    done,
    deadlineIso,
    pinnedToday,
    priority,
    category,
    completedAtIso,
    createdAtIso: row.created_time || new Date().toISOString(),
  }
}

export async function fetchFreshTodoSnapshot(
  token: string,
  cfg: TodoDbConfig,
  now: Date
): Promise<CachedTodoSnapshot> {
  const sevenDaysAgoIso = new Date(Date.now() - 7 * DAY_MS).toISOString()
  const rows: any[] = []
  let cursor: string | undefined

  for (let page = 0; page < 4; page++) {
    const data = await notionReq(token, `/data_sources/${cfg.dataSourceId}/query`, "POST", {
      page_size: 100,
      filter: {
        or: [
          { property: "Erledigt", checkbox: { equals: false } },
          {
            timestamp: "last_edited_time",
            last_edited_time: { on_or_after: sevenDaysAgoIso },
          },
        ],
      },
      ...(cursor ? { start_cursor: cursor } : {}),
    })
    if (Array.isArray(data?.results)) rows.push(...data.results)
    if (!data?.has_more || !data?.next_cursor) break
    cursor = data.next_cursor
  }

  const confirmed = getActiveConfirmedWrites()
  const pendingByTodo = new Map<string, PendingTodoOp>()
  for (const op of getPendingTodoOps()) {
    const prev = pendingByTodo.get(op.todoId)
    pendingByTodo.set(op.todoId, { ...prev, ...op })
  }

  const items: TodoItem[] = []
  for (const r of rows) {
    const parsed = parseTodoRow(r)
    if (parsed) {
      // 1. Protect confirmed PATCH 200 OK writes against Notion's 0.5-3s /query search-index lag
      const cw = confirmed[parsed.id]
      if (cw) {
        if (typeof cw.done === "boolean") {
          parsed.done = cw.done
          parsed.completedAtIso = cw.completedAtIso ?? parsed.completedAtIso
        }
        if (typeof cw.pinnedToday === "boolean") {
          parsed.pinnedToday = cw.pinnedToday
        }
      }
      // 2. Overlay any not-yet-flushed background queue ops so optimistic taps never revert
      const pend = pendingByTodo.get(parsed.id)
      if (pend) {
        if (typeof pend.done === "boolean") {
          parsed.done = pend.done
          parsed.completedAtIso = pend.completedAtIso ?? null
        }
        if (typeof pend.pinnedToday === "boolean") {
          parsed.pinnedToday = pend.pinnedToday
        }
      }
      items.push(parsed)
    }
  }

  return {
    todayUtc: berlinDateUtc(now),
    items,
    updatedAt: Date.now(),
  }
}

export async function flushPendingTodoOps(
  token: string,
  onFatalErrorReload?: () => void
): Promise<void> {
  const run = inMemoryFlushChain.then(async () => {
    for (let guard = 0; guard < 25; guard++) {
      const nowTs = Date.now()
      const ops = getPendingTodoOps()
      const nextIdx = ops.findIndex(
        (o) => !o.sendingAt || nowTs - o.sendingAt >= SENDING_CLAIM_TTL_MS
      )
      if (nextIdx === -1) break

      const target = { ...ops[nextIdx], sendingAt: nowTs }
      ops[nextIdx] = target
      savePendingTodoOps(ops)

      try {
        if (typeof target.done === "boolean") {
          await patchTodoCompletion(token, target.todoId, target.done)
        }
        if (typeof target.pinnedToday === "boolean") {
          await patchTodoPinnedToday(token, target.todoId, target.pinnedToday)
        }
        const remaining = getPendingTodoOps().filter((o) => o.opId !== target.opId)
        savePendingTodoOps(remaining)
        setLastActionError(null)
      } catch (e: any) {
        const msg = String(e?.message || "Fehler beim Speichern in Notion.")
        const isAuthOrPermError =
          msg.includes("401") || msg.includes("403") || msg.includes("404") || msg.includes("400")

        if (isAuthOrPermError) {
          // Drop permanent error op, surface clear error banner, and rollback snapshot
          const remaining = getPendingTodoOps().filter((o) => o.opId !== target.opId)
          savePendingTodoOps(remaining)
          setLastActionError(msg)
          const cfg = getDbConfig()
          if (cfg) {
            try {
              clearOptimisticRender()
              const rollback = await fetchFreshTodoSnapshot(token, cfg, new Date())
              saveSnapshot(rollback)
              markOptimisticRender()
            } catch {
              // ignore offline
            }
          }
          onFatalErrorReload?.()
        } else {
          // Transient network glitch: unclaim so the next refresh retries automatically without losing the tap!
          const updated = getPendingTodoOps().map((o) =>
            o.opId === target.opId ? { ...o, sendingAt: undefined } : o
          )
          savePendingTodoOps(updated)
          break
        }
      }
    }
  })

  inMemoryFlushChain = run.catch(() => {})
  await run
}

export async function loadTodoSnapshot(
  token: string,
  cfg: TodoDbConfig,
  now: Date,
  allowOptimisticCache: boolean
): Promise<CachedTodoSnapshot> {
  if (allowOptimisticCache && isOptimisticWindowActive()) {
    const cached = getCachedSnapshot(now)
    if (cached) return cached
  }
  await flushPendingTodoOps(token)
  const fresh = await fetchFreshTodoSnapshot(token, cfg, now)
  saveSnapshot(fresh)
  return fresh
}

export async function patchTodoCompletion(
  token: string,
  pageId: string,
  done: boolean
): Promise<TodoItem | null> {
  const completedIso = done ? new Date().toISOString() : null
  let updatedPage: any
  try {
    updatedPage = await notionReq(token, `/pages/${pageId}`, "PATCH", {
      properties: {
        Erledigt: { checkbox: done },
        Erledigt_Am: completedIso ? { date: { start: completedIso } } : { date: null },
      },
    })
  } catch (e: any) {
    // Fallback if user/agent created the DB without an "Erledigt_Am" date column (HTTP 400)
    const msg = String(e?.message || "")
    if (msg.includes("400") && msg.includes("Erledigt_Am")) {
      updatedPage = await notionReq(token, `/pages/${pageId}`, "PATCH", {
        properties: {
          Erledigt: { checkbox: done },
        },
      })
    } else {
      throw e
    }
  }

  recordConfirmedWrite(pageId, { done, completedAtIso: completedIso })
  return parseTodoRow(updatedPage)
}

export async function patchTodoPinnedToday(
  token: string,
  pageId: string,
  pinnedToday: boolean
): Promise<TodoItem | null> {
  const updatedPage = await notionReq(token, `/pages/${pageId}`, "PATCH", {
    properties: {
      Heute: { checkbox: pinnedToday },
    },
  })
  recordConfirmedWrite(pageId, { pinnedToday })
  return parseTodoRow(updatedPage)
}

export async function createTodoInNotion(
  token: string,
  cfg: TodoDbConfig,
  input: {
    title: string
    deadlineIso: string | null
    pinnedToday: boolean
    priority: TodoPriority
    category: string
  }
): Promise<TodoItem | null> {
  const props: Record<string, unknown> = {
    Aufgabe: { title: [{ text: { content: input.title.trim() } }] },
    Erledigt: { checkbox: false },
    Heute: { checkbox: input.pinnedToday },
  }
  if (input.deadlineIso) {
    props.Deadline = { date: { start: input.deadlineIso } }
  }
  if (input.priority) {
    props["Priorität"] = { select: { name: input.priority } }
  }
  if (input.category.trim()) {
    props.Kategorie = { select: { name: input.category.trim() } }
  }

  const created = await notionReq(token, "/pages", "POST", {
    parent: { type: "data_source_id", data_source_id: cfg.dataSourceId },
    properties: props,
  })
  return parseTodoRow(created)
}

export async function updateTodoInNotion(
  token: string,
  pageId: string,
  input: {
    title: string
    done: boolean
    deadlineIso: string | null
    pinnedToday: boolean
    priority: TodoPriority
    category: string
  }
): Promise<TodoItem | null> {
  const completedIso = input.done ? new Date().toISOString() : null
  const props: Record<string, unknown> = {
    Aufgabe: { title: [{ text: { content: input.title.trim() } }] },
    Erledigt: { checkbox: input.done },
    Deadline: input.deadlineIso ? { date: { start: input.deadlineIso } } : { date: null },
    Heute: { checkbox: input.pinnedToday },
    "Priorität": input.priority ? { select: { name: input.priority } } : { select: null },
    Kategorie: input.category.trim()
      ? { select: { name: input.category.trim() } }
      : { select: null },
    Erledigt_Am: completedIso ? { date: { start: completedIso } } : { date: null },
  }

  let updated: any
  try {
    updated = await notionReq(token, `/pages/${pageId}`, "PATCH", { properties: props })
  } catch (e: any) {
    const msg = String(e?.message || "")
    if (msg.includes("400") && msg.includes("Erledigt_Am")) {
      const { Erledigt_Am: _omit, ...fallbackProps } = props
      updated = await notionReq(token, `/pages/${pageId}`, "PATCH", { properties: fallbackProps })
    } else {
      throw e
    }
  }

  recordConfirmedWrite(pageId, {
    done: input.done,
    completedAtIso: completedIso,
    pinnedToday: input.pinnedToday,
  })
  return parseTodoRow(updated)
}

export async function archiveTodoInNotion(token: string, pageId: string): Promise<void> {
  await notionReq(token, `/pages/${pageId}`, "PATCH", { archived: true })
}

function priorityRank(p: TodoPriority): number {
  if (p === "Hoch") return 0
  if (p === "Mittel") return 1
  if (p === "") return 2
  return 3
}

export function enrichTodoItem(item: TodoItem, todayUtc: number): EnrichedTodoItem {
  const dueUtc = parseIsoToBerlinUtc(item.deadlineIso)
  const dayDiff = dueUtc !== null ? Math.round((dueUtc - todayUtc) / DAY_MS) : null

  let completedToday = false
  if (item.done && item.completedAtIso) {
    const compUtc = berlinDateUtc(new Date(item.completedAtIso))
    completedToday = compUtc === todayUtc
  }

  let badgeText = ""
  let badgeKind: DeadlineBadgeKind = "none"

  if (dayDiff !== null) {
    if (dayDiff < -1) {
      badgeText = `${Math.abs(dayDiff)}T überf.`
      badgeKind = "overdue"
    } else if (dayDiff === -1) {
      badgeText = "Gestern"
      badgeKind = "overdue"
    } else if (dayDiff === 0) {
      badgeText = "Heute"
      badgeKind = "today"
    } else if (dayDiff === 1) {
      badgeText = "Morgen"
      badgeKind = "tomorrow"
    } else if (dayDiff <= 7 && dueUtc !== null) {
      badgeText = weekdayShortFromUtc(dueUtc)
      badgeKind = "upcoming"
    } else if (dueUtc !== null) {
      badgeText = shortDateFmt.format(new Date(dueUtc))
      badgeKind = "upcoming"
    }
  } else if (item.pinnedToday) {
    badgeText = "Heute"
    badgeKind = "pinned"
  }

  return {
    ...item,
    dayDiff,
    badgeText,
    badgeKind,
    completedToday,
  }
}

export interface ComputedTodoViews {
  todayOpen: EnrichedTodoItem[]
  todayCompleted: EnrichedTodoItem[]
  todayTotalCount: number
  todayDoneCount: number
  weekList: EnrichedTodoItem[]
  openBacklogList: EnrichedTodoItem[]
  doneRecentList: EnrichedTodoItem[]
  countsByTab: Record<TodoTab, number>
}

export function computeTodoViews(
  snap: CachedTodoSnapshot,
  showCompletedInline: boolean
): ComputedTodoViews {
  const enriched = snap.items.map((i) => enrichTodoItem(i, snap.todayUtc))

  const isTodayRelevantOpen = (i: EnrichedTodoItem) =>
    !i.done && ((i.dayDiff !== null && i.dayDiff <= 0) || i.pinnedToday)

  const todayOpen = enriched.filter(isTodayRelevantOpen).sort((a, b) => {
    const aOver = a.dayDiff !== null && a.dayDiff < 0 ? 0 : 1
    const bOver = b.dayDiff !== null && b.dayDiff < 0 ? 0 : 1
    if (aOver !== bOver) return aOver - bOver
    if (aOver === 0 && a.dayDiff !== null && b.dayDiff !== null && a.dayDiff !== b.dayDiff) {
      return a.dayDiff - b.dayDiff
    }
    const pr = priorityRank(a.priority) - priorityRank(b.priority)
    if (pr !== 0) return pr
    const aHasDue = a.dayDiff !== null ? 0 : 1
    const bHasDue = b.dayDiff !== null ? 0 : 1
    if (aHasDue !== bHasDue) return aHasDue - bHasDue
    return a.title.localeCompare(b.title, "de")
  })

  const todayCompleted = enriched
    .filter((i) => i.done && i.completedToday)
    .sort((a, b) => (b.completedAtIso || "").localeCompare(a.completedAtIso || ""))

  const todayDoneCount = todayCompleted.length
  const todayTotalCount = todayOpen.length + todayDoneCount

  const weekOpen = enriched
    .filter((i) => !i.done && i.dayDiff !== null && i.dayDiff <= 7)
    .sort((a, b) => {
      const d = (a.dayDiff ?? 99) - (b.dayDiff ?? 99)
      if (d !== 0) return d
      const pr = priorityRank(a.priority) - priorityRank(b.priority)
      if (pr !== 0) return pr
      return a.title.localeCompare(b.title, "de")
    })

  const openBacklogList = enriched
    .filter((i) => !i.done && (i.dayDiff === null || i.dayDiff > 7))
    .sort((a, b) => {
      if (a.pinnedToday !== b.pinnedToday) return a.pinnedToday ? -1 : 1
      const pr = priorityRank(a.priority) - priorityRank(b.priority)
      if (pr !== 0) return pr
      if (a.dayDiff !== null && b.dayDiff !== null) return a.dayDiff - b.dayDiff
      if (a.dayDiff !== null) return -1
      if (b.dayDiff !== null) return 1
      return b.createdAtIso.localeCompare(a.createdAtIso)
    })

  const doneRecentList = enriched
    .filter((i) => i.done)
    .sort((a, b) => (b.completedAtIso || "").localeCompare(a.completedAtIso || ""))

  return {
    todayOpen,
    todayCompleted,
    todayTotalCount,
    todayDoneCount,
    weekList: showCompletedInline ? [...weekOpen, ...todayCompleted] : weekOpen,
    openBacklogList,
    doneRecentList,
    countsByTab: {
      today: todayOpen.length,
      week: weekOpen.length,
      open: openBacklogList.length,
      done: doneRecentList.length,
    },
  }
}
