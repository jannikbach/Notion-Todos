import {
  Button,
  Capsule,
  HStack,
  Image,
  RoundedRectangle,
  Script,
  Spacer,
  Text,
  Toggle,
  VStack,
  Widget,
  ZStack,
} from "scripting"
import { TodoActionIntent } from "./app_intents"
import {
  CachedTodoSnapshot,
  clockFmt,
  computeTodoViews,
  DeadlineBadgeKind,
  EnrichedTodoItem,
  ensureTodoDbConfig,
  fullDateFmt,
  getLastActionError,
  getSavedToken,
  getUIState,
  loadTodoSnapshot,
  shortDateFmt,
  TodoPriority,
  TodoTab,
  TodoWidgetUIState,
  weekdayShortFromUtc,
} from "./notion"

type HexColor = `#${string}`

const BG: HexColor = "#FFFFFF"
const TEXT: HexColor = "#1F2328"
const DONE_TEXT: HexColor = "#2E6A4B"
const MUTED: HexColor = "#6E7480"
const SUBTLE: HexColor = "#8E95A2"
const WARN_RED: HexColor = "#D94830"

const BADGE_STYLES: Record<DeadlineBadgeKind, { bg: HexColor; fg: HexColor }> = {
  overdue: { bg: "#FCDCD2", fg: "#D94830" },
  today: { bg: "#FDF1D2", fg: "#C98A14" },
  tomorrow: { bg: "#E8EEFF", fg: "#3B63F5" },
  upcoming: { bg: "#EEF1F8", fg: "#5A6475" },
  pinned: { bg: "#FDF1D2", fg: "#C98A14" },
  none: { bg: "#EEF1F8", fg: "#6E7480" },
}

const PRIO_COLORS: Record<Exclude<TodoPriority, "">, HexColor> = {
  Hoch: "#E56A43",
  Mittel: "#D1921B",
  Niedrig: "#4D74FF",
}

const TAB_DEFS: { key: TodoTab; label: string; shortLabel: string }[] = [
  { key: "today", label: "Heute", shortLabel: "Heute" },
  { key: "week", label: "Woche", shortLabel: "7T" },
  { key: "open", label: "Offen", shortLabel: "Offen" },
  { key: "done", label: "Erledigt", shortLabel: "✓" },
]

function resolveParamTab(paramRaw: string): TodoTab | null {
  const p = (paramRaw || "").trim().toLowerCase()
  if (!p) return null
  if (p === "heute" || p === "today") return "today"
  if (p === "woche" || p === "week" || p === "7t") return "week"
  if (p === "offen" || p === "open" || p === "backlog" || p === "später") return "open"
  if (p === "erledigt" || p === "done") return "done"
  return null
}

function SetupHintWidget({ message }: { message: string }) {
  return (
    <VStack
      alignment="leading"
      spacing={8}
      padding={16}
      frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "leading" }}
      widgetBackground={BG}
    >
      <HStack spacing={6} alignment="center">
        <Image systemName="checklist" font={15} foregroundStyle="#4D74FF" />
        <Text font={15} fontWeight="bold" foregroundStyle={TEXT}>
          Notion-Todos
        </Text>
      </HStack>
      <Text font={12} foregroundStyle={MUTED} lineLimit={5}>
        {message}
      </Text>
    </VStack>
  )
}

