import { AppIntentManager, AppIntentProtocol, Widget } from "scripting"
import {
  clearOptimisticRender,
  currentOpSeq,
  ensureTodoDbConfig,
  fetchFreshTodoSnapshot,
  getLatestSnapshotForMutation,
  getSavedToken,
  getUIState,
  markOptimisticRender,
  nextOpSeq,
  patchTodoCompletion,
  patchTodoPinnedToday,
  saveSnapshot,
  saveUIState,
  setLastActionError,
  TodoTab,
} from "./notion"

// Serialize background Notion writes so rapid multi-taps execute cleanly in order
let writeQueue: Promise<void> = Promise.resolve()

const VALID_TABS: TodoTab[] = ["today", "week", "open", "done"]

function tryHaptic(kind: "select" | "done") {
  try {
    if (kind === "done") {
      HapticFeedback.mediumImpact()
    } else {
      HapticFeedback.selection()
    }
  } catch {
    // Ignored when iOS WidgetExtension blocks background haptics
  }
}

/**
 * Payload formats:
 * - "refresh"
 * - "tab:today" | "tab:week" | "tab:open" | "tab:done"
 * - "page:prev" | "page:next"
 * - "toggle-inline"
 * - "toggle:<todoId>"
 * - "undo"
 * - "pin:<todoId>"
 */
