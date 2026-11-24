# Design System

Design system reference for the SoftSensor client app (`apps/client`).

**Stack:** Tailwind v4 (CSS-first) · shadcn/ui (radix-nova style) · next-themes · Lucide React · Geist fonts

---

## Table of Contents

1. [Foundations](#1-foundations)
2. [Color Tokens](#2-color-tokens)
3. [Typography](#3-typography)
4. [Spacing & Radius](#4-spacing--radius)
5. [Status Color System](#5-status-color-system)
6. [Workspace Tokens](#6-workspace-tokens)
7. [Components](#7-components)
8. [Patterns](#8-patterns)
9. [Dark Mode](#9-dark-mode)
10. [Custom Utilities](#10-custom-utilities)
11. [Rules & Constraints](#11-rules--constraints)
12. [Laws of UX Conventions](#12-laws-of-ux-conventions)
13. [Brand & Public Surfaces](#13-brand--public-surfaces)
14. [All Workspaces list](#14-all-workspaces-list)
15. [Admin dashboard](#15-admin-dashboard)

---

## 1. Foundations

### Source of truth

| File                             | Purpose                                         |
| -------------------------------- | ----------------------------------------------- |
| `apps/client/app/globals.css`    | CSS variables, Tailwind theme, custom utilities |
| `apps/client/components.json`    | shadcn/ui configuration                         |
| `apps/client/store/workspace.ts` | Workspace color and icon tokens                 |
| `apps/client/components/ui/`     | Generated shadcn components — do not edit       |

### Core rules

- **Tailwind v4 CSS-first** — all tokens live as CSS variables. Never hardcode hex/rgb values in className or style.
- **CSS variables for colors** — use `bg-primary`, `text-destructive`, `border-border`, etc. Never `bg-[#3b82f6]`.
- **shadcn components are immutable** — add via `npx shadcn@latest add <component>`, never edit `components/ui/` files directly.
- **`cn()` for conditional classes** — imported from `@/lib/utils`.

---

## 2. Color Theory & Tokens

Before diving into CSS variables, it is crucial to understand the design principles driving our palette. All tokens are defined in `app/globals.css` under `:root` (light) and `.dark`, and registered in `@theme inline` for native Tailwind support.

### 2.1 The Purpose of Color

Applying strict color theory within the SoftSensor app provides three main benefits:

- **Impactful visual design:** Utilizing contrasting colors to grab the user’s attention, while striking a color balance for enduring visual appeal.
- **Improved UX:** Leveraging color harmony to support user workflows, making it easier to scan content and intuitively navigate the product’s UI.
- **Better brand expression:** Showcasing our brand personality, core messaging, and mood through a calculated, deliberate palette.

### 2.2 The Color Wheel Foundations

Our semantic system and status colors respect the fundamental relationships defined by the traditional color wheel:

- **Primary colors (RYB):** Red, yellow, and blue. When combined, these serve as the base for all other colors in the UI.
- **Secondary colors:** Orange, green, and violet. Formed by mixing two primary colors (e.g., red + yellow = orange).
- **Tertiary colors:** Red-orange, yellow-orange, yellow-green, blue-green, blue-violet, and red-violet. The result of mixing a primary color with a secondary color.

### 2.3 Semantic Tokens

| Token                    | Light                      | Dark                | Usage                         |
| ------------------------ | -------------------------- | ------------------- | ----------------------------- |
| `--background`           | Near-white                 | Very dark           | Page background               |
| `--foreground`           | Dark                       | Near-white          | Body text                     |
| `--card`                 | Pure white                 | Dark charcoal       | Card surfaces                 |
| `--card-foreground`      | Dark                       | Near-white          | Text on cards                 |
| `--popover`              | Pure white                 | Dark charcoal       | Popover/dropdown surfaces     |
| `--primary`              | Blue (oklch 0.55 0.18 250) | Brighter blue (0.6) | CTAs, active states, links    |
| `--primary-foreground`   | White                      | White               | Text on primary bg            |
| `--secondary`            | Light gray                 | Dark gray           | Secondary buttons, chips      |
| `--secondary-foreground` | Dark                       | Light               | Text on secondary             |
| `--muted`                | Very light gray            | Dark gray           | Subtle backgrounds, disabled  |
| `--muted-foreground`     | Medium gray                | Gray                | Placeholder, secondary labels |
| `--accent`               | Subtle gray                | Dark                | Hover highlights              |
| `--accent-foreground`    | Dark                       | Light               | Text on accent                |
| `--destructive`          | Red-orange                 | Darker red          | Errors, delete actions        |
| `--border`               | Light gray                 | Dark gray           | Borders, dividers             |
| `--input`                | Light gray                 | Dark gray           | Input backgrounds             |
| `--ring`                 | Matches primary            | Matches primary     | Focus rings                   |

### 2.4 Chart Tokens

`--chart-1` through `--chart-10`. Used for data visualizations only.

| Tokens           | Hues                             | Role                                                                                                       |
| ---------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `--chart-1`…`5`  | blue, green, amber, teal, violet | Fixed meanings in several charts (e.g. 1 = actual): do not reorder or repurpose.                           |
| `--chart-6`      | magenta                          | The current model's line when compared with a retrained one.                                               |
| `--chart-7`…`10` | copper, orchid, olive, slate     | Added for tag series. Hues kept out of the alarm-red range, inside sRGB, ≥ 3:1 on the card in both themes. |

**Tag colours (dataset wizard).** A tag's colour is not chosen per chart. `lib/tag-colors.ts` arranges the dataset's tags across the ten colours so none repeats while there are ten tags or fewer (`dwTagColorsAtom`, read through `useTagColor()`), which keeps one tag one colour across Step 2, EDA, cleaning and features. Beyond ten, a colour is reused and the repeat is drawn dashed where the chart has lines, so colour is never the only cue. A tag the wizard does not know (a derived feature, a chart outside the wizard) takes its own preferred colour from its name. New tag-series code calls `useTagColor()`, not `chartColorVar(resolveTagMeta(tag).chartIndex)`.

### 2.5 Sidebar Tokens

`--sidebar`, `--sidebar-foreground`, `--sidebar-primary`, `--sidebar-primary-foreground`, `--sidebar-accent`, `--sidebar-accent-foreground`, `--sidebar-border`, `--sidebar-ring` — mirrors semantic tokens but scoped specifically to the sidebar surface to maintain visual hierarchy.

### 2.6 Usage in Code

```tsx
// Correct — CSS variable-backed class (maintains color harmony & dark mode)
<div className="bg-card text-card-foreground border-border" />

// Wrong — hardcoded color (breaks theory and theme support)
<div className="bg-[#0f1115]" />
```

---

## 3. Typography

### Fonts

| Variable            | Font       | Format        | Usage                       |
| ------------------- | ---------- | ------------- | --------------------------- |
| `--font-geist-sans` | Geist      | Variable woff | `font-sans` — all body text |
| `--font-geist-mono` | Geist Mono | Variable woff | `font-mono` — code, numbers |

Both loaded locally from `app/fonts/`. Applied via `className` on the root `<html>` element in `app/layout.tsx`.

### Scale (Tailwind defaults, used in project)

| Class       | Size | Usage                                      |
| ----------- | ---- | ------------------------------------------ |
| `text-xs`   | 12px | Labels, badges, timestamps, secondary info |
| `text-sm`   | 14px | Body text, table cells, form fields        |
| `text-base` | 16px | Default body, card titles                  |
| `text-lg`   | 18px | Section headings                           |
| `text-2xl`  | 24px | KPI numbers, stat card values              |
| `text-3xl`  | 30px | Page titles (`h1`)                         |

### Font weight conventions

| Weight | Class           | Usage                         |
| ------ | --------------- | ----------------------------- |
| 400    | `font-normal`   | Body text                     |
| 500    | `font-medium`   | Table headers, form labels    |
| 600    | `font-semibold` | Section headings, card titles |
| 700    | `font-bold`     | Page titles, KPI numbers      |

---

## 4. Spacing & Radius

### Border radius

| Token         | Value | Class        |
| ------------- | ----- | ------------ |
| `--radius-sm` | 4px   | `rounded-sm` |
| `--radius-md` | 6px   | `rounded-md` |
| `--radius-lg` | 8px   | `rounded-lg` |
| `--radius-xl` | 12px  | `rounded-xl` |

Base `--radius: 0.5rem` (8px). Derived values via `calc()`.

### Page layout

```
p-6 md:p-8          — page padding
max-w-7xl mx-auto   — content max-width
space-y-6 / space-y-8 — section vertical rhythm
gap-4               — grid/flex gap standard
```

### Grid patterns

```
grid grid-cols-2 md:grid-cols-4 gap-4    — KPI/stat cards
grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4  — workspace cards
```

---

## 5. Status Color System

Established pattern for node/model/alert status across the app. Use these combinations consistently — do not invent new status colors.

### Node status

| Status    | Dot            | Text                                 | Icon                |
| --------- | -------------- | ------------------------------------ | ------------------- |
| `normal`  | `bg-green-500` | `text-green-700 dark:text-green-400` | CheckCircle         |
| `warning` | `bg-amber-500` | `text-amber-500`                     | AlertTriangle       |
| `alarm`   | `bg-red-500`   | `text-red-500`                       | Siren / AlertCircle |
| `offline` | `bg-zinc-500`  | `text-zinc-400`                      | Power               |

Equipment / binary **Normal** is `green-500` (dot; `#22c55e` for SVG/3D fills) with `text-green-700 dark:text-green-400` for the word — the single source is `STATUS_COLORS` (`store/status-colors.ts`), `EQUIPMENT_DOT` / `EQUIPMENT_BADGE` (`constants/status.ts`) and `BINARY_STATUS_META` (`lib/overview-status.ts`). Chosen over emerald for contrast on the deep-navy dark shell; recorded here 2026-11-18 so the table matches the code. The model badges below keep emerald.

**Scrolling side panels** (`components/scroll-more-hint.tsx`): a panel whose body can hide content below the fold on a short screen — the Overview detail panel — shows a bottom fade and a small **More below ⌄** chip while anything is hidden, and nothing once the reader reaches the end or everything fits. The chip scrolls by most of a screen (instant under reduced motion).

### Model run status (badge)

| Status         | Background          | Text               | Icon       |
| -------------- | ------------------- | ------------------ | ---------- |
| `running`      | `bg-emerald-500/15` | `text-emerald-500` | Play       |
| `error`        | `bg-red-500/15`     | `text-red-500`     | XCircle    |
| `stopped`      | `bg-zinc-500/15`    | `text-zinc-400`    | StopCircle |
| `initializing` | `bg-blue-500/15`    | `text-blue-400`    | RefreshCw  |

### Model deployment/production status (badge)

| Status    | Background          | Text               | Icon          |
| --------- | ------------------- | ------------------ | ------------- |
| `running` | `bg-emerald-500/15` | `text-emerald-500` | Activity      |
| `warning` | `bg-amber-500/15`   | `text-amber-500`   | AlertTriangle |
| `alert`   | `bg-red-500/15`     | `text-red-500`     | AlertCircle   |
| `offline` | `bg-zinc-500/15`    | `text-zinc-400`    | Power         |

### Data source health (purple)

A plant whose data source can't be reached or read is drawn **purple** on the Overview map: tower skin, badge dot and a `DatabaseZap` icon instead of the status icon (`lib/data-source-health.ts`, `DATA_ISSUE_META`). Purple wins over red/green there, because the equipment colours can't be trusted without data. It is a separate axis, never a `NodeStatus`.

| Health              | Dot              | Text                                     | Words             |
| ------------------- | ---------------- | ---------------------------------------- | ----------------- |
| `CONNECTION_FAILED` | `bg-purple-500`  | `text-purple-700 dark:text-purple-400`   | Connection failed |
| `FETCH_FAILED`      | `bg-purple-500`  | `text-purple-700 dark:text-purple-400`   | Cannot fetch data |
| `UNKNOWN`           | `bg-zinc-400`    | `text-muted-foreground`                  | Not checked yet   |
| `NOT_MONITORED`     | `bg-zinc-400`    | `text-muted-foreground`                  | Not monitored     |
| `CONNECTED`         | `bg-emerald-500` | `text-emerald-700 dark:text-emerald-400` | Connected         |

- **Which workspaces a source shows in:** the one it is shared to, **plus** the workspace of every model whose enabled schedule reads from it. A creator-private source a model runs on therefore shows — by name — in that model's workspace (the team depends on it), and a source shared to A but read by a model in B shows in both; its Teams / e-mail notices go to every such workspace. A private source nothing runs on is in no workspace and shows nowhere. Who sees a row is decided by the workspace: its owner and members, and every workspace for an admin.
- **Verdict** comes from the backend, and only for sources **a running model reads from** (an enabled inference schedule). Those get a connection check every 15 minutes (PI/SQL; REST waits for a python test route, CSV has nothing to reach), plus a "cannot fetch" when their deployed models failed their last 3 inference windows **at the fetch step** (`Materialize failed:` with no frame written; prep or scoring failures never blame the source). A source nothing runs on reads _Not monitored_: not checked, not alerted on, never purple, and the deploy preflight is what checks it before a model starts on it. A model that stops running clears its source quietly (no "back online"). A check older than three intervals counts as _Not checked yet_, never as the old answer. Never checked reads _Not checked yet_, never _Connected_. A probe does not change the source's "last used".
- **Map HUD:** a "N Data issues" row, and the overall status reads _Data issue_ in purple while any plant is purple.
- **Hover card (Overview):** 380px wide (it shrinks to fit a narrow map), 12px text, a warning not an inventory. The **Data sources** section appears **only while a source is not delivering**, and then lists **only the failing ones** (a purple "N not delivering" chip; each with its status word and, for a fetch failure, "2 models can't read from it"; 4 shown, then "+N more"), with "Click the plant for every data source". Healthy, idle (_Not monitored_) and unchecked sources never appear on a hover: the full list is in the Overview panel. Below it, **Equipment & models**: the deploy-failed banner, then Alert / Warning / Offline with each model's `failed` badge or monitoring reason; 10 rows shared across the three, counting each equipment row and each model row; at most 3 models per equipment, then "+N more models". The card ignores the pointer so it cannot scroll: it shows a fixed number of rows and ends with "+N more".
- **Overview panel** (click a workspace): the status line reads a purple **Data issue** (`DatabaseZap`) instead of green "All Systems Normal" while any source is not delivering — purple wins over red/green here as on the map; the Abnormal count stays in the Summary, which gains a "Data sources not delivering" row. A _Data sources_ section sits right under the Summary: every source of the workspace, problems first, each with its status word and detail. **Two rows show at a time** (`VISIBLE_SOURCE_ROWS`); the rest scroll inside the list (fixed-height rows so two is always the same height, scroll-snap, `overscroll-contain`, keyboard-focusable) and a line says "Showing 2 of N · scroll for more". A plain "Open data sources" link follows. "View All Alerts" shows for equipment alarms **or** data issues.
- **Sidebar:** a data issue turns the workspace's red dot on and counts in the "N Alerts" chip, like an equipment alarm.
- **Alerts page:** each failing source is a row — `Data issue` status (purple, `DatabaseZap`, not pulsing, not "Abnormal"), the source's name as the title, "Data source: Cannot fetch data — 2 models can't read from it" as the detail, the workspace as the location, and _View Details_ to the data sources page. `data` is the first status in `ALERT_STATUS_ORDER` (it sorts above Deploy Failed, because nothing below it can be trusted without data), has its own KPI card, filter entry and search hit, and counts in the sidebar's Alerts badge. Sources of a workspace the user can't list are left out.
- **View details (tags and the models behind them):** `components/data-source/data-source-impact-dialog.tsx`, one dialog for every door — the **Data Sources card** (an Info button, and the card itself, since nothing is "selected" on that page), a **data-source row** on the Overview panel (its name) and on both Alerts pages (the arrow / View Details), and a model's **Input Data tab** ("View source tags & models"). It answers "if this tag fails, which models are hit?": a header with the verdict and "18 tags · 5 running models · 2 trained on", then a table of **Tag · Running models · Trained on · Live**, most-used tag first. **Running** models fetch the tag every window (a failure hits them now — read from each enabled schedule's `fetchConfig.baseTags`); **Trained on** models came from a dataset of this source but don't run from it (hit at the next deploy or retrain). A model never counts as both. Models in a workspace the viewer is not in are **counted, never named** ("+2 models in other workspaces"); an admin sees every name. Up to 3 names per cell, then "+N more". A running model whose tag list isn't recorded is noted above the table, never guessed at. "Frozen" comes from monitoring's own column list, mapped through a live source override's column→PI-tag map so it lands on the tag the table shows.
- **Live column and the check:** before any check it shows only what monitoring already knows — a purple **Frozen in N models** chip (`ModelAlertState.frozenColumns`). **Check tags now** (PI sources only; disabled with the reason for others) reads PI's snapshot once, on demand, never on a timer, at most once per source per 30 s: **Good** (green), **Questionable** (amber), **Bad** (purple), **No reading** (grey — PI said nothing, never read as Good), plus a purple **Stale** chip when a reading hasn't updated for the longer of **60 min** and 3 × the shortest running schedule interval — PI's snapshot time only moves when a value passes exception reporting, so a steady healthy tag can sit for minutes and a tighter threshold would cry wolf. A stuck sensor is Good by PI's own flag, so the check does not stop at the flag. The result is stamped with the **absolute plant time** it ran, and the dialog is mounted only while open, so a check never survives a close and reopens looking fresh. A Bad, stale or frozen tag is a data problem, so purple and a tinted row; the dialog never uses red for a tag. **Problems first** sorts them to the top; search matches tags and model names. The tag list the check reads is the server's own, never the client's, and the access rule is wider than the card's: the creator, a member of a workspace the source is shared with, an admin, or a member of a workspace whose running model reads it (so a purple Overview row always opens). That last group sees only the tags **a model of their own workspace uses**, and a check reads only those: the wider door must not show tag names or live values that only other workspaces' models use.
- **Teams / e-mail:** an opt-in _Data sources_ group in the channel's Events picker, beside Daily summary — **Not delivering** and **Back online**. Existing channels are not switched on; a new channel doesn't start with them ticked. "Not delivering" goes out after two failed background checks about a probe interval apart (about 30 minutes), or at once when it connects but models can't read from it; "Back online" goes out when a check connects again, and only to channels that were told it went down. Each episode sends once (compare-and-swap + a delivery key fixed for the episode, safe with several backend instances). The message names the source and workspace only — no host, login or connector text — and its button opens the data sources page. These are deliveries only: not in the navbar bell, and a plant maintenance window does not silence them.
- **Workspace Alerts page** (`/workspaces/:id/alerts`): a _Data sources_ table above the equipment table (same purple status, `DatabaseZap`, detail and link), a purple "N data issues" badge in the header, and "No active alerts" only when there is neither. The sidebar's workspace dropdown "Alerts" number is equipment rows **plus** failing sources (`workspaceAlertLinkCount`), so the number always matches the page it opens.

**Purple means data, and only data:** Data Frozen, Questionable / Bad data, failed joins, and a data source that is down. _Silenced_ below is sky blue for exactly this reason: a shelved model with frozen data has to read as both.

### Silenced alerts (sky blue) — MODEL-HEALTH-V2

Sky blue (`SILENCED_STYLE` in `lib/health-status-style.ts`, `border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300`) with the `BellOff` icon means **"known and silenced"**: a shelved alert or a plant maintenance window. It is never a severity — the status dot keeps its §5 colour (red / amber / zinc) beside it. It was purple until purple became the data colour; always use the shared constant, never a literal.

- **Acknowledged** — emerald outline chip "Acknowledged by X". The problem is still red / amber; the chip only says someone owns it.
- **Shelved / Plant maintenance** — sky outline chip with `BellOff` and its end time; the Health card's ring turns sky.
- Acknowledging or silencing decides who Teams / e-mail tell. The bell no longer carries model health at all (see _Bell history_), so there is nothing to move there.

### Status badge pattern

```tsx
<Badge
  variant="outline"
  className={`gap-1 border-0 text-xs font-medium ${color}`}
>
  {icon}
  {status}
</Badge>
```

### Card ring highlight (active filter)

```tsx
className={`... ${filter === value ? 'ring-2 ring-emerald-500' : ''}`}
```

---

## 6. Workspace Tokens

Defined in `apps/client/store/workspace.ts`. Used in workspace settings and the workspace-list card.

### Colors

```ts
export const workspaceColors = [
  { id: 'blue', bg: 'bg-blue-500' },
  { id: 'violet', bg: 'bg-violet-500' },
  { id: 'emerald', bg: 'bg-emerald-500' },
  { id: 'amber', bg: 'bg-amber-500' },
  { id: 'rose', bg: 'bg-rose-500' },
  { id: 'cyan', bg: 'bg-cyan-500' },
]
```

**Lookup pattern** (use `.find()`, never bracket indexing on this array):

```ts
const accentClass =
  workspaceColors.find(c => c.id === workspace.color)?.bg ?? 'bg-blue-500'
```

### Icons

```ts
export const workspaceIcons = [
  { id: 'building', icon: Building2 },
  { id: 'box', icon: Box },
  { id: 'cpu', icon: Cpu },
  { id: 'gauge', icon: Gauge },
  { id: 'thermometer', icon: Thermometer },
  { id: 'activity', icon: Activity },
  { id: 'globe', icon: Globe },
  { id: 'shield', icon: Shield },
]
```

### Workspace card accent

The `.workspace-accent` utility applies a 3px colored top border using a CSS variable:

```css
/* globals.css */
@layer utilities {
  .workspace-accent {
    border-top: 3px solid var(--workspace-color, transparent);
  }
}
```

```tsx
<Card
  className="workspace-accent border-border bg-card"
  style={workspace.color ? ({ '--workspace-color': workspace.color } as React.CSSProperties) : undefined}
>
```

---

## 7. Components

All from shadcn/ui (`components/ui/`). Do not edit generated files.

### Available components

| Component    | File                | Notes                                |
| ------------ | ------------------- | ------------------------------------ |
| Accordion    | `accordion.tsx`     | Collapsible sections                 |
| Alert        | `alert.tsx`         | Variants: `default`, `destructive`   |
| AlertDialog  | `alert-dialog.tsx`  | Confirmation modals                  |
| Avatar       | `avatar.tsx`        | User/workspace avatars               |
| Badge        | `badge.tsx`         | Status labels, tags                  |
| Breadcrumb   | `breadcrumb.tsx`    | Navigation trail                     |
| Button       | `button.tsx`        | See variants below                   |
| Calendar     | `calendar.tsx`      | Date picking                         |
| Card         | `card.tsx`          | Primary content container            |
| Chart        | `chart.tsx`         | Recharts wrapper                     |
| Checkbox     | `checkbox.tsx`      | Boolean input                        |
| Command      | `command.tsx`       | Command palette / search (navbar ⌘K) |
| Dialog       | `dialog.tsx`        | Modal dialogs                        |
| DropdownMenu | `dropdown-menu.tsx` | Contextual menus                     |
| Input        | `input.tsx`         | Text input                           |
| Label        | `label.tsx`         | Form labels                          |
| Popover      | `popover.tsx`       | Floating panels                      |
| Progress     | `progress.tsx`      | Progress bar                         |
| RadioGroup   | `radio-group.tsx`   | Radio inputs                         |
| ScrollArea   | `scroll-area.tsx`   | Custom scrollbars                    |
| Select       | `select.tsx`        | Dropdown select                      |
| Separator    | `separator.tsx`     | Dividers                             |
| Sheet        | `sheet.tsx`         | Side panel / drawer                  |
| Sidebar      | `sidebar.tsx`       | App sidebar                          |
| Skeleton     | `skeleton.tsx`      | Loading placeholder                  |
| Slider       | `slider.tsx`        | Range input                          |
| Sonner       | `sonner.tsx`        | Toast notifications                  |
| Switch       | `switch.tsx`        | Toggle                               |
| Table        | `table.tsx`         | Data tables                          |
| Tabs         | `tabs.tsx`          | Tab navigation                       |
| Textarea     | `textarea.tsx`      | Multi-line input                     |
| Tooltip      | `tooltip.tsx`       | Hover hints                          |

### Button variants

| Variant       | When to use                                |
| ------------- | ------------------------------------------ |
| `default`     | Primary CTA — solid primary blue           |
| `outline`     | Secondary action — border, transparent bg  |
| `ghost`       | Tertiary / nav items — no border, hover bg |
| `secondary`   | Alternative CTA — muted bg                 |
| `destructive` | Delete / irreversible action               |
| `link`        | Inline text link                           |

**Sizes:** `default` (h-9) · `sm` (h-8) · `lg` (h-10) · `icon` (square, h-9) · `icon-sm` (h-8) · `icon-lg` (h-10)

Use a size, never a height override (`h-7`, `h-10` on a default button): there is no h-7. **Primary hover** darkens to `--primary-hover` (`oklch(0.48 0.18 250)` light / `oklch(0.53 0.18 250)` dark), applied to every `[data-slot=button][data-variant=default]` in `app/globals.css` — the generated Button only hovers an anchor. One primary per view: a repeated row action (Start in the models table) is `outline`, not primary. Never recolour a CTA (`bg-blue-500`); the primary is Signal Blue.

### Tab active state

Active tabs use the primary blue pattern:

```tsx
<TabsTrigger
  className="cursor-pointer gap-2 data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-sm"
>
```

### Toast (Sonner)

Import from `@/components/ui/sonner`. Use `toast.success()`, `toast.error()`, `toast.loading()`. Sonner is registered once in `components/providers/session-provider.tsx` (not `app/layout.tsx`).

Width is decided by CONTENT, not by toast type (`app/globals.css`): the toaster is capped at `min(560px, calc(100vw - 2rem))` and each toast is `fit-content` between a `--width` floor (380px, set in `sonner.tsx`) and that cap. Do not add per-type width rules — an error is not wide because it is an error, it is wide because its text is long. A multi-line message may be passed as the title; `[data-title]` is `white-space: pre-line`.

```tsx
import { toast } from 'sonner'
toast.success('Workspace created')
toast.error('Something went wrong')
```

**New-notification toasts** (`hooks/notifications/use-notifications.ts`, pure rules in `lib/notification-toast.ts`): when the bell's poll sees a new **WARNING** (`toast.warning`) or **CRITICAL** (`toast.error`) event, it pops a toast titled with the event's plain **headline** ("TS-101 is critical") and the same "why" line as the bell and an **Open** action to the model tab that explains it. INFO events (started, stopped, promoted) are bell-only. Health events (critical, warning, frozen, recovered) no longer reach the bell's feed, so in practice the toasts are the lifecycle problems: a deploy that could not start and a retrain that failed. At most 3 per poll, then one "N more new notifications" summary. Events that existed when the page loaded never toast. A section that already shows its own error inline does not also toast (see §15).

**Two notification layers.** **Layer 1 — Teams / e-mail** reaches people who are _not_ in the app: the realtime monitoring digest on every status change, single-event cards for deploy / version / retrain events, and an opt-in **Daily summary** (`DAILY_SUMMARY` event, 08:00 plant time, `NOTIFY_DAILY_SUMMARY_HOUR`): KPI facts (Watched · Alerted · Still alerting · Recovered · Reached critical), a table of the models that alerted in the last 24 h (Worst · Alerts · Now · Reason · OoR % · SD ratio · Last alert) with an **Open <model>** button each, or a one-line "all N models normal" on a quiet day. **Layer 2 — the bell** is the platform's activity (plans, workspaces, members, data sources, quotas — and, for admins, the platform-wide events) plus the model events that are not health alerts. Model health lives on the Overview, the sidebar and the model's Monitoring tab, and still goes to Teams / e-mail. Both layers use the SAME plain-English headline for a model event, worded once on the server (`apps/backend/src/lib/notification-headline.ts`): "TS-101 is critical", "… needs attention", "… improved to warning", "…: an input sensor stopped updating", "… is back to normal", "… couldn't start", "… now runs v4", "… retrained — v5 ready to review". Never the raw `warning -> alert` arrow as a headline.

**Bell history** (`navbar-notification.tsx`; model rows `notification-row.tsx`, wording `lib/notification-row.ts`, sections `lib/notification-group.ts`; platform rows `activity-notification-row.tsx`; merge and watermark `lib/bell-activity.ts`): up to three groups, top to bottom. **Account notices** (plan ending / ended) pinned, three at most. **Needs attention** holds each model's newest event when it is WARNING / CRITICAL, so it leaves the section as soon as anything newer happens to that model; in practice a deploy that could not start or a retrain that failed. **Activity** is one newest-first list of **platform events** and the model lifecycle events that wait on nobody (started, stopped, promoted, rolled back, retrained). An empty section is hidden; "Nothing new." shows only when every source is empty. A row is the **headline** after a §5 status dot (red critical / amber warning / emerald back to normal / zinc other info; the severity word stays in `sr-only`; unread rows are semibold on a tinted background), then one truncated `why · time ago` line: the cause ("Input outside training range"), or "Was alert" when there is no cause, or the alert's own detail for a discrete event. Attention rows also show the server's **hint** ("Predictions may be unreliable — check the input tags."). Clicking a row opens it in place (the menu stays open; chevron rotates; `aria-expanded`) to the hint and the rest of the alert: **Workspace, Status** (`Warning → Alert`) **and Cause** for a status change, or **Detail** for a discrete event, then **Reason** (clamped to 2 lines, full text on hover), the alert's UTC time (`22 Oct 2026 01:29 UTC · 5 min ago`) and an **Open model** link to the tab that explains it. An event from an older server falls back to `{model} · {event}`, so a row is never blank. Beside the row sit two icon items: **X** removes that one event, and **⋯** holds "Mute this model". "Clear all" in the header empties the list up to the newest event shown. Removing and clearing are per user (other members and Teams/e-mail history keep the event) and **silent**, with no toast unless they fail. Mute is a real setting change, so it stays behind ⋯ and keeps its toast.

**Platform activity** (`ActivityEvent`, written by `apps/backend/src/lib/activity.ts`; wording and links in `lib/activity-events.ts`, both read at request time from the stored names). One row per event and audience; who sees it is decided when it is READ, like the model events:

| For                                         | Events                                                                                                                 |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| The account                                 | an admin put you on a plan · you were added to a workspace · your role changed · you were removed                      |
| A workspace's members                       | its settings changed (and which) · it was deleted · a data source was shared into / out of it · its **Daily summary**  |
| Its managers (owner and non-Viewer members) | a member joined / was removed / left · it reached its model or member limit                                            |
| Admins                                      | a user signed up · a workspace was created / deleted · a user's plan is ending / ended · a workspace reached its limit |

Admins see the platform-wide rows with a small **Admin** tag. **You never see your own action** (the actor is hidden from it, and so is the person an ACCOUNT copy already told: "you were added", not also "Ada joined"). Rows carry **names only, never an e-mail**. Each is an icon for the kind of event on a **neutral tile** (status colours stay for status), the one-line headline, and "time ago"; the line is a link where there is somewhere to go (a deleted workspace has nowhere) and **X** removes it for you alone. They are written **after** the action commits and never throw, so a failed write cannot undo or fail what the user did (Save Model included). They are in-app only: no Teams / e-mail, and the plan notices keep their own e-mail. Rows age out with the model events' retention.

**One watermark.** Opening the bell marks read, and Clear all clears, up to the **newest time across both feeds** (`newestCreatedAt`), so a newer platform event is never left unread or uncleared. The badge adds model events, account notices and platform activity.

**Tag lists in a notification.** A Reason or Frozen field that names tags (a failed deploy's "PI returned no reading for any of this model's 21 feature columns", a frozen model's inputs) is stored one tag per line — `lead`, then `• TAG` lines, then any closing sentence (`lib/notification-tags.ts`; the plain text stays readable anywhere it is shown raw). Each surface draws it as a list, never a comma sentence: **Teams** keeps the sentence in the 📌 Reason / ❄️ Frozen fact and puts the tags in a titled grid below the facts (**🏷️ Tags (21)** / **❄️ Frozen tags (N)**, three columns filled top-to-bottom, one monospace block per tag; a closing sentence sits under the grid); **e-mail** draws the same three-column table (inline styles, table cells because Outlook ignores CSS columns; every tag HTML-escaped); the **bell** shows the sentence and one monospace chip per tag (scrolls past ~6 rows). The flat sentence still goes to the API error and the toast unchanged. A notification written before this has no bullet lines and renders as it did. Frozen's line is now "N tags not moving" with each tag's flat time on its own line.

**Daily summary (in-app).** At 08:00 plant time (`NOTIFY_DAILY_SUMMARY_HOUR`, the same switch and tick as the Teams / e-mail summary; < 0 turns both off) the sweep writes one `DailySummarySnapshot` per live workspace that has a running model — **quiet days included**, keyed `(workspaceId, local date)` so it is exactly-once across ticks, restarts and instances. It does **not** need a Teams / e-mail channel: workspaces without one are who it is for. Unlike a channel (its `focusModelIds`), it counts **every model with an enabled schedule in the workspace**, so the numbers can differ from the e-mail. A snapshot, not a live query: the **At 08:00** column is the model's state when it was written. The **bell** gets one WORKSPACE row (all members, owner included) **only when something alerted** — "Daily summary · Olefins Unit: 3 of 12 models alerted, 1 still open", neutral calendar icon, no toast — and it opens `/workspaces/:id/alerts?tab=summary&period=day&anchor=…` (older `?tab=daily&date=` links still open that day). The **Summary** tab (everything in the URL — period, anchor, filters, page — so any view can be shared or reloaded) shows a calendar **Day | Week | Month | Year** (a Week is Monday–Sunday): ‹ period › arrows (a Day steps between days that have a summary; longer periods one at a time, never past the data) and a picker on the period itself — Day: a **Calendar** where only days with a summary can be picked; Week: a Calendar where any day picks the week around it; Month: a 12-month grid with year arrows; Year: the years with data. Snapshots are kept **400 days** (`DAILY_SUMMARY_RETENTION_DAYS`, 0 = never delete; longer than the 90-day notification history so a Year view has its days). Week / Month / Year merge the daily snapshots per model: worst reached, alerts summed, **days alerted**, the **last status** (where it was the last morning it alerted) and a **Trend** sparkline, plus a bar chart of models alerting per day (per month for a Year) and "Data for N of M days" when days are missing. Filters: search a model, status (All · Still open · Recovered · Reached critical), a multi-pick (**models** on a workspace's page, **workspaces** on the global one), order (still open first · worst · most alerts · name), Clear filters; any change returns to page 1; 25 models a page. The KPI cards (Watched · Alerted · Still open · Recovered · Reached critical), and the same table as the e-mail: a quiet day reads **All clear**, a date with no snapshot says so. Colours follow the status rules (Frozen is purple: a data problem). No backfill: the first tick at or after 08:00 writes that day's, so a deploy or restart later in the day writes it then — the **At** column names the time it was actually written, never a fixed 08:00. A `?date=` with no snapshot (an old link, past retention) still has working arrows: they go to the nearest days that have one, and a malformed date falls back to the latest. The **global Alerts page** (`/alerts?tab=summary…`) has the same tab over every workspace the reader can see (admins: every live one): the same period bar and filters, KPI cards and chart summed across workspaces, one table per workspace that alerted (still-open first, ten workspaces a page, each with its first ten models, "N more models" and "Open in workspace", which keeps the period and filters), and the quiet ones as a single "All clear in N workspaces" line. The period bar, filters, KPIs, chart, table, pager and the Live | Summary tabs are one set of components (`components/daily-summary/`) shared by both pages; the period maths is the server's (`apps/backend/src/lib/summary-period.ts`). Send test stays on the workspace tab. **Send test** (tab header, and the empty state): builds today's summary from live data now and puts a bell row marked **Test ·** in front of the workspace's members — owner, Staff and admins only (a Viewer gets a 403 toast; a workspace with no running model, 409). It **replaces today's snapshot**, so a test before 08:00 makes the real sweep skip that workspace today. Members see their workspaces' summaries; admins are not sent every workspace's (the "only what they act on" rule); the API lets an admin read any workspace's, but the Alerts page route for a workspace they are not in is unverified.

**Workspace Activity log** (`components/workspace/workspace-activity-log.tsx`; Workspace Settings → **Activity log**, and at the foot of the admin workspace page): who did what in a workspace, newest first. It is an **audit trail, not a notification** — the bell (`ActivityEvent`) is best-effort, hides your own actions, can be dismissed and ages out in 90 days; the log (`WorkspaceLog`) is written **in the same transaction as the action** (so a successful action always has its row and a failed one never does), shows everyone's actions including your own, cannot be removed by a user, and is kept **1 year** (`WORKSPACE_LOG_RETENTION_DAYS`, 0 = never delete). Only what a **person** did: the 08:00 sweep, health probes and scheduled windows are not logged. Visible to the workspace's **owner and Staff, and admins** — it says who changed whose role, so a Viewer gets a 403 and never sees the tab; no export. What it records, by filter category: **Members** (invited, role changed Viewer → Staff, removed, left, admin-moved), **Settings** (name / description / icon / thumbnail changed, before → after; admin limit changes; notification channel created / edited / deleted — name only, never the Teams URL or recipients; the workspace deleted), **Data** (dataset created / edited / deleted / new version; data source shared into or removed from the workspace), **Models** (Save Model, edited, deleted; started / stopped; version promoted, rolled back, renamed, removed; retrain started / cancelled; backfill), **Canvas** (plant created / edited / deleted; a node added, renamed or removed — a drag or status refresh is not logged), **Alerts** (acknowledged, shelved with its end time, shelve lifted, a note written — the note's text stays on the note). A save that changed nothing leaves no row. Each row is one server-worded sentence ("Ada changed Bob's role from Viewer to Staff") with the category, the **plant time** (Bangkok) and, when there is a before → after, a ▾ that unfolds it; filters are the person, the category and a date range (every pick returns to page 1); 20 per page. Names are **snapshotted** when the row is written, so a deleted dataset or a renamed model still reads; an e-mail address is never stored or sent. A few limits: a retrain **cancel** (it stops a container) is logged right after, not in the same transaction; plant maintenance windows and uploads other than the thumbnail are not logged yet; history starts at deploy.

**Workspace quota** (`components/workspace/workspace-quota.tsx`, wording from `lib/workspace-limits.ts`; MODEL-SERVE-040): what a workspace may hold. One component, used in the Overview detail panel (folded into **Summary**: the full-width **Abnormal** status cell stays on top, then Owner and one list — Equipment as a plain `CountRow`, then Models and Members against their cap) in Workspace Settings → General Info ("Usage & Limits") and in user Settings → Workspace tab (the same card, for the selected workspace), so they never word it differently. It shows `Owner · {name}` (the owner's name only — never the e-mail, never the plan name), then a row each for Models and Members: the count against its cap (`4 / 30`, mono + tabular), a shadcn `Progress` bar, and a muted line saying where the cap comes from — "From owner's subscription" or "Set by admin". With no cap it shows the bare count, no bar, and "No limit". A full workspace says "At the limit" (or "Over the limit") in plain text — **not red or amber**, those stay reserved for workspace/plant status (§5). The cap is the admin's override on the workspace if there is one, else the owner's plan quota; the backend decides (`loadWorkspaceLimits` in `apps/backend/src/lib/workspace-limits.ts`), the client only displays it. The admin Limits card shows the plan's value as the blank-field placeholder ("Plan default: 30"). **Going over (MODEL-SERVE-041):** a full workspace stops the user before the work, not after. The model wizard's Step 1 (Location) shows the reached-note in muted text under the workspace picker and Next stays disabled; Step 6 disables Save Model / Save & Deploy with the note ("Your draft is kept"); the Models page New Model dialog disables Create. Editing a saved model is never blocked. Creating a workspace shows "Your workspaces: 1 / 1" with the plan note and disables Create in both the dialog and the onboarding form. Every note is plain muted text — not red or amber (§5) — the same style as the member-tab invite note, and the backend still refuses with a 409 if the page was stale.

---

## 8. Patterns

### Page layout

```tsx
<div className="flex flex-1 overflow-auto bg-background p-6 md:p-8">
  <div className="mx-auto w-full max-w-7xl space-y-6">
    <Breadcrumb>...</Breadcrumb>
    {/* header */}
    {/* content sections */}
  </div>
</div>
```

### Stat card (KPI)

```tsx
<Card className="cursor-pointer border-border bg-card transition-all hover:border-emerald-500/50">
  <CardContent className="p-4">
    <div className="flex items-center justify-between">
      <div>
        <p className="text-sm text-muted-foreground">Label</p>
        <p className="text-2xl font-bold text-emerald-500">{count}</p>
      </div>
      <div className="rounded-md bg-emerald-500/10 p-2 text-emerald-500">
        <Icon className="h-5 w-5" />
      </div>
    </div>
  </CardContent>
</Card>
```

### Data table

```tsx
<Card className="border-border bg-card">
  <CardHeader className="pb-3">
    <CardTitle className="text-base font-medium">Title</CardTitle>
  </CardHeader>
  <CardContent className="p-0">
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border bg-muted/30">
            <th className="px-4 py-3 text-left font-medium text-muted-foreground">
              Col
            </th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-b border-border/50 transition-colors hover:bg-muted/20">
            <td className="px-4 py-3">Value</td>
          </tr>
        </tbody>
      </table>
    </div>
  </CardContent>
</Card>
```

### Empty state

```tsx
<div className="flex flex-col items-center gap-3 py-16 text-center text-muted-foreground">
  <Icon className="h-10 w-10 opacity-30" />
  <p className="text-base font-medium">Nothing here</p>
  <p className="text-sm">Helpful next step message.</p>
</div>
```

### Section heading with action

```tsx
<div className="flex items-center justify-between">
  <h2 className="flex items-center gap-2 text-lg font-semibold text-foreground">
    <Icon className="h-5 w-5 text-primary" />
    Section Title
  </h2>
  <Button variant="ghost" size="sm" className="gap-1 text-primary">
    Action
    <ChevronRight className="h-4 w-4" />
  </Button>
</div>
```

### Date-time range over data

Any start/end window picked **inside a dataset's real time span** (validation holdouts, retrain validation windows) uses `CalendarDateTimePicker` (`components/calendar-date-time-picker.tsx`): an outline trigger showing `yyyy-MM-dd HH:mm`, opening a popover with the shadcn `Calendar` (month/year dropdowns), a `Time` input and a **Done** button.

```tsx
<CalendarDateTimePicker
  id="holdout-from" // pairs with a visible <Label htmlFor>
  label="Validation holdout start" // accessible name
  value={from} // 'yyyy-MM-ddTHH:mm' or ''
  onChange={setFrom}
  dataBounds={{ min: dataStart, max: dataEnd }} // how far the calendar pages
  allowed={{ min: floor, max: to || dataEnd }} // what can be picked
  defaultTime="00:00" // '23:59' for an end
  invalid={error !== null}
/>
```

Rules:

- **Never a native `<input type="date">` / `datetime-local` for these.** The native picker hides every month outside `min`/`max`, so a range clamped to part of the data looks like a picker that won't scroll. The calendar pages across the whole of `dataBounds` and greys out only the days outside `allowed`.
- **Always carry the time.** Servers check a window against the data's real first/last reading, so a whole-day window (00:00–23:59:59) is refused when the data starts or ends mid-day. Picking a day applies `defaultTime` (`00:00` start, `23:59` end) then clamps it into `allowed`, so two picked days are already a valid window.
- **Narrow each end by the other**: start's `allowed.max` is the chosen end, end's `allowed.min` is the chosen start.
- **Values are naive `yyyy-MM-ddTHH:mm` stamps**, compared as strings and never round-tripped through `Date` (helpers in `lib/date-stamp.ts`). Convert to ISO only at the API edge.
- **State both ranges when they differ**: `Data covers A to B.` plus `Pickable: C to D.` in `text-[11px] text-muted-foreground`; an impossible range (`min > max`) gets one `text-destructive` sentence saying why and what to do, and the triggers disable.
- The picker's `min`/`max` are guidance, not validation — the caller's own check (and the server) remain the guard, shown inline in `text-[11px] text-destructive`.

The older five-select `DateTimePicker` (`components/date-time-picker.tsx`) remains for free-form fetch ranges that are not bounded by an existing dataset.

---

## 9. Dark Mode

Implemented via `next-themes` (`ThemeProvider` at `components/providers/theme-provider.tsx`).

- Mode toggled by adding/removing `.dark` class on `<html>`
- CSS uses `@custom-variant dark (&:is(.dark *))` — no Tailwind `dark:` prefix needed for base tokens (they flip automatically via CSS variable redefinition)
- Use `dark:` Tailwind prefix only for one-off overrides not covered by the token system

```tsx
// All tokens flip automatically — no dark: prefix needed
<div className="bg-card text-card-foreground" />

// Use dark: prefix only for non-token overrides
<div className="opacity-60 dark:opacity-40" />
```

---

## 10. Custom Utilities

Defined in `app/globals.css` under `@layer utilities`.

### `.workspace-accent`

Applies a 3px top border in the workspace's assigned color via CSS custom property.

```css
.workspace-accent {
  border-top: 3px solid var(--workspace-color, transparent);
}
```

Usage: set `--workspace-color` via inline style on the element, apply `.workspace-accent` class.
Fallback to `transparent` when no color is set.

---

## 12. Laws of UX Conventions

Applied when designing navigation, status display, and information hierarchy.

| Law                 | Enforcement                                                                                                                              |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **Von Restorff**    | Errors/alerts use `text-destructive` + `TriangleAlert` icon + `animate-pulse` when active — must visually pop from surrounding nav items |
| **Serial Position** | High-urgency items (Alerts) placed 2nd in sidebar nav — early scan position                                                              |
| **Miller's Law**    | Global sidebar nav capped at 5 items — never add more                                                                                    |
| **Hick's Law**      | Context-specific sub-items (workspace Canvas/Models/Alerts) hidden until workspace is selected                                           |
| **Fitts's Law**     | Frequently accessed workspace actions reachable in ≤1 click from sidebar context zone                                                    |
| **Common Region**   | Workspace sub-items grouped in a visually bounded box, not inline with global nav                                                        |

### Active Context Zone (workspace sub-navigation)

Bordered card that appears below the workspace list when a workspace is active.

```tsx
<div className="rounded-lg border border-primary/20 bg-primary/5 p-2 space-y-0.5">
  {/* header: workspace icon + name */}
  {/* sub-items: Canvas · Models · Alerts */}
</div>
```

### App shell: sidebar + navbar

**Sidebar** (`components/layout/sidebar/`, 288px, 64px collapsed), top to bottom:

1. **Brand row** — 64px (`h-16`), the navbar's height, so the two bottom borders are one line.
2. **Search** — opens the ⌘K palette through `globalSearchOpenAtom`; the navbar renders the palette because it owns the search sources. Collapsed: icon button.
3. **Main menu** — rows `h-11 px-3.5 rounded-xl`, 4px apart (`space-y-1`) so each hover pill stands on its own; idle rows a soft `sidebar-accent` hover; the **selected row is raised** as a card (`bg-card shadow-sm ring-1 ring-sidebar-border`, `font-semibold`, first icon `text-primary`). Children hang off a `border-l` guide; the selected child is `bg-sidebar-accent font-semibold`. Alerts carries a solid red count badge (no red row tint).
4. **Admin Panel** (admins only).
5. **Workspaces section** — `border-t`, then a header: `WORKSPACES` (link to `/workspaces`), an **"N Alerts"** chip (workspaces in alarm, hidden at 0) and a create button. The list shows **4 rows** and scrolls the rest (`overflow-y-auto`), so every red dot is visible without opening anything. The row name opens the workspace (`/plants/:id`); its chevron drops down **Data Management · Alerts (equipment count) · Workspace Settings**. The open row follows the route; a chevron press overrides it for that page. "View all N workspaces" closes the section.

6. **Help & FAQ** — pinned at the bottom under the scrolling menu (always one click away however long the workspace list gets), a single row with `HelpCircle` that opens `/help?section=faq` (the Help page opens on the section the `section` query asks for; unknown or absent opens Quick Start). It is the app's only entry to Help: the account menu is Settings and Log out. Marked current anywhere under `/help`; collapsed it is an icon with the same accessible name.

The account menu (settings, log out) is the navbar's.

**Navbar** (64px): breadcrumb on the left (`lib/navbar-breadcrumb.ts`: the route's workspace name, if it names one, then the section — never an entity known only by id), system-health pill, bell and account menu on the right. Below `lg` a search icon replaces the sidebar's Search.

**Search palette** (`navbar-search.tsx`, ⌘K): a floating layer — `ring-1 ring-foreground/10` + the ambient shadow, `max-w-2xl`. Header is a full-width 48px search row (icon, input, `Esc`) over a `border-b`, not an inset pill. Groups use the Label style with the count in mono. Rows: `p-2`, background on hover only — the cmdk-selected row is painted only while ↑↓ are in use (`data-keyboard` on the Command), so the auto-selected first row stays clear; icon without a tile, name (`text-sm font-medium`) over its location (`text-xs` muted), `↵` on the selected row. Empty and loading follow the Empty-state pattern. Footer (`bg-muted/40`, `border-t`): ↑↓ Navigate · ↵ Open · Esc Close, and the result count.

### Workspace Status Dot (sidebar row)

A red dot (`bg-red-500`, with "in alarm" for screen readers) when `isWorkspaceInAlarm` (`lib/sidebar-workspaces.ts`): equipment in alarm or warning (`toBinaryStatus`), or a model that makes the workspace abnormal. No dot otherwise — the row itself is the normal state.

Collapsed sidebar: overlay dot on the workspace tile, `absolute right-1 top-1 ring-2 ring-sidebar`.

### Alert Badge (global nav + context zone)

```tsx
{
  /* nav item badge */
}
;<span className="ml-auto rounded-full bg-destructive text-destructive-foreground px-2 py-0.5 text-xs">
  {count}
</span>

{
  /* icon when alerts active */
}
;<TriangleAlert className={cn('h-4 w-4', count > 0 && 'animate-pulse')} />
```

Badge count = sum of `alarmCount` per workspace from `useAlertCount()` hook. Must match `/alerts` page row count.

---

## 11. Rules & Constraints

| Rule                                      | Detail                                                                                                                                                                                         |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No hardcoded colors                       | Use CSS variable tokens only. `bg-[#hex]` is forbidden.                                                                                                                                        |
| No `any` or `@ts-ignore`                  | Zero tolerance in TypeScript.                                                                                                                                                                  |
| No editing `components/ui/`               | Add via `npx shadcn@latest add`.                                                                                                                                                               |
| Tailwind v4 display conflict              | Never combine `lg:flex` + `lg:hidden` on one element — `lg:flex` wins. Use conditional rendering instead.                                                                                      |
| `cn()` for conditionals                   | Import from `@/lib/utils`. Don't use template literals for conditional classes.                                                                                                                |
| Inline style for dynamic colors           | When color value is runtime-dynamic, set a CSS variable via `style` and read it in a CSS class.                                                                                                |
| Array lookup with `.find()`               | When querying `workspaceColors` or `workspaceIcons` by `id`, always use `.find(c => c.id === value)` — never bracket indexing.                                                                 |
| Status color consistency                  | Use the established status color table in §5. Don't create new status color mappings.                                                                                                          |
| Server Components by default              | Only add `"use client"` when hooks or event listeners are required. Never on layouts.                                                                                                          |
| No real plant identifiers on public pages | Signed-out pages (landing, auth) show illustrative data only — mock tag names (`TEMP-01`, `FLOW-02` …), never real PI tags or model names. See §13.4.                                          |
| Theme-dependent UI after mount            | Anything that reads the theme (`useTheme`) renders its selected state only after mount (`useSyncExternalStore` guard) — the server cannot know the theme, and a mismatch is a hydration error. |

---

## 13. Brand & Public Surfaces

Added 2026-10-07 with the auth and landing redesign. Covers the logo and the pages a signed-out visitor sees. Everything here uses the tokens in §2 — no new colours.

### 13.1 Logo — `BrandMark`

`components/brand/brand-mark.tsx`. A calm predicted curve with a lab sample (diamond) on it — what the product does, drawn once. The curve follows `currentColor`; the diamond is `--primary`, cut out of the line by a thin ring in the surface colour so the two never merge.

| Prop       | Use                                                                                                                                            |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `variant`  | `line` (default, used everywhere), `framed`, `tile` (on `--primary`)                                                                           |
| `wordmark` | `true` adds "SoftSensor" (600, tracking-tight). Sidebars pass `false` and render their own label so collapse works.                            |
| `surface`  | Colour behind the mark, for the diamond's ring: `var(--card)` default, `var(--sidebar)` in sidebars, `var(--background)` on the landing header |
| `size`     | px, default 28                                                                                                                                 |

Used in: auth shell, landing header, app sidebar and admin sidebar. Don't recolour it, don't put it on a coloured tile outside the `tile` variant, and don't replace it with a Lucide icon.

### 13.2 Signal trace — `SignalTrace`

`components/auth/signal-trace.tsx` + pure maths in `lib/signal-trace.ts` (deterministic, tested). The one moving element on public pages: a soft-sensor prediction drifting left, with lab samples as diamonds (the same mark as the Actual vs Predict chart).

| Variant | Where                       | Behaviour                                                                                                                              |
| ------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `chart` | Auth trend panel            | Gridlines; hover scrubs a crosshair and reads `value · time` in mono                                                                   |
| `line`  | Landing, auth `card` layout | No grid; bends gently toward the pointer. `readout` + `model` add a fit panel; `labHover` shows lab vs predicted vs error on a diamond |

- Colours: line `--primary`, diamonds `--foreground`, grid `--border`. Never status colours.
- Landing-only options (`line`): `leadIn` (px) draws a wire from the model chip's right edge that bends into the live line; `hourly` draws the prediction dashed (`6 4`, dashes travel with the data) with a dot per "hour" — `LAB_EVERY / 6` samples apart, so every lab diamond falls on every 6th dot (lab every 6 h).
- `actual` (auth pages, both variants): a solid Actual line (`--foreground` at 75%) that passes through every lab diamond (`actualValue` in `lib/signal-trace.ts`; illustrative between samples), with the prediction dashed. The `chart` variant adds an "— Actual · - - Predicted" legend top-right on md+.
- Draws by mutating SVG attributes in a `requestAnimationFrame` loop — no React re-render per frame.
- `prefers-reduced-motion`: drawn once, no drift, no pull. Hover readouts still work (they answer the user).

### 13.3 Auth shell and form parts

`components/auth/auth-shell.tsx` wraps every auth page (login, register, reset request, set new password, change password).

- `AUTH_LAYOUT` (one constant) picks the layout for every page: `split` (current — trend panel left, form right, strip on phones) or `card` (centred card, line through its top border).
- The logo links home; the theme switcher sits top-right (§13.6).
- Title is Display (`clamp(1.5rem, 2.5vw, 2rem)`, 600, −0.02em), once per page.

| Part               | File                                    | Rule                                                                                                                                                                                         |
| ------------------ | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FormField`        | `components/auth/form-field.tsx`        | Label (`htmlFor`) + control + one-sentence error (`text-xs text-destructive`, `id={id}-error`)                                                                                               |
| `PasswordField`    | `components/auth/password-field.tsx`    | Show/hide toggle with `aria-pressed` and an accessible name                                                                                                                                  |
| `PasswordStrength` | `components/auth/password-strength.tsx` | One segment per rule, `bg-muted` → `bg-primary` + text checklist. **No amber or green** — those are plant status. Rules live in `lib/password-rules.ts` and are shared with the zod schemas. |
| `TextLink`         | `components/auth/text-link.tsx`         | Inline footer link, visible focus ring                                                                                                                                                       |

Copy: English, sentence case, buttons name the action ("Sign in", "Send reset link", "Update password"). Errors say what's wrong and how to fix it ("Use at least 8 characters."), never apologise.

### 13.4 Landing page (`/`, signed out)

- **Full screen:** `AppLayout` renders only `children` when `pathname === '/'` and the session is `unauthenticated` — no sidebar, search or system-health badge for guests. Signed-in users are unchanged.
- `components/landing/landing-hero.tsx`, `layout="tags"` (current): copy left; input tags → model → prediction line right (`components/landing/tag-feed.tsx`). `layout="line"` is the alternative (line across the lower third).
- **Story:** "Lab values, every hour." — the soft sensor predicts hourly; the lab samples every 6 hours. Keep the hero, KPI section and `lib/landing-demo.ts` constants (`DEMO_PREDICTIONS_PER_DAY`, `DEMO_LAB_MINUTES`) telling the same numbers.
- **Model chip** (`components/landing/model-node.tsx`, chosen 2026-10-08): a microchip whose four left pins are the four tags (each connector lands on its own pin; hovering a tag lights its pin and the chip border `--primary`), name badge `XGBoost v4` underneath, output via `SignalTrace leadIn` + `hourly`.
- **Sensor-vs-lab section** (`LandingHero kpis`, `components/landing/kpi-section.tsx`, chosen 2026-10-08): below the full-screen hero, reached by scrolling or the static "See how it works ⌄" cue at the hero's foot (`#landing-kpis`). A "Last 24 hours" chart (`day-timeline.tsx`: Actual solid `--foreground`/75, Prediction dashed `--primary` with a dot per hour, lab diamonds every 6 h sitting on Actual, error tick to Prediction, pulsing "now" dot) above four tiles in `grid-cols-2 md:grid-cols-4`: Predictions a day (with a live "Now" value + sparkline), Fit (R²), Typical error (RMSE), Input drift. Value weight 600, mono, no status colours. The Actual curve between lab samples is illustrative (`actualOnDay`).
- The aura lives inside the hero's `min-h-svh` box, so its rest point doesn't drift down the taller page.
- **Hero type exception:** the landing headline may use `clamp(2.25rem, 4.5vw, 3.5rem)` at weight 600 (still never 700). DESIGN.md's 2rem Display cap applies inside the app; this page is outside it.
- **Demo data rule:** every number and name on the landing comes from `lib/landing-demo.ts` and is illustrative — mock tags `TEMP-01`, `FLOW-02`, `PRESS-03`, `RATIO-04`, target `RVP-DEMO`. Never a real PI tag or model name; `components/landing/__tests__/landing-hero.test.tsx` fails on a `XX000.PV`-style tag.
- **Drift on the landing** reuses the in-app Drift badge exactly (`MONITORING_STATUS_CLASS` / `MONITORING_STATUS_LABEL` from `lib/drift-status-style.ts`) with the backend's PSI cutoffs (WARN ≥ 0.10, CRITICAL ≥ 0.25). This is the existing monitoring-drift carve-out from the status-colour reservation, not a new use of status colour.

### 13.5 Aura — `CursorAura` (documented exception)

`components/landing/cursor-aura.tsx`. A soft light behind the landing that trails the pointer and rests beside the model diagram. **This is a deliberate, user-requested exception to DESIGN.md's no-glow rule**, and it is only allowed under these limits:

- `--primary` only, mixed into transparency (`color-mix(in oklch, var(--primary) 16%, transparent)`); `opacity-70` light / `opacity-100` dark.
- A plain `radial-gradient` — never `filter: blur` or `backdrop-filter`.
- Signed-out pages only (currently the landing). Never inside the app shell.
- Reduced motion: holds still at its rest point. Touch input: ignored (rests).
- Switchable: `LandingHero aura={false}`.

### 13.6 Theme switcher — `ThemeSwitcher`

`components/landing/theme-switcher.tsx`. Light / Dark / Match system — the same three choices, icons (Sun / Moon / Monitor) and order as Settings → Appearance. A `radiogroup` of icon buttons with accessible names.

- On the landing header and top-right of every auth page. Inside the app, theme stays in Settings → Appearance.
- Shows no selection until mounted (rule in §11) — keeps hydration clean.

### 13.7 Motion on public pages

- One continuous motion per page (the signal trace; the aura only follows the user). No entrance animations, no hover lift.
- **Documented exception (user-chosen 2026-10-08):** the landing's sensor-vs-lab section below the fold also ticks once a second (`hooks/landing/use-demo-tick.ts`) — the timeline's "now" clock, the first tile's live value and sparkline — and its "now" dot pulses (`motion-safe:animate-ping`). It is out of view while the hero's trace is on screen, so only one motion reads at a time. Still no entrance animations or count-ups.
- Every animation has a `prefers-reduced-motion` path, and loops stop when there's nothing to move.

---

## 14. All Workspaces list

Added 2026-10-07. `/workspaces` (`app/(default)/workspaces/`). The instrument-list direction was chosen over cards.

- **Header:** `WorkspacesHeader` — Display title (sentence case, 600), a one-line summary in mono (`5 workspaces · 2 need attention · 46 models`) instead of KPI cards, and "Create workspace".
- **Toolbar:** search (name + description) and a status filter, a real radio group (one Tab stop, arrow keys select). Option names include the count ("Needs attention, 2").
- **List:** one dense row per workspace (`WorkspaceRow`) — icon on its workspace colour (§6), status pill, models (with "N models need attention"), plants, datasets, updated, Settings, Models. The row links to `/plants/{id}` through a stretched link; actions sit above it (`z-10`) and are named after the workspace.
- **Order:** always by name — the server sends no order — with workspaces needing attention first (Serial Position). A workspace with an alerting node leads from the first paint; one that is Abnormal only through a model moves up once the models load. Nothing else moves.
- **Pagination:** 15 per page (`WORKSPACES_PAGE_SIZE`), Previous / Next and "16–30 of 50". Hidden for one page. A new search or filter returns to page 1; the stored page is clamped when the list shrinks; a page change scrolls the list back into view. The ends are `aria-disabled` (not `disabled`) so keyboard focus is never dropped.
- **Unknown is not zero:** an absent count renders "—" (screen readers hear "plants unknown"). The abnormal-model count is `null` until `useAllModels` has loaded. While it is `null` a workspace without an alerting node reads a neutral **Checking** pill (no status colour — never a green Normal that may flip), belongs to neither the Needs attention nor the Normal filter, and the summary and filter counts show "—". If the model list fails to load, an inline note offers "Try again".
- **Empty results** say why, by cause (`noMatchMessage`): a search that matches nothing blames the search; an empty "Needs attention" says "No workspace needs attention." Announced with `role="status"`.
- **Attention text** uses `BINARY_STATUS_META.abnormal.text` (`text-red-700 dark:text-red-400`), not `text-destructive`, which is too dim on the dark surface.
- **Models button** opens `/models/views?workspace={id}`. That page keeps its workspace filter in step with the URL (`hooks/workspace/use-workspace-url-filter.ts`): it follows the param when it changes on a mounted page, writes it back when the user picks a workspace, and falls back to All for an id the user does not have (`resolveWorkspaceFilter`).
- **Entry from Overview:** the Overview map header has a "View all workspaces" button (outline, solid surface so it reads on both map themes) linking here.
- **Pure logic** lives in `lib/workspace-list.ts` (status rule, payload mapping, search/filter, ordering, summary, empty-state wording, `paginate`, `resolveWorkspaceFilter`) and is unit-tested.

---

## 15. Admin dashboard

Added 2026-10-07. `/admin/dashboard` (`app/admin/dashboard/`); `/admin` redirects here. The two-column layout (B) was chosen over a single column (A, still available as `layout="console"` on `AdminDashboardView`).

- **Header:** `AdminSummaryHeader` — Display title, a mono summary line (`12 workspaces · 2 need attention · 46 models · 38 users`) and "Create workspace". No KPI cards, no health claim. Every segment is "—" until it has loaded; the attention segment is the only one coloured (`ATTENTION_TEXT`).
- **Layout (ops):** table left, a 22rem column right (attention queue above recent activity). The DOM order is the reading and Tab order at every width — attention, table, activity — and the columns are placed with grid placement from `lg`, never CSS `order`, so what is seen and what is announced never differ.
- **Attention queue:** workspaces whose **equipment** is in alarm, worst first, capped at 10 by the API with "and N more workspaces in alarm" under it. Only the "N in alarm" text is red; warnings and offline equipment are listed in muted text. Empty reads "No workspace needs attention." in neutral text — not a green all-clear. A failed load is an error with "Try again", never an empty queue.
- **Workspace table:** one dense row per workspace — icon, name, owner, **Equipment status**, models, plants, datasets, updated. Server-side search (debounced 300 ms) and pagination, 15 per page (`ADMIN_PAGE_SIZE`); a new search returns to page 1. A workspace with no equipment reads "No equipment", not Normal. An out-of-range page says "This page is empty" with a way back — it never claims the platform has no workspaces.
- **Status is equipment-only.** The admin API does not know model-level health (failed deploys, monitoring ALERT), so the column and queue are labelled "Equipment status" and nothing claims more. The binary rule is the same as everywhere (`isAbnormal`): only alarm is Abnormal; warning and offline are not alarms.
- **Recent activity:** the latest 8 sign-ins and sign-outs (admin activity is authentication), mono timestamps, "View all activity".
- **Data:** one summary request (`GET /admin/workspace/summary`, whole platform, unpaginated) plus the paginated list, which now carries real counts, `updatedAt` and the equipment roll-up. No per-workspace requests. The roll-up is counted in SQL (`nodeSummariesByWorkspace`, backend `lib/node-status-counts.ts`) — node JSON is never loaded — and is pinned to `deriveNodeSummary` by tests. Each section maps its own hook to a load state with the **error winning** — a failed or failed-refetch section is never shown as empty or healthy.
- **Refresh after create:** the summary and list reload only when a create **succeeded** — from this page's dialog or the sidebar's — via `workspacesRevisionAtom` (bumped by `useCreateWorkspace`). Cancelling reloads nothing; a failed create keeps the dialog open with what was typed.
- **One failure, one message:** a section that shows its error inline with "Try again" (table, activity) does not also toast (`notifyOnError: false`). Sections without an inline error (user stats) keep the toast. `usePaginatedFetch` drops any response that is not the latest request, so a slow old page or a superseded retry cannot overwrite newer rows or raise a stale error.
- **Reuse:** `StatusPill`, `CountValue`, `WorkspaceIconTile`, `ATTENTION_TEXT` and the pager live in `components/workspace/` and are shared with the user-facing All Workspaces list (§14).
- **Pure logic** lives in `lib/admin-dashboard.ts` and is unit-tested.