function InteractiveTodoRow({
  item,
  contextTab,
  innerW,
  rowH,
  showCategory,
  allowPinButton,
}: {
  item: EnrichedTodoItem
  contextTab: TodoTab
  innerW: number
  rowH: number
  showCategory: boolean
  allowPinButton: boolean
}) {
  const isOverdue = !item.done && item.dayDiff !== null && item.dayDiff < 0
  const rowBg: HexColor = item.done ? "#EEF9F3" : isOverdue ? "#FEF4F1" : "#F6F7FB"
  const checkBg: HexColor = item.done ? "#D4EFE0" : isOverdue ? "#FCDCD2" : "#FFFFFF"
  const checkFg: HexColor = item.done ? "#2E9A62" : isOverdue ? "#E56A43" : "#9AA3B2"
  const titleFg: HexColor = item.done ? DONE_TEXT : TEXT

  const showPin = allowPinButton && !item.done
  const showBadge =
    item.badgeKind !== "none" &&
    item.badgeText.length > 0 &&
    !(contextTab === "today" && item.badgeKind === "pinned")
  const badgeStyle = BADGE_STYLES[item.badgeKind]
  const prioDotColor: HexColor | null =
    !item.done && item.priority ? PRIO_COLORS[item.priority] : null
  const fontSize = rowH >= 32 ? 13 : 12

  return (
    <HStack
      spacing={0}
      alignment="center"
      frame={{ width: innerW, height: rowH }}
      background={<RoundedRectangle fill={rowBg} cornerRadius={9} />}
    >
      <HStack
        spacing={6}
        alignment="center"
        padding={{ horizontal: 8 }}
        frame={{ width: innerW, height: rowH }}
      >
        {/* Main tap target: native iOS WidgetKit Toggle for instant SpringBoard press & toggle feedback */}
        <Toggle
          value={item.done}
          intent={TodoActionIntent(`toggle:${item.id}`)}
          toggleStyle="button"
          buttonStyle="plain"
        >
          <HStack
            spacing={7}
            alignment="center"
            frame={{ maxWidth: "infinity", height: rowH, alignment: "leading" }}
          >
            <Text
              font={11}
              fontWeight="bold"
              foregroundStyle={checkFg}
              frame={{ width: 20, height: 20, alignment: "center" }}
              background={<RoundedRectangle fill={checkBg} cornerRadius={6} />}
            >
              {item.done ? "✓" : "○"}
            </Text>

            {prioDotColor ? (
              <Capsule fill={prioDotColor} frame={{ width: 6, height: 6 }} />
            ) : null}

            <Text
              font={fontSize}
              fontWeight={item.done ? "medium" : isOverdue ? "semibold" : "medium"}
              foregroundStyle={titleFg}
              lineLimit={1}
              minScaleFactor={0.82}
            >
              {item.title}
            </Text>

            <Spacer />
          </HStack>
        </Toggle>

        {showCategory && item.category && !item.done ? (
          <Text
            font={9}
            fontWeight="semibold"
            foregroundStyle="#6E7480"
            lineLimit={1}
            padding={{ horizontal: 6, vertical: 2 }}
            background={<Capsule fill="#EAECEF" />}
          >
            {item.category}
          </Text>
        ) : null}

        {showBadge ? (
          <Text
            font={10}
            fontWeight="bold"
            foregroundStyle={item.done ? "#2E9A62" : badgeStyle.fg}
            lineLimit={1}
            monospacedDigit
            padding={{ horizontal: 6, vertical: 2 }}
            background={<Capsule fill={item.done ? "#D4EFE0" : badgeStyle.bg} />}
          >
            {item.badgeText}
          </Text>
        ) : null}

        {showPin ? (
          <Button intent={TodoActionIntent(`pin:${item.id}`)} buttonStyle="plain">
            <HStack
              alignment="center"
              frame={{ width: 22, height: 22 }}
              background={
                <RoundedRectangle
                  fill={item.pinnedToday ? "#FDF1D2" : "#FFFFFF"}
                  cornerRadius={6}
                />
              }
            >
              <Spacer />
              <Image
                systemName={item.pinnedToday ? "sun.max.fill" : "sun.max"}
                font={11}
                foregroundStyle={item.pinnedToday ? "#D1921B" : "#8E95A2"}
              />
              <Spacer />
            </HStack>
          </Button>
        ) : null}
      </HStack>
    </HStack>
  )
}

