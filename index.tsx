import {
  Button,
  Capsule,
  HStack,
  Image,
  Navigation,
  NavigationStack,
  RoundedRectangle,
  ScrollView,
  Script,
  SecureField,
  Spacer,
  Text,
  TextField,
  useEffect,
  useState,
  VStack,
  Widget,
} from "scripting"
import {
  addDaysIso,
  archiveTodoInNotion,
  autoCreateAndSeedTodoDatabase,
  berlinIsoDate,
  CachedTodoSnapshot,
  computeTodoViews,
  createTodoInNotion,
  discoverParentPageId,
  EnrichedTodoItem,
  extractNotionId,
  fetchFreshTodoSnapshot,
  findExistingTodoDatabase,
  getCachedSnapshot,
  getDbConfig,
  getSavedToken,
  markOptimisticRender,
  patchTodoCompletion,
  patchTodoPinnedToday,
  saveDbConfig,
  saveSnapshot,
  saveToken,
  setLastActionError,
  TodoDbConfig,
  TodoPriority,
  TodoTab,
  updateTodoInNotion,
} from "./notion"

type HexColor = `#${string}`
type DuePreset = "pin_today" | "due_today" | "tomorrow" | "in3" | "in7" | "none"

const DUE_PRESETS: { key: DuePreset; label: string }[] = [
  { key: "pin_today", label: "☀︎ Heute" },
  { key: "due_today", label: "Fällig heute" },
  { key: "tomorrow", label: "Morgen" },
  { key: "in3", label: "+3 Tage" },
  { key: "in7", label: "+7 Tage" },
  { key: "none", label: "Ohne Deadline" },
]

const PRIORITIES: { key: TodoPriority; label: string }[] = [
  { key: "", label: "Normal" },
  { key: "Hoch", label: "Hoch" },
  { key: "Mittel", label: "Mittel" },
  { key: "Niedrig", label: "Niedrig" },
]

const CATEGORIES = ["", "Alltag", "Arbeit", "Besorgung", "Projekt"] as const

