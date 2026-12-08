import { AppIntentManager, AppIntentProtocol, Widget } from "scripting"
import {
  enqueuePendingTodoOp,
  ensureTodoDbConfig,
  fetchFreshTodoSnapshot,
  flushPendingTodoOps,
  getLatestSnapshotForMutation,
  getSavedToken,
  getUIState,
  markOptimisticRender,
  saveSnapshot,
  saveUIState,
  setLastActionError,
  TodoTab,
} from "./notion"

const VALID_TABS: TodoTab[] = ["today", "week", "open", "done"]

/**
 * IMPORTANT PERFORMANCE NOTE (iOS WidgetKit):
 * Apple's WidgetKit delays redrawing the widget UI until `AppIntent.perform()` returns!
 * Therefore, all interactive taps (`toggle`, `undo`, `pin`, `tab`, `page`) mutate local
 * Storage + durable PendingQueue synchronously (~2ms), trigger `Widget.reloadAll()`,
 * kick off `void flushPendingTodoOps(...)` WITHOUT awaiting the slow Notion network call,
 * and return immediately so the Home Screen UI updates in ~50-100ms!
 */
export const TodoActionIntent = AppIntentManager.register({
  name: "TodoActionIntent",
  protocol: AppIntentProtocol.AppIntent,
  perform: async (payload: string) => {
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

    if (!payload || payload === "refresh") {
      const cfg = await ensureTodoDbConfig(token)
      if (!cfg) {
        setLastActionError("Aufgaben-DB fehlt – öffne Notion-Todos zum Verbinden.")
        Widget.reloadAll()
        return
      }
      try {
        await flushPendingTodoOps(token)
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

    // 1-Tap "Pin / Unpin for Today" (☀︎ button) — ZERO network await before returning!
    if (payload.startsWith("pin:")) {
      const todoId = payload.slice(4)
      if (!todoId) return

      const snap = getLatestSnapshotForMutation(now)
      if (snap) {
        const item = snap.items.find((x) => x.id === todoId)
        if (item) {
          const nextPinned = !item.pinnedToday
          item.pinnedToday = nextPinned
          snap.updatedAt = Date.now()
          saveSnapshot(snap)
          enqueuePendingTodoOp(todoId, { pinnedToday: nextPinned })
          setLastActionError(null)
          markOptimisticRender()
          Widget.reloadAll()
          void flushPendingTodoOps(token, () => Widget.reloadAll())
          return
        }
      }
      return
    }

    // 1-Tap Check-Off / Uncheck ("toggle:<id>") and "undo" — ZERO network await before returning!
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

    const snap = getLatestSnapshotForMutation(now)
    if (snap) {
      const item = snap.items.find((x) => x.id === todoId)
      if (item) {
        const nextDone = forceUndone ? false : !item.done
        const completedIso = nextDone ? new Date().toISOString() : null
        item.done = nextDone
        item.completedAtIso = completedIso
        snap.updatedAt = Date.now()
        saveSnapshot(snap)

        if (nextDone) {
          ui.lastCompletedId = todoId
        } else if (ui.lastCompletedId === todoId) {
          ui.lastCompletedId = null
        }
        saveUIState(ui)

        enqueuePendingTodoOp(todoId, { done: nextDone, completedAtIso: completedIso })
        setLastActionError(null)
        markOptimisticRender()
        Widget.reloadAll()
        // Fire-and-forget: perform() returns immediately (~2ms) so WidgetKit redraws UI without waiting for Notion!
        void flushPendingTodoOps(token, () => Widget.reloadAll())
        return
      }
    }
  },
})