function TodoWidgetView({
  snap,
  ui,
  now,
  actionError,
}: {
  snap: CachedTodoSnapshot
  ui: TodoWidgetUIState
  now: Date
  actionError: string | null
}) {
  const family: string = Widget.family
  const size = Widget.displaySize
  const isSmall = family === "systemSmall"
  const isMedium = family === "systemMedium" || (!isSmall && (size?.height ?? 350) < 220)
  const isExtraLarge = family === "systemExtraLargePortrait" || (size?.height ?? 0) >= 460

  const ww = size?.width > 100 ? size.width : isSmall ? 158 : 338
  const wh =
    size?.height > 100
      ? size.height
      : isSmall
        ? 158
        : isMedium
          ? 158
          : isExtraLarge
            ? 554
            : 354

  const paramTab = resolveParamTab(String(Widget.parameter || ""))
  const activeTab: TodoTab = paramTab || (isSmall ? "today" : ui.activeTab)
  // Keep today's completed items visible in green by default so achievements are visible & 1-tap undo works directly
  const views = computeTodoViews(snap, ui.showCompletedInline)

  const listForTab: EnrichedTodoItem[] =
    activeTab === "today"
      ? ui.showCompletedInline
        ? [...views.todayOpen, ...views.todayCompleted]
        : views.todayOpen
      : activeTab === "week"
        ? views.weekList
        : activeTab === "open"
          ? views.openBacklogList
          : views.doneRecentList

  const padX = isSmall ? 12 : 15
  const padTop = isSmall ? 12 : isExtraLarge ? 15 : 13
  const padBot = isSmall ? 10 : 11
  const innerW = ww - padX * 2

  const showProgressBar = !isSmall && !isMedium && activeTab === "today"
  const maxRows = isSmall ? 3 : isMedium ? 3 : isExtraLarge ? 12 : 7
  const totalPages = Math.max(1, Math.ceil(listForTab.length / maxRows))
  const safePage = Math.min(totalPages - 1, Math.max(0, ui.pageByTab[activeTab] ?? 0))
  const pageItems = listForTab.slice(safePage * maxRows, (safePage + 1) * maxRows)

  const rowGap = isMedium || isSmall ? 5 : 6
  const rowH = isSmall ? 28 : isMedium ? 28 : isExtraLarge ? 33 : 32
  const showCategory = !isSmall && !isMedium

  const todayDayLabel = weekdayShortFromUtc(snap.todayUtc)
  const totalToday = views.todayTotalCount
  const doneToday = views.todayDoneCount
  const allTodayDone = totalToday > 0 && doneToday === totalToday
  const progressRatio = totalToday > 0 ? Math.min(1, doneToday / totalToday) : 1
  const fillW = Math.round(innerW * progressRatio)
  const stamp = isSmall ? clockFmt.format(now) : `${clockFmt.format(now)} · ${fullDateFmt.format(now)}`

  // On 4x6 (ExtraLargePortrait) "Heute" tab: if today's list leaves room, show upcoming deadlines & backlog preview below!
  const upcomingAndBacklogPreview: EnrichedTodoItem[] = []
  if (isExtraLarge && activeTab === "today" && totalPages === 1 && pageItems.length <= 8) {
    const todayIds = new Set(pageItems.map((i) => i.id))
    const candidates = [
      ...views.weekList.filter((i) => !i.done && !todayIds.has(i.id)),
      ...views.openBacklogList.filter((i) => !i.done && !todayIds.has(i.id)),
    ]
    const maxSecondaryRows = Math.max(0, Math.min(5, 10 - Math.max(1, pageItems.length)))
    for (const c of candidates.slice(0, maxSecondaryRows)) {
      upcomingAndBacklogPreview.push(c)
    }
  }

  // 2x2 Small Widget ("Heute" Focus Mini Card)
  if (isSmall) {
    return (
      <VStack
        alignment="leading"
        spacing={5}
        padding={{ top: padTop, bottom: padBot, leading: padX, trailing: padX }}
        frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" }}
        widgetBackground={BG}
      >
        <HStack alignment="center">
          <Text font={10} fontWeight="bold" foregroundStyle="#3B63F5" kerning={0.4}>
            {`HEUTE · ${todayDayLabel.toUpperCase()}`}
          </Text>
          <Spacer />
          <Text
            font={11}
            fontWeight="bold"
            foregroundStyle={allTodayDone ? "#2E9A62" : MUTED}
            monospacedDigit
          >
            {`${doneToday}/${totalToday}`}
          </Text>
        </HStack>

        {actionError ? (
          <Text
            font={9}
            fontWeight="semibold"
            foregroundStyle={WARN_RED}
            lineLimit={2}
            minScaleFactor={0.75}
          >
            {actionError}
          </Text>
        ) : null}

        {pageItems.length === 0 ? (
          <VStack alignment="center" frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
            <Spacer />
            <Text font={12} fontWeight="semibold" foregroundStyle="#2E9A62">
              Alles erledigt ✓
            </Text>
            <Spacer />
          </VStack>
        ) : (
          <VStack spacing={rowGap} alignment="leading">
            {pageItems.map((item) => (
              <InteractiveTodoRow
                item={item}
                contextTab="today"
                innerW={innerW}
                rowH={rowH}
                showCategory={false}
                allowPinButton={false}
              />
            ))}
          </VStack>
        )}

        <Spacer />
        <HStack alignment="center">
          <Button intent={TodoActionIntent("refresh")} buttonStyle="plain">
            <Text font={9} foregroundStyle={SUBTLE} monospacedDigit>
              {`↻ ${stamp}`}
            </Text>
          </Button>
          <Spacer />
          {listForTab.length > maxRows ? (
            <Text font={9} fontWeight="semibold" foregroundStyle={SUBTLE}>
              {`+${listForTab.length - maxRows}`}
            </Text>
          ) : null}
        </HStack>
      </VStack>
    )
  }

  const emptyMessage =
    activeTab === "today"
      ? "Für heute stehen keine Aufgaben an ✓"
      : activeTab === "week"
        ? "Keine Deadlines in den nächsten 7 Tagen ✓"
        : activeTab === "open"
          ? "Backlog ohne Deadline ist leer ✓"
          : "Noch keine kürzlich erledigten Aufgaben."

  return (
    <VStack
      alignment="leading"
      spacing={0}
      padding={{ top: padTop, bottom: padBot, leading: padX, trailing: padX }}
      frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" }}
      widgetBackground={BG}
    >
      {/* HEADER: Interactive Tab Pills + Compact Progress Counter on Medium */}
      <HStack spacing={5} alignment="center">
        {TAB_DEFS.map((t) => {
          const isActive = activeTab === t.key
          const count = views.countsByTab[t.key]
          const tabText =
            t.key === "done"
              ? isMedium
                ? "✓"
                : `✓ ${count}`
              : isMedium
                ? `${t.shortLabel}${count > 0 ? ` ${count}` : ""}`
                : `${t.label}${count > 0 ? ` · ${count}` : ""}`

          return (
            <Button intent={TodoActionIntent(`tab:${t.key}`)} buttonStyle="plain">
              <Text
                font={11}
                fontWeight={isActive ? "bold" : "semibold"}
                foregroundStyle={isActive ? "#FFFFFF" : "#5A6270"}
                lineLimit={1}
                minScaleFactor={0.8}
                monospacedDigit
                padding={{ horizontal: isMedium ? 8 : 10, vertical: 4 }}
                background={<Capsule fill={isActive ? "#4D74FF" : "#F1F3F8"} />}
              >
                {tabText}
              </Text>
            </Button>
          )
        })}

        <Spacer />

        {isMedium && totalToday > 0 ? (
          <Text
            font={11}
            fontWeight="bold"
            foregroundStyle={allTodayDone ? "#2E9A62" : MUTED}
            monospacedDigit
          >
            {`${doneToday}/${totalToday} ✓`}
          </Text>
        ) : null}
      </HStack>

      {actionError ? (
        <HStack
          spacing={5}
          alignment="center"
          padding={{ horizontal: 8, vertical: 4 }}
          frame={{ width: innerW, alignment: "leading" }}
          background={<RoundedRectangle fill="#FDE8E1" cornerRadius={7} />}
        >
          <Image systemName="exclamationmark.triangle.fill" font={10} foregroundStyle={WARN_RED} />
          <Text
            font={10}
            fontWeight="semibold"
            foregroundStyle={WARN_RED}
            lineLimit={1}
            minScaleFactor={0.75}
          >
            {actionError}
          </Text>
        </HStack>
      ) : null}

      {/* MACROFACTOR PROGRESS BAR (4x4 Large & 4x6 ExtraLarge "Heute" Tab) */}
      {showProgressBar ? (
        <VStack spacing={6} alignment="leading" padding={{ top: 10 }}>
          <HStack alignment="center">
            <Text font={10} fontWeight="semibold" foregroundStyle={MUTED} kerning={0.45}>
              {`HEUTE · ${todayDayLabel.toUpperCase()}, ${shortDateFmt.format(now)}`}
            </Text>
            <Spacer />
            <Text
              font={13}
              fontWeight="bold"
              foregroundStyle={allTodayDone ? "#2E9A62" : TEXT}
              monospacedDigit
            >
              {`${doneToday} / ${totalToday}`}
            </Text>
          </HStack>

          <ZStack alignment="leading" frame={{ width: innerW, height: 8 }}>
            <Capsule
              fill={allTodayDone ? "#BDE0CC" : "#C9D4FF"}
              frame={{ width: innerW, height: 8 }}
            />
            {fillW > 0 ? (
              <Capsule
                fill={allTodayDone ? "#44A971" : "#4D74FF"}
                frame={{ width: Math.max(8, fillW), height: 8 }}
              />
            ) : null}
          </ZStack>
        </VStack>
      ) : null}

      {/* PRIMARY TASK LIST */}
      <VStack spacing={rowGap} alignment="leading" padding={{ top: showProgressBar ? 10 : 8 }}>
        {pageItems.length === 0 ? (
          <HStack
            frame={{
              width: innerW,
              height: isMedium ? 54 : Math.min(72, Math.max(40, wh * 0.16)),
              alignment: "center",
            }}
          >
            <Spacer />
            <Text
              font={12}
              fontWeight="semibold"
              foregroundStyle={activeTab === "done" ? MUTED : "#2E9A62"}
              padding={{ horizontal: 14, vertical: 8 }}
              background={
                <RoundedRectangle
                  fill={activeTab === "done" ? "#F3F5FA" : "#EEF9F3"}
                  cornerRadius={10}
                />
              }
            >
              {emptyMessage}
            </Text>
            <Spacer />
          </HStack>
        ) : (
          pageItems.map((item) => (
            <InteractiveTodoRow
              item={item}
              contextTab={activeTab}
              innerW={innerW}
              rowH={rowH}
              showCategory={showCategory}
              allowPinButton={activeTab === "open"}
            />
          ))
        )}
      </VStack>

      {/* EXTRA-LARGE (4x6) LOWER PREVIEW: Upcoming Deadlines & Open Backlog with 1-Tap Pin (☀︎) */}
      {upcomingAndBacklogPreview.length > 0 ? (
        <VStack spacing={rowGap} alignment="leading" padding={{ top: 14 }}>
          <HStack alignment="center">
            <Text font={10} fontWeight="semibold" foregroundStyle={MUTED} kerning={0.45}>
              DEMNÄCHST & OFFEN
            </Text>
            <Spacer />
            <Text font={9} foregroundStyle={SUBTLE}>
              ☀︎ = auf Heute ziehen
            </Text>
          </HStack>
          {upcomingAndBacklogPreview.map((item) => (
            <InteractiveTodoRow
              item={item}
              contextTab="open"
              innerW={innerW}
              rowH={31}
              showCategory={true}
              allowPinButton={true}
            />
          ))}
        </VStack>
      ) : null}

      <Spacer />

      {/* FOOTER: Timestamp + Error Banner + Pagination */}
      <HStack alignment="center" spacing={6}>
        <Button intent={TodoActionIntent("refresh")} buttonStyle="plain">
          <HStack spacing={3} alignment="center">
            <Image systemName="arrow.clockwise" font={9} foregroundStyle={SUBTLE} />
            <Text font={10} foregroundStyle={SUBTLE} lineLimit={1} monospacedDigit>
              {stamp}
            </Text>
          </HStack>
        </Button>

        <Spacer />

        {actionError ? (
          <HStack spacing={3} alignment="center">
            <Image systemName="exclamationmark.triangle.fill" font={9} foregroundStyle={WARN_RED} />
            <Text
              font={9}
              fontWeight="semibold"
              foregroundStyle={WARN_RED}
              lineLimit={1}
              minScaleFactor={0.7}
            >
              {actionError}
            </Text>
          </HStack>
        ) : totalPages > 1 ? (
          <HStack spacing={4} alignment="center">
            <Button intent={TodoActionIntent("page:prev")} buttonStyle="plain">
              <Text
                font={10}
                fontWeight="bold"
                foregroundStyle={safePage > 0 ? "#4D74FF" : "#C5CBD8"}
                frame={{ width: 18, height: 16, alignment: "center" }}
                background={<RoundedRectangle fill="#F1F3F8" cornerRadius={4} />}
              >
                ‹
              </Text>
            </Button>
            <Text font={10} fontWeight="semibold" foregroundStyle={MUTED} monospacedDigit>
              {`${safePage + 1}/${totalPages}`}
            </Text>
            <Button intent={TodoActionIntent("page:next")} buttonStyle="plain">
              <Text
                font={10}
                fontWeight="bold"
                foregroundStyle={safePage < totalPages - 1 ? "#4D74FF" : "#C5CBD8"}
                frame={{ width: 18, height: 16, alignment: "center" }}
                background={<RoundedRectangle fill="#F1F3F8" cornerRadius={4} />}
              >
                ›
              </Text>
            </Button>
          </HStack>
        ) : activeTab === "open" && pageItems.length > 0 ? (
          <Text font={9} foregroundStyle={SUBTLE}>
            ☀︎ = auf Heute ziehen
          </Text>
        ) : (
          <Text font={9} foregroundStyle={SUBTLE}>
            Tap auf ✓ = Rückgängig
          </Text>
        )}
      </HStack>
    </VStack>
  )
}