function TodosAppRoot() {
  const dismiss = Navigation.useDismiss()

  const [token, setToken] = useState<string | null>(() => getSavedToken())
  const [dbConfig, setDbConfig] = useState<TodoDbConfig | null>(() => getDbConfig())
  const [snap, setSnap] = useState<CachedTodoSnapshot | null>(() => getCachedSnapshot(new Date()))
  const [showSetup, setShowSetup] = useState<boolean>(false)
  const [editingItem, setEditingItem] = useState<EnrichedTodoItem | null>(null)

  const [activeTab, setActiveTab] = useState<TodoTab>("today")
  const [loading, setLoading] = useState<boolean>(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  // Quick-Add form state
  const [newTitle, setNewTitle] = useState<string>("")
  const [duePreset, setDuePreset] = useState<DuePreset>("pin_today")
  const [newPrio, setNewPrio] = useState<TodoPriority>("")
  const [newCategory, setNewCategory] = useState<string>("")
  const [adding, setAdding] = useState<boolean>(false)

  useEffect(() => {
    if (!token || !dbConfig) return
    let cancelled = false
    ;(async () => {
      setLoading(true)
      try {
        const fresh = await fetchFreshTodoSnapshot(token, dbConfig, new Date())
        if (cancelled) return
        saveSnapshot(fresh)
        setSnap(fresh)
        setErrorMsg(null)
        Widget.reloadAll()
      } catch (e: any) {
        if (!cancelled) {
          setErrorMsg(e?.message || "Notion konnte nicht geladen werden.")
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [token, dbConfig?.dataSourceId])

  if (!token || !dbConfig || showSetup) {
    return (
      <SetupConnectionView
        existingToken={token}
        existingConfig={dbConfig}
        canCancel={Boolean(token && dbConfig)}
        onCancel={() => setShowSetup(false)}
        onClose={() => dismiss()}
        onConnected={async (cleanToken, cfg) => {
          setToken(cleanToken)
          setDbConfig(cfg)
          setShowSetup(false)
          setLoading(true)
          try {
            const fresh = await fetchFreshTodoSnapshot(cleanToken, cfg, new Date())
            saveSnapshot(fresh)
            setLastActionError(null)
            markOptimisticRender()
            setSnap(fresh)
            setErrorMsg(null)
            Widget.reloadAll()
          } catch (e: any) {
            setErrorMsg(e?.message || String(e))
          } finally {
            setLoading(false)
          }
        }}
      />
    )
  }

  if (editingItem) {
    return (
      <EditTodoView
        item={editingItem}
        onCancel={() => setEditingItem(null)}
        onSave={async (updatedInput) => {
          const updated = await updateTodoInNotion(token, editingItem.id, updatedInput)
          if (snap) {
            const nextItems = snap.items.map((x) =>
              x.id === editingItem.id
                ? updated || {
                    ...x,
                    title: updatedInput.title.trim(),
                    done: updatedInput.done,
                    deadlineIso: updatedInput.deadlineIso,
                    pinnedToday: updatedInput.pinnedToday,
                    priority: updatedInput.priority,
                    category: updatedInput.category.trim(),
                    completedAtIso: updatedInput.done ? new Date().toISOString() : null,
                  }
                : x
            )
            const nextSnap: CachedTodoSnapshot = {
              ...snap,
              items: nextItems,
              updatedAt: Date.now(),
            }
            saveSnapshot(nextSnap)
            markOptimisticRender()
            setSnap(nextSnap)
            Widget.reloadAll()
          }
          setEditingItem(null)
        }}
        onDelete={async () => {
          await archiveTodoInNotion(token, editingItem.id)
          if (snap) {
            const nextSnap: CachedTodoSnapshot = {
              ...snap,
              items: snap.items.filter((x) => x.id !== editingItem.id),
              updatedAt: Date.now(),
            }
            saveSnapshot(nextSnap)
            markOptimisticRender()
            setSnap(nextSnap)
            Widget.reloadAll()
          }
          setEditingItem(null)
        }}
      />
    )
  }

  async function manualRefresh() {
    if (!token || !dbConfig) return
    setLoading(true)
    try {
      const fresh = await fetchFreshTodoSnapshot(token, dbConfig, new Date())
      saveSnapshot(fresh)
      setLastActionError(null)
      markOptimisticRender()
      setSnap(fresh)
      setErrorMsg(null)
      Widget.reloadAll()
    } catch (e: any) {
      setErrorMsg(e?.message || "Sync fehlgeschlagen.")
    } finally {
      setLoading(false)
    }
  }

  async function handleQuickAdd() {
    const title = newTitle.trim()
    if (!title || !token || !dbConfig) return
    setAdding(true)
    setErrorMsg(null)
    const now = new Date()

    let deadlineIso: string | null = null
    let pinnedToday = false

    if (duePreset === "pin_today") {
      pinnedToday = true
    } else if (duePreset === "due_today") {
      deadlineIso = berlinIsoDate(now)
    } else if (duePreset === "tomorrow") {
      deadlineIso = addDaysIso(now, 1)
    } else if (duePreset === "in3") {
      deadlineIso = addDaysIso(now, 3)
    } else if (duePreset === "in7") {
      deadlineIso = addDaysIso(now, 7)
    }

    try {
      HapticFeedback.mediumImpact()
      const created = await createTodoInNotion(token, dbConfig, {
        title,
        deadlineIso,
        pinnedToday,
        priority: newPrio,
        category: newCategory,
      })
      setNewTitle("")
      if (created && snap) {
        const nextSnap: CachedTodoSnapshot = {
          ...snap,
          items: [created, ...snap.items],
          updatedAt: Date.now(),
        }
        saveSnapshot(nextSnap)
        markOptimisticRender()
        setSnap(nextSnap)
        Widget.reloadAll()
      } else {
        await manualRefresh()
      }
    } catch (e: any) {
      setErrorMsg(e?.message || "Aufgabe konnte nicht angelegt werden.")
    } finally {
      setAdding(false)
    }
  }

  async function handleToggleDone(item: EnrichedTodoItem) {
    if (!token || !dbConfig || !snap) return
    HapticFeedback.selection()
    const nextDone = !item.done
    const optimisticItems = snap.items.map((x) =>
      x.id === item.id
        ? { ...x, done: nextDone, completedAtIso: nextDone ? new Date().toISOString() : null }
        : x
    )
    const nextSnap: CachedTodoSnapshot = { ...snap, items: optimisticItems, updatedAt: Date.now() }
    setSnap(nextSnap)
    saveSnapshot(nextSnap)
    markOptimisticRender()
    Widget.reloadAll()

    try {
      await patchTodoCompletion(token, item.id, nextDone)
    } catch (e: any) {
      setErrorMsg(e?.message || "Speichern fehlgeschlagen.")
      await manualRefresh()
    }
  }

  async function handleTogglePin(item: EnrichedTodoItem) {
    if (!token || !dbConfig || !snap) return
    HapticFeedback.selection()
    const nextPinned = !item.pinnedToday
    const optimisticItems = snap.items.map((x) =>
      x.id === item.id ? { ...x, pinnedToday: nextPinned } : x
    )
    const nextSnap: CachedTodoSnapshot = { ...snap, items: optimisticItems, updatedAt: Date.now() }
    setSnap(nextSnap)
    saveSnapshot(nextSnap)
    markOptimisticRender()
    Widget.reloadAll()

    try {
      await patchTodoPinnedToday(token, item.id, nextPinned)
    } catch (e: any) {
      setErrorMsg(e?.message || "Heute-Pin fehlgeschlagen.")
      await manualRefresh()
    }
  }

  const views = snap ? computeTodoViews(snap, true) : null
  const listForTab: EnrichedTodoItem[] = !views
    ? []
    : activeTab === "today"
      ? [...views.todayOpen, ...views.todayCompleted]
      : activeTab === "week"
        ? views.weekList
        : activeTab === "open"
          ? views.openBacklogList
          : views.doneRecentList

  return (
    <NavigationStack>
      <VStack
        spacing={0}
        frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "top" }}
        background="#F5F6FA"
        navigationTitle="Notion-Todos"
        navigationBarTitleDisplayMode="inline"
      >
        <ScrollView>
          <VStack spacing={14} padding={16} alignment="leading">
            {/* Top Toolbar */}
            <HStack alignment="center" spacing={8}>
              <Button buttonStyle="borderless" action={() => void manualRefresh()}>
                <HStack
                  spacing={5}
                  alignment="center"
                  padding={{ horizontal: 11, vertical: 6 }}
                  background={<Capsule fill="#FFFFFF" />}
                >
                  <Image systemName="arrow.clockwise" font={11} foregroundStyle="#3B63F5" />
                  <Text font={12} fontWeight="semibold" foregroundStyle="#3B63F5">
                    {loading ? "Lädt …" : "Neu laden"}
                  </Text>
                </HStack>
              </Button>

              <Spacer />

              <Button buttonStyle="borderless" action={() => setShowSetup(true)}>
                <Image systemName="link.circle" font={19} foregroundStyle="#8E95A2" padding={4} />
              </Button>

              <Button buttonStyle="borderless" action={() => dismiss()}>
                <Text
                  font={13}
                  fontWeight="semibold"
                  foregroundStyle="#6E7480"
                  padding={{ horizontal: 10, vertical: 5 }}
                >
                  Fertig
                </Text>
              </Button>
            </HStack>

            {errorMsg ? (
              <HStack
                spacing={8}
                padding={12}
                frame={{ maxWidth: "infinity", alignment: "leading" }}
                background={<RoundedRectangle fill="#FDE8E1" cornerRadius={12} />}
              >
                <Image systemName="exclamationmark.triangle.fill" font={14} foregroundStyle="#E56A43" />
                <Text font={12} foregroundStyle="#9E2F12">
                  {errorMsg}
                </Text>
              </HStack>
            ) : null}

            {/* QUICK-ADD CARD */}
            <VStack
              spacing={10}
              alignment="leading"
              padding={14}
              frame={{ maxWidth: "infinity", alignment: "leading" }}
              background={<RoundedRectangle fill="#FFFFFF" cornerRadius={18} />}
            >
              <Text font={11} fontWeight="semibold" foregroundStyle="#6E7480" kerning={0.5}>
                NEUE AUFGABE HINZUFÜGEN
              </Text>

              <VStack padding={10} background={<RoundedRectangle fill="#F3F5FA" cornerRadius={10} />}>
                <TextField
                  title="Aufgabe"
                  prompt="Was steht an?"
                  value={newTitle}
                  onChanged={setNewTitle}
                />
              </VStack>

              {/* Timing Presets */}
              <ScrollView axes="horizontal" scrollIndicator="never">
                <HStack spacing={6}>
                  {DUE_PRESETS.map((p) => {
                    const active = duePreset === p.key
                    return (
                      <Button buttonStyle="borderless" action={() => setDuePreset(p.key)}>
                        <Text
                          font={11}
                          fontWeight={active ? "bold" : "semibold"}
                          foregroundStyle={active ? "#FFFFFF" : "#5A6270"}
                          padding={{ horizontal: 10, vertical: 5 }}
                          background={<Capsule fill={active ? "#4D74FF" : "#F1F3F8"} />}
                        >
                          {p.label}
                        </Text>
                      </Button>
                    )
                  })}
                </HStack>
              </ScrollView>

              {/* Priority & Category Row */}
              <ScrollView axes="horizontal" scrollIndicator="never">
                <HStack spacing={6}>
                  {PRIORITIES.map((p) => {
                    const active = newPrio === p.key
                    return (
                      <Button buttonStyle="borderless" action={() => setNewPrio(p.key)}>
                        <Text
                          font={11}
                          fontWeight={active ? "bold" : "medium"}
                          foregroundStyle={active ? "#1F2328" : "#6E7480"}
                          padding={{ horizontal: 9, vertical: 4 }}
                          background={<Capsule fill={active ? "#FDF1D2" : "#F5F6FA"} />}
                        >
                          {`Prio: ${p.label}`}
                        </Text>
                      </Button>
                    )
                  })}

                  {CATEGORIES.filter((c) => c.length > 0).map((cat) => {
                    const active = newCategory === cat
                    return (
                      <Button
                        buttonStyle="borderless"
                        action={() => setNewCategory(active ? "" : cat)}
                      >
                        <Text
                          font={11}
                          fontWeight={active ? "bold" : "medium"}
                          foregroundStyle={active ? "#3B63F5" : "#6E7480"}
                          padding={{ horizontal: 9, vertical: 4 }}
                          background={<Capsule fill={active ? "#E8EEFF" : "#F5F6FA"} />}
                        >
                          {cat}
                        </Text>
                      </Button>
                    )
                  })}
                </HStack>
              </ScrollView>

              <Button
                buttonStyle="borderless"
                action={() => {
                  if (!adding && newTitle.trim()) void handleQuickAdd()
                }}
              >
                <HStack
                  spacing={6}
                  alignment="center"
                  padding={{ vertical: 11 }}
                  frame={{ maxWidth: "infinity" }}
                  background={
                    <RoundedRectangle
                      fill={newTitle.trim() ? "#4D74FF" : "#C5D1FF"}
                      cornerRadius={12}
                    />
                  }
                >
                  <Spacer />
                  <Image systemName="plus.circle.fill" font={14} foregroundStyle="#FFFFFF" />
                  <Text font={13} fontWeight="bold" foregroundStyle="#FFFFFF">
                    {adding ? "Speichere in Notion …" : "Aufgabe speichern"}
                  </Text>
                  <Spacer />
                </HStack>
              </Button>
            </VStack>

            {/* IN-APP TASK LIST CARD */}
            <VStack
              spacing={10}
              alignment="leading"
              padding={14}
              frame={{ maxWidth: "infinity", alignment: "leading" }}
              background={<RoundedRectangle fill="#FFFFFF" cornerRadius={18} />}
            >
              <HStack spacing={6} alignment="center">
                {(
                  [
                    { key: "today", label: "Heute" },
                    { key: "week", label: "Woche" },
                    { key: "open", label: "Offen" },
                    { key: "done", label: "Erledigt" },
                  ] as { key: TodoTab; label: string }[]
                ).map((t) => {
                  const isActive = activeTab === t.key
                  const cnt = views?.countsByTab[t.key] ?? 0
                  return (
                    <Button buttonStyle="borderless" action={() => setActiveTab(t.key)}>
                      <Text
                        font={12}
                        fontWeight={isActive ? "bold" : "semibold"}
                        foregroundStyle={isActive ? "#FFFFFF" : "#5A6270"}
                        padding={{ horizontal: 10, vertical: 5 }}
                        background={<Capsule fill={isActive ? "#4D74FF" : "#F1F3F8"} />}
                      >
                        {`${t.label} · ${cnt}`}
                      </Text>
                    </Button>
                  )
                })}
              </HStack>

              {listForTab.length === 0 ? (
                <Text font={13} foregroundStyle="#2E9A62" padding={{ vertical: 8 }}>
                  Keine Einträge in dieser Ansicht ✓
                </Text>
              ) : (
                <VStack spacing={7} alignment="leading">
                  {listForTab.map((item) => {
                    const isOverdue = !item.done && item.dayDiff !== null && item.dayDiff < 0
                    const rowBg: HexColor = item.done
                      ? "#EEF9F3"
                      : isOverdue
                        ? "#FEF4F1"
                        : "#F6F7FB"

                    return (
                      <HStack
                        spacing={8}
                        alignment="center"
                        padding={{ horizontal: 10, vertical: 9 }}
                        frame={{ maxWidth: "infinity" }}
                        background={<RoundedRectangle fill={rowBg} cornerRadius={11} />}
                      >
                        {/* Left checkbox toggles completion */}
                        <Button
                          buttonStyle="borderless"
                          action={() => void handleToggleDone(item)}
                        >
                          <Text
                            font={12}
                            fontWeight="bold"
                            foregroundStyle={item.done ? "#2E9A62" : "#6E7480"}
                            frame={{ width: 24, height: 24, alignment: "center" }}
                            background={
                              <RoundedRectangle
                                fill={item.done ? "#D4EFE0" : "#FFFFFF"}
                                cornerRadius={7}
                              />
                            }
                          >
                            {item.done ? "✓" : "○"}
                          </Text>
                        </Button>

                        {/* Tapping the task body opens the Edit screen */}
                        <Button
                          buttonStyle="borderless"
                          action={() => {
                            HapticFeedback.selection()
                            setEditingItem(item)
                          }}
                        >
                          <HStack spacing={6} alignment="center" frame={{ maxWidth: "infinity", alignment: "leading" }}>
                            <VStack alignment="leading" spacing={2}>
                              <Text
                                font={14}
                                fontWeight="medium"
                                foregroundStyle={item.done ? "#2E6A4B" : "#1F2328"}
                                lineLimit={2}
                              >
                                {item.title}
                              </Text>
                              {item.category || item.priority ? (
                                <Text font={11} foregroundStyle="#6E7480">
                                  {[item.priority ? `Prio ${item.priority}` : "", item.category]
                                    .filter(Boolean)
                                    .join(" · ")}
                                </Text>
                              ) : null}
                            </VStack>
                            <Spacer />
                          </HStack>
                        </Button>

                        {item.badgeText ? (
                          <Text
                            font={10}
                            fontWeight="bold"
                            foregroundStyle={isOverdue ? "#D94830" : "#5A6475"}
                            padding={{ horizontal: 7, vertical: 3 }}
                            background={
                              <Capsule fill={isOverdue ? "#FCDCD2" : "#EAECEF"} />
                            }
                          >
                            {item.badgeText}
                          </Text>
                        ) : null}

                        {!item.done ? (
                          <Button
                            buttonStyle="borderless"
                            action={() => void handleTogglePin(item)}
                          >
                            <Image
                              systemName={item.pinnedToday ? "sun.max.fill" : "sun.max"}
                              font={14}
                              foregroundStyle={item.pinnedToday ? "#D1921B" : "#9AA3B2"}
                              padding={3}
                            />
                          </Button>
                        ) : null}

                        <Button
                          buttonStyle="borderless"
                          action={() => {
                            HapticFeedback.selection()
                            setEditingItem(item)
                          }}
                        >
                          <Image
                            systemName="pencil"
                            font={12}
                            foregroundStyle="#9AA3B2"
                            padding={3}
                          />
                        </Button>
                      </HStack>
                    )
                  })}
                </VStack>
              )}
            </VStack>

            {/* WIDGET PREVIEWS FOR ALL SIZES */}
            <VStack
              spacing={8}
              alignment="leading"
              padding={14}
              frame={{ maxWidth: "infinity", alignment: "leading" }}
              background={<RoundedRectangle fill="#FFFFFF" cornerRadius={18} />}
            >
              <Text font={11} fontWeight="semibold" foregroundStyle="#6E7480" kerning={0.5}>
                WIDGET-VORSCHAU (ALLE GRÖSSEN)
              </Text>
              <HStack spacing={8}>
                {(
                  [
                    { label: "2×2 Small", family: "systemSmall" },
                    { label: "4×2 Medium", family: "systemMedium" },
                    { label: "4×4 Large", family: "systemLarge" },
                    { label: "4×6 Extra", family: "systemExtraLargePortrait" },
                  ] as const
                ).map((w) => (
                  <Button
                    buttonStyle="borderless"
                    action={() => {
                      void Widget.preview({ family: w.family as any })
                    }}
                  >
                    <Text
                      font={11}
                      fontWeight="semibold"
                      foregroundStyle="#3B63F5"
                      padding={{ horizontal: 9, vertical: 6 }}
                      background={<RoundedRectangle fill="#E8EEFF" cornerRadius={9} />}
                    >
                      {w.label}
                    </Text>
                  </Button>
                ))}
              </HStack>
            </VStack>
          </VStack>
        </ScrollView>
      </VStack>
    </NavigationStack>
  )
}

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/)
  const baseUtc = m
    ? Date.UTC(+m[1], +m[2] - 1, +m[3])
    : Date.now()
  const d = new Date(baseUtc + deltaDays * 86400000)
  const y = d.getUTCFullYear()
  const mo = String(d.getUTCMonth() + 1).padStart(2, "0")
  const day = String(d.getUTCDate()).padStart(2, "0")
  return `${y}-${mo}-${day}`
}

function EditTodoView({
  item,
  onCancel,
  onSave,
  onDelete,
}: {
  item: EnrichedTodoItem
  onCancel: () => void
  onSave: (input: {
    title: string
    done: boolean
    deadlineIso: string | null
    pinnedToday: boolean
    priority: TodoPriority
    category: string
  }) => Promise<void>
  onDelete: () => Promise<void>
}) {
  const [title, setTitle] = useState<string>(item.title)
  const [done, setDone] = useState<boolean>(item.done)
  const [pinnedToday, setPinnedToday] = useState<boolean>(item.pinnedToday)
  const [deadlineText, setDeadlineText] = useState<string>(
    item.deadlineIso ? item.deadlineIso.slice(0, 10) : ""
  )
  const [priority, setPriority] = useState<TodoPriority>(item.priority)
  const [category, setCategory] = useState<string>(item.category)
  const [saving, setSaving] = useState<boolean>(false)
  const [errMsg, setErrMsg] = useState<string | null>(null)

  const categoryChoices: string[] = [
    ...CATEGORIES.filter((c) => c.length > 0),
    ...(item.category && !(CATEGORIES as readonly string[]).includes(item.category)
      ? [item.category]
      : []),
  ]

  async function submitSave() {
    const cleanTitle = title.trim()
    if (!cleanTitle) {
      setErrMsg("Der Aufgabentitel darf nicht leer sein.")
      return
    }
    const cleanDeadline = deadlineText.trim()
    if (cleanDeadline && !/^\d{4}-\d{2}-\d{2}$/.test(cleanDeadline)) {
      setErrMsg("Bitte Deadline im Format JJJJ-MM-TT angeben (z. B. 2026-12-15) oder leer lassen.")
      return
    }
    setErrMsg(null)
    setSaving(true)
    try {
      HapticFeedback.mediumImpact()
      await onSave({
        title: cleanTitle,
        done,
        deadlineIso: cleanDeadline || null,
        pinnedToday,
        priority,
        category,
      })
    } catch (e: any) {
      setErrMsg(e?.message || "Änderungen konnten nicht gespeichert werden.")
      setSaving(false)
    }
  }

  async function confirmDelete() {
    const ok = await Dialog.confirm({
      title: "Aufgabe löschen?",
      message: `„${item.title}“ wird in Notion ins Archiv verschoben.`,
      confirmLabel: "Löschen",
      cancelLabel: "Abbrechen",
    })
    if (!ok) return
    setSaving(true)
    try {
      HapticFeedback.notificationWarning()
      await onDelete()
    } catch (e: any) {
      setErrMsg(e?.message || "Aufgabe konnte nicht gelöscht werden.")
      setSaving(false)
    }
  }

  const now = new Date()

  return (
    <NavigationStack>
      <ScrollView>
        <VStack
          spacing={14}
          padding={16}
          alignment="leading"
          background="#F5F6FA"
          navigationTitle="Aufgabe bearbeiten"
          navigationBarTitleDisplayMode="inline"
        >
          <HStack alignment="center">
            <Button buttonStyle="borderless" action={onCancel}>
              <Text font={14} fontWeight="medium" foregroundStyle="#6E7480">
                Abbrechen
              </Text>
            </Button>
            <Spacer />
            <Button
              buttonStyle="borderless"
              action={() => {
                if (!saving) void submitSave()
              }}
            >
              <Text font={14} fontWeight="bold" foregroundStyle="#3B63F5">
                {saving ? "Speichert …" : "Speichern"}
              </Text>
            </Button>
          </HStack>

          {errMsg ? (
            <HStack
              spacing={8}
              padding={12}
              frame={{ maxWidth: "infinity", alignment: "leading" }}
              background={<RoundedRectangle fill="#FDE8E1" cornerRadius={12} />}
            >
              <Image systemName="exclamationmark.triangle.fill" font={14} foregroundStyle="#E56A43" />
              <Text font={12} foregroundStyle="#9E2F12">
                {errMsg}
              </Text>
            </HStack>
          ) : null}

          {/* Title & Status */}
          <VStack
            spacing={10}
            alignment="leading"
            padding={14}
            frame={{ maxWidth: "infinity", alignment: "leading" }}
            background={<RoundedRectangle fill="#FFFFFF" cornerRadius={16} />}
          >
            <Text font={11} fontWeight="semibold" foregroundStyle="#6E7480" kerning={0.5}>
              AUFGABE & STATUS
            </Text>

            <VStack padding={10} background={<RoundedRectangle fill="#F3F5FA" cornerRadius={10} />}>
              <TextField
                title="Aufgabe"
                prompt="Aufgabentext"
                value={title}
                onChanged={setTitle}
              />
            </VStack>

            <HStack spacing={8}>
              <Button
                buttonStyle="borderless"
                action={() => {
                  HapticFeedback.selection()
                  setPinnedToday(!pinnedToday)
                }}
              >
                <HStack
                  spacing={5}
                  alignment="center"
                  padding={{ horizontal: 11, vertical: 7 }}
                  background={<Capsule fill={pinnedToday ? "#FDF1D2" : "#F1F3F8"} />}
                >
                  <Image
                    systemName={pinnedToday ? "sun.max.fill" : "sun.max"}
                    font={12}
                    foregroundStyle={pinnedToday ? "#C98A14" : "#6E7480"}
                  />
                  <Text
                    font={12}
                    fontWeight="semibold"
                    foregroundStyle={pinnedToday ? "#9C6908" : "#5A6270"}
                  >
                    {pinnedToday ? "Heute gepinnt" : "Auf Heute pinnen"}
                  </Text>
                </HStack>
              </Button>

              <Button
                buttonStyle="borderless"
                action={() => {
                  HapticFeedback.selection()
                  setDone(!done)
                }}
              >
                <HStack
                  spacing={5}
                  alignment="center"
                  padding={{ horizontal: 11, vertical: 7 }}
                  background={<Capsule fill={done ? "#DEF3E7" : "#F1F3F8"} />}
                >
                  <Text
                    font={12}
                    fontWeight="semibold"
                    foregroundStyle={done ? "#2E9A62" : "#5A6270"}
                  >
                    {done ? "Erledigt ✓" : "Offen ○"}
                  </Text>
                </HStack>
              </Button>
            </HStack>
          </VStack>

          {/* Deadline */}
          <VStack
            spacing={10}
            alignment="leading"
            padding={14}
            frame={{ maxWidth: "infinity", alignment: "leading" }}
            background={<RoundedRectangle fill="#FFFFFF" cornerRadius={16} />}
          >
            <Text font={11} fontWeight="semibold" foregroundStyle="#6E7480" kerning={0.5}>
              DEADLINE (OPTIONAL)
            </Text>

            <ScrollView axes="horizontal" scrollIndicator="never">
              <HStack spacing={6}>
                {(
                  [
                    { label: "Ohne", val: "" },
                    { label: "Heute", val: berlinIsoDate(now) },
                    { label: "Morgen", val: addDaysIso(now, 1) },
                    { label: "+3 Tage", val: addDaysIso(now, 3) },
                    { label: "+7 Tage", val: addDaysIso(now, 7) },
                    { label: "+14 Tage", val: addDaysIso(now, 14) },
                  ] as const
                ).map((preset) => {
                  const active = deadlineText.trim() === preset.val
                  return (
                    <Button
                      buttonStyle="borderless"
                      action={() => {
                        HapticFeedback.selection()
                        setDeadlineText(preset.val)
                      }}
                    >
                      <Text
                        font={11}
                        fontWeight={active ? "bold" : "semibold"}
                        foregroundStyle={active ? "#FFFFFF" : "#5A6270"}
                        padding={{ horizontal: 10, vertical: 5 }}
                        background={<Capsule fill={active ? "#4D74FF" : "#F1F3F8"} />}
                      >
                        {preset.label}
                      </Text>
                    </Button>
                  )
                })}
              </HStack>
            </ScrollView>

            <HStack spacing={8} alignment="center">
              <VStack
                padding={10}
                frame={{ maxWidth: "infinity" }}
                background={<RoundedRectangle fill="#F3F5FA" cornerRadius={10} />}
              >
                <TextField
                  title="Datum"
                  prompt="JJJJ-MM-TT (leer = ohne Deadline)"
                  value={deadlineText}
                  onChanged={setDeadlineText}
                />
              </VStack>

              <Button
                buttonStyle="borderless"
                action={() => {
                  HapticFeedback.selection()
                  setDeadlineText(shiftIsoDate(deadlineText || berlinIsoDate(now), -1))
                }}
              >
                <Text
                  font={12}
                  fontWeight="bold"
                  foregroundStyle="#5A6270"
                  padding={{ horizontal: 9, vertical: 9 }}
                  background={<RoundedRectangle fill="#F1F3F8" cornerRadius={9} />}
                >
                  −1T
                </Text>
              </Button>

              <Button
                buttonStyle="borderless"
                action={() => {
                  HapticFeedback.selection()
                  setDeadlineText(shiftIsoDate(deadlineText || berlinIsoDate(now), 1))
                }}
              >
                <Text
                  font={12}
                  fontWeight="bold"
                  foregroundStyle="#5A6270"
                  padding={{ horizontal: 9, vertical: 9 }}
                  background={<RoundedRectangle fill="#F1F3F8" cornerRadius={9} />}
                >
                  +1T
                </Text>
              </Button>
            </HStack>
          </VStack>

          {/* Priority & Category */}
          <VStack
            spacing={10}
            alignment="leading"
            padding={14}
            frame={{ maxWidth: "infinity", alignment: "leading" }}
            background={<RoundedRectangle fill="#FFFFFF" cornerRadius={16} />}
          >
            <Text font={11} fontWeight="semibold" foregroundStyle="#6E7480" kerning={0.5}>
              PRIORITÄT & KATEGORIE
            </Text>

            <HStack spacing={6}>
              {PRIORITIES.map((p) => {
                const active = priority === p.key
                return (
                  <Button
                    buttonStyle="borderless"
                    action={() => {
                      HapticFeedback.selection()
                      setPriority(p.key)
                    }}
                  >
                    <Text
                      font={12}
                      fontWeight={active ? "bold" : "medium"}
                      foregroundStyle={active ? "#1F2328" : "#6E7480"}
                      padding={{ horizontal: 10, vertical: 6 }}
                      background={<Capsule fill={active ? "#FDF1D2" : "#F1F3F8"} />}
                    >
                      {p.label}
                    </Text>
                  </Button>
                )
              })}
            </HStack>

            <ScrollView axes="horizontal" scrollIndicator="never">
              <HStack spacing={6}>
                <Button
                  buttonStyle="borderless"
                  action={() => {
                    HapticFeedback.selection()
                    setCategory("")
                  }}
                >
                  <Text
                    font={12}
                    fontWeight={category === "" ? "bold" : "medium"}
                    foregroundStyle={category === "" ? "#3B63F5" : "#6E7480"}
                    padding={{ horizontal: 10, vertical: 6 }}
                    background={<Capsule fill={category === "" ? "#E8EEFF" : "#F1F3F8"} />}
                  >
                    Keine
                  </Text>
                </Button>
                {categoryChoices.map((cat) => {
                  const active = category === cat
                  return (
                    <Button
                      buttonStyle="borderless"
                      action={() => {
                        HapticFeedback.selection()
                        setCategory(cat)
                      }}
                    >
                      <Text
                        font={12}
                        fontWeight={active ? "bold" : "medium"}
                        foregroundStyle={active ? "#3B63F5" : "#6E7480"}
                        padding={{ horizontal: 10, vertical: 6 }}
                        background={<Capsule fill={active ? "#E8EEFF" : "#F1F3F8"} />}
                      >
                        {cat}
                      </Text>
                    </Button>
                  )
                })}
              </HStack>
            </ScrollView>
          </VStack>

          {/* Primary Save & Delete Actions */}
          <VStack spacing={10} padding={{ top: 4 }}>
            <Button
              buttonStyle="borderless"
              action={() => {
                if (!saving) void submitSave()
              }}
            >
              <HStack
                spacing={6}
                alignment="center"
                padding={{ vertical: 13 }}
                frame={{ maxWidth: "infinity" }}
                background={<RoundedRectangle fill="#4D74FF" cornerRadius={14} />}
              >
                <Spacer />
                <Image systemName="checkmark.circle.fill" font={15} foregroundStyle="#FFFFFF" />
                <Text font={14} fontWeight="bold" foregroundStyle="#FFFFFF">
                  {saving ? "Speichere in Notion …" : "Änderungen speichern"}
                </Text>
                <Spacer />
              </HStack>
            </Button>

            <Button
              buttonStyle="borderless"
              action={() => {
                if (!saving) void confirmDelete()
              }}
            >
              <HStack
                spacing={6}
                alignment="center"
                padding={{ vertical: 11 }}
                frame={{ maxWidth: "infinity" }}
                background={<RoundedRectangle fill="#FDE8E1" cornerRadius={12} />}
              >
                <Spacer />
                <Image systemName="trash" font={13} foregroundStyle="#D94830" />
                <Text font={13} fontWeight="semibold" foregroundStyle="#D94830">
                  Aufgabe löschen
                </Text>
                <Spacer />
              </HStack>
            </Button>
          </VStack>
        </VStack>
      </ScrollView>
    </NavigationStack>
  )
}

function SetupConnectionView({
  existingToken,
  existingConfig,
  canCancel,
  onCancel,
  onClose,
  onConnected,
}: {
  existingToken: string | null
  existingConfig: TodoDbConfig | null
  canCancel: boolean
  onCancel: () => void
  onClose: () => void
  onConnected: (token: string, cfg: TodoDbConfig) => Promise<void>
}) {
  const [tokenInput, setTokenInput] = useState<string>(existingToken || "")
  const [pageInput, setPageInput] = useState<string>("")
  const [manualDsId, setManualDsId] = useState<string>(existingConfig?.dataSourceId || "")
  const [busyMsg, setBusyMsg] = useState<string | null>(null)
  const [errMsg, setErrMsg] = useState<string | null>(null)

  async function runAutoConnect() {
    const cleanToken = tokenInput.trim().replace(/^Bearer\s+/i, "").trim()
    if (!cleanToken || /\s/.test(cleanToken)) {
      setErrMsg("Bitte zuerst deinen Notion-Token (mit Lese- & Schreibrechten) eingeben.")
      return
    }
    setErrMsg(null)
    setBusyMsg("Prüfe, ob „Aufgaben“ bereits in Notion existiert …")

    try {
      const existing = await findExistingTodoDatabase(cleanToken)
      if (existing) {
        saveToken(cleanToken)
        saveDbConfig(existing)
        setBusyMsg(null)
        await onConnected(cleanToken, existing)
        await Dialog.alert({
          title: "Vorhandene Aufgaben-DB verbunden ✓",
          message:
            "Deine bestehende „Aufgaben“-Datenbank in Notion wurde erkannt und direkt verknüpft (nichts doppelt erstellt).",
        })
        return
      }

      setBusyMsg("Suche Notion-Zielseite neben deinen bestehenden Tabellen …")
      let targetPageId = pageInput.trim() ? extractNotionId(pageInput) : null
      if (!targetPageId) {
        targetPageId = await discoverParentPageId(cleanToken)
      }
      if (!targetPageId) {
        setBusyMsg(null)
        setErrMsg(
          "Keine freigegebene Zielseite gefunden. Kopiere bitte den Link einer Notion-Seite (die mit deiner Integration geteilt ist) in das optionale Feld „Zielseite“."
        )
        return
      }

      setBusyMsg("Erstelle „Aufgaben“-Datenbank in Notion …")
      saveToken(cleanToken)
      const createdCfg = await autoCreateAndSeedTodoDatabase(cleanToken, targetPageId)
      setBusyMsg(null)
      await onConnected(cleanToken, createdCfg)
      await Dialog.alert({
        title: "Aufgaben-Datenbank eingerichtet ✓",
        message:
          "„Aufgaben“ wurde in Notion angelegt. Dein KI-Agent kann dort jetzt direkt Aufgaben mit optionaler Deadline oder „Heute“-Haken eintragen!",
      })
    } catch (e: any) {
      setBusyMsg(null)
      setErrMsg(e?.message || String(e))
    }
  }

  async function saveManualId() {
    const cleanToken = tokenInput.trim().replace(/^Bearer\s+/i, "").trim()
    const dsId = extractNotionId(manualDsId)
    if (!cleanToken || !dsId) {
      setErrMsg("Bitte Token und gültige Data-Source-ID angeben.")
      return
    }
    saveToken(cleanToken)
    const cfg: TodoDbConfig = { dataSourceId: dsId }
    saveDbConfig(cfg)
    await onConnected(cleanToken, cfg)
  }

  return (
    <NavigationStack>
      <ScrollView>
        <VStack
          spacing={14}
          padding={16}
          alignment="leading"
          background="#F5F6FA"
          navigationTitle="Notion-Todos Einrichten"
          navigationBarTitleDisplayMode="inline"
        >
          <VStack
            spacing={10}
            alignment="leading"
            padding={16}
            frame={{ maxWidth: "infinity", alignment: "leading" }}
            background={<RoundedRectangle fill="#FFFFFF" cornerRadius={16} />}
          >
            <Text font={15} fontWeight="bold" foregroundStyle="#1F2328">
              1-Klick Notion-Setup (mit Duplikat-Schutz)
            </Text>
            <Text font={12} foregroundStyle="#6E7480">
              {existingToken
                ? "Dein Notion-Token wurde bereits automatisch aus deinem Keychain übernommen! Ein Tap unten verbindet eine vorhandene „Aufgaben“-Tabelle oder legt sie einmalig sauber an."
                : "Prüft zuerst, ob „Aufgaben“ bereits in Notion existiert. Nur falls sie noch fehlt, wird sie neben deinen bestehenden Tabellen angelegt."}
            </Text>

            <VStack padding={10} background={<RoundedRectangle fill="#F3F5FA" cornerRadius={10} />}>
              <SecureField
                title="Notion-Token"
                prompt="ntn_... oder secret_..."
                value={tokenInput}
                onChanged={setTokenInput}
              />
            </VStack>

            <VStack padding={10} background={<RoundedRectangle fill="#F3F5FA" cornerRadius={10} />}>
              <TextField
                title="Zielseite (optional)"
                prompt="Optional: Notion-Seitenlink (sonst automatisch)"
                value={pageInput}
                onChanged={setPageInput}
              />
            </VStack>

            {errMsg ? (
              <Text font={12} foregroundStyle="#E56A43">
                {errMsg}
              </Text>
            ) : null}

            {busyMsg ? (
              <Text font={12} fontWeight="semibold" foregroundStyle="#3B63F5">
                {busyMsg}
              </Text>
            ) : null}

            <Button
              buttonStyle="borderless"
              action={() => {
                if (!busyMsg) void runAutoConnect()
              }}
            >
              <HStack
                spacing={6}
                alignment="center"
                padding={{ vertical: 13 }}
                frame={{ maxWidth: "infinity" }}
                background={<RoundedRectangle fill="#4D74FF" cornerRadius={12} />}
              >
                <Spacer />
                <Image systemName="wand.and.stars" font={14} foregroundStyle="#FFFFFF" />
                <Text font={14} fontWeight="bold" foregroundStyle="#FFFFFF">
                  {busyMsg ? "Verbinde …" : "Mit Notion verbinden"}
                </Text>
                <Spacer />
              </HStack>
            </Button>
          </VStack>

          <VStack
            spacing={8}
            alignment="leading"
            padding={16}
            frame={{ maxWidth: "infinity", alignment: "leading" }}
            background={<RoundedRectangle fill="#FFFFFF" cornerRadius={16} />}
          >
            <Text font={13} fontWeight="bold" foregroundStyle="#6E7480">
              Manuelle Data-Source-ID (optional)
            </Text>
            <VStack padding={9} background={<RoundedRectangle fill="#F3F5FA" cornerRadius={8} />}>
              <TextField
                title="Aufgaben ID"
                prompt="Aufgaben data_source_id"
                value={manualDsId}
                onChanged={setManualDsId}
              />
            </VStack>
            <Button buttonStyle="borderless" action={() => void saveManualId()}>
              <Text font={13} fontWeight="semibold" foregroundStyle="#3B63F5" padding={{ vertical: 4 }}>
                Manuelle ID speichern
              </Text>
            </Button>
          </VStack>

          <HStack>
            {canCancel ? (
              <Button buttonStyle="borderless" action={onCancel}>
                <Text font={14} fontWeight="medium" foregroundStyle="#6E7480">
                  Abbrechen
                </Text>
              </Button>
            ) : null}
            <Spacer />
            <Button buttonStyle="borderless" action={onClose}>
              <Text font={14} fontWeight="medium" foregroundStyle="#6E7480">
                Schließen
              </Text>
            </Button>
          </HStack>
        </VStack>
      </ScrollView>
    </NavigationStack>
  )
}

async function main() {
  try {
    await Navigation.present({
      element: <TodosAppRoot />,
    })
  } catch (e) {
    console.error(e)
    await console.present()
  }
  Script.exit()
}

void main()