export const TodoActionIntent = AppIntentManager.register({
  name: "TodoActionIntent",
  protocol: AppIntentProtocol.AppIntent,
  perform: async (payload: string) => {
    tryHaptic(payload.startsWith("toggle:") ? "done" : "select")
    // Pure local UI interactions (tab switch, pagination, inline completed toggle) need zero network wait!
    if (payload.startsWith("tab:")) {
      const nextTab = payload.slice(4) as TodoTab
      if (VALID_TABS.includes(nextTab)) {
        const ui = getUIState()
        ui.activeTab = nextTab
        saveUIState(ui)
        markOptimisticRender()
        Widget.reloadAll()
      }
      return
    }

    if (payload === "page:prev" || payload === "page:next") {
      const ui = getUIState()
      const curr = ui.pageByTab[ui.activeTab] ?? 0
      ui.pageByTab[ui.activeTab] = Math.max(0, curr + (payload === "page:next" ? 1 : -1))
      saveUIState(ui)
      markOptimisticRender()
      Widget.reloadAll()
      return
    }

    if (payload === "toggle-inline") {
      const ui = getUIState()
      ui.showCompletedInline = !ui.showCompletedInline
      saveUIState(ui)
      markOptimisticRender()
      Widget.reloadAll()
      return
    }

    const token = getSavedToken()
    if (!token) {
      setLastActionError("Kein Token – öffne Notion-Todos einmal in Scripting.")
      Widget.reloadAll()
      return
    }

    const cfg = await ensureTodoDbConfig(token)
    if (!cfg) {
      setLastActionError("Aufgaben-DB fehlt – öffne Notion-Todos zum Verbinden.")
      Widget.reloadAll()
      return
    }

    if (!payload || payload === "refresh") {
      try {
        const fresh = await fetchFreshTodoSnapshot(token, cfg, new Date())
        saveSnapshot(fresh)
        setLastActionError(null)
        markOptimisticRender()
      } catch (e: any) {
        setLastActionError(e?.message || "Aktualisierung fehlgeschlagen.")
      }
      Widget.reloadAll()
      return
    }

    const now = new Date()

    // Handle 1-tap "Pin / Unpin for Today" (☀︎ button)
    if (payload.startsWith("pin:")) {
      const todoId = payload.slice(4)
      if (!todoId) return
      const seq = nextOpSeq()
      let targetPinned = true
      let hadOptimistic = false

      const snap = getLatestSnapshotForMutation(now)
      if (snap) {
        const item = snap.items.find((x) => x.id === todoId)
        if (item) {
          targetPinned = !item.pinnedToday
          item.pinnedToday = targetPinned
          snap.updatedAt = Date.now()
          saveSnapshot(snap)
          setLastActionError(null)
          markOptimisticRender()
          hadOptimistic = true
          Widget.reloadAll()
        }
      }

      const task = writeQueue.then(async () => {
        try {
          const updatedItem = await patchTodoPinnedToday(token, todoId, targetPinned)
          setLastActionError(null)
          if (currentOpSeq() !== seq) return

          const latestSnap = getLatestSnapshotForMutation(new Date())
          if (latestSnap && updatedItem) {
            latestSnap.items = latestSnap.items.map((x) =>
              x.id === todoId ? updatedItem : x
            )
            latestSnap.updatedAt = Date.now()
            saveSnapshot(latestSnap)
          }
          if (!hadOptimistic) {
            markOptimisticRender()
            Widget.reloadAll()
          }
        } catch (e: any) {
          setLastActionError(e?.message || "Konnte Heute-Fokus nicht speichern.")
          try {
            clearOptimisticRender()
            const rollback = await fetchFreshTodoSnapshot(token, cfg, new Date())
            saveSnapshot(rollback)
            markOptimisticRender()
          } catch {
            // keep current state on network failure
          }
          Widget.reloadAll()
        }
      })

      writeQueue = task.catch(() => {})
      await task
      return
    }

    // Handle Check-Off / Uncheck ("toggle:<id>") and Header "undo"
    const ui = getUIState()
    let todoId = ""
    let forceUndone = false

    if (payload === "undo") {
      if (!ui.lastCompletedId) return
      todoId = ui.lastCompletedId
      forceUndone = true
    } else if (payload.startsWith("toggle:")) {
      todoId = payload.slice(7)
    } else {
      return
    }

    if (!todoId) return
    const seq = nextOpSeq()
    let nextDone = !forceUndone
    let hadOptimistic = false

    // 1. INSTANT OPTIMISTIC UI UPDATE (~0ms network latency, works across midnight rollover too)
    let snap = getLatestSnapshotForMutation(now)
    if (!snap) {
      try {
        snap = await fetchFreshTodoSnapshot(token, cfg, now)
      } catch {
        snap = null
      }
    }

    if (snap) {
      const item = snap.items.find((x) => x.id === todoId)
      if (item) {
        nextDone = forceUndone ? false : !item.done
        item.done = nextDone
        item.completedAtIso = nextDone ? new Date().toISOString() : null
        snap.updatedAt = Date.now()
        saveSnapshot(snap)

        if (nextDone) {
          ui.lastCompletedId = todoId
        } else if (ui.lastCompletedId === todoId) {
          ui.lastCompletedId = null
        }
        saveUIState(ui)
        setLastActionError(null)
        markOptimisticRender()
        hadOptimistic = true
        Widget.reloadAll()
      }
    }

    // 2. AUTHORITATIVE NOTION PATCH (uses strongly consistent PATCH response directly instead of lagging /query index!)
    const task = writeQueue.then(async () => {
      try {
        const updatedItem = await patchTodoCompletion(token, todoId, nextDone)
        setLastActionError(null)

        if (currentOpSeq() !== seq) return

        const latestSnap = getLatestSnapshotForMutation(new Date())
        if (latestSnap && updatedItem) {
          latestSnap.items = latestSnap.items.map((x) =>
            x.id === todoId ? updatedItem : x
          )
          latestSnap.updatedAt = Date.now()
          saveSnapshot(latestSnap)
        }

        if (!hadOptimistic) {
          markOptimisticRender()
          Widget.reloadAll()
        }
      } catch (e: any) {
        setLastActionError(e?.message || "Fehler beim Speichern in Notion.")
        try {
          clearOptimisticRender()
          const rollback = await fetchFreshTodoSnapshot(token, cfg, new Date())
          saveSnapshot(rollback)
          markOptimisticRender()
        } catch {
          // Offline: keep error visible
        }
        Widget.reloadAll()
      }
    })

    writeQueue = task.catch(() => {})
    await task
  },
})