async function render() {
  const nextRefresh = new Date(Date.now() + 60 * 1000)
  try {
    const token = getSavedToken()
    if (!token) {
      Widget.present(
        <SetupHintWidget message="Öffne „Notion-Todos“ einmal in Scripting, um deinen Notion-Token & die „Aufgaben“-Datenbank zu verbinden." />,
        { policy: "after", date: nextRefresh }
      )
      return
    }

    const cfg = await ensureTodoDbConfig(token)
    if (!cfg) {
      Widget.present(
        <SetupHintWidget message="Noch keine „Aufgaben“-Tabelle verknüpft. Öffne „Notion-Todos“ einmal in Scripting für das automatische 1-Klick-Setup." />,
        { policy: "after", date: nextRefresh }
      )
      return
    }

    const now = new Date()
    const snap = await loadTodoSnapshot(token, cfg, now, true)
    const ui = getUIState()
    const actionError = getLastActionError()

    Widget.present(
      <TodoWidgetView snap={snap} ui={ui} now={now} actionError={actionError} />,
      { policy: "after", date: nextRefresh }
    )
  } catch (e: any) {
    Widget.present(
      <SetupHintWidget message={e?.message || "Notion-Todos konnte nicht geladen werden."} />,
      { policy: "after", date: nextRefresh }
    )
  } finally {
    Script.exit()
  }
}

void render()
