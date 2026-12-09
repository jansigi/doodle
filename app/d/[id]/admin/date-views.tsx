import { useEffect, useRef, useState } from "react";
import {
  CalendarCheck,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Pencil,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import type {
  Availability,
  DateAssignment,
  LineupConfig,
  Plan,
} from "@/lib/types";
import { formatDateGerman, mdEnabled, roleLabel } from "@/lib/roles";
import { groupByMonth, toIsoDate } from "@/lib/dates";
import { handleRadioKeys } from "../../../ui";
import {
  AnimatedNumber,
  Flip,
  inertWhen,
  useEnterFrom,
  useIndicator,
} from "../../../motion";
import type { AdminParticipant } from "./plan-controls";
import {
  AVAILABILITY_LABELS,
  AvailabilityMark,
  MdSelect,
  RoleSlotSelects,
} from "./plan-controls";

// The admin views for phones. A table with a column per date or role does
// not fit a phone, so these show one date at a time: a strip of all dates to
// pick from and the chosen date below it.

function parseDate(date: string): Date {
  return new Date(date + "T00:00:00");
}

// The date the phone views open on: the next celebration from today, or the
// last one once the semester is over.
export function defaultFocusDate(dates: string[]): string | null {
  if (dates.length === 0) return null;
  const today = toIsoDate(new Date());
  return dates.find((date) => date >= today) ?? dates[dates.length - 1];
}

// Every date as a chip, grouped by month. Scrolls sideways and keeps the
// selected date in the middle. `flagged` dates get an amber dot.
export function DateStrip({
  dates,
  selected,
  flagged,
  onSelect,
}: {
  dates: string[];
  selected: string;
  flagged?: ReadonlySet<string>;
  onSelect: (date: string) => void;
}) {
  const { containerRef: scrollerRef, indicatorRef } =
    useIndicator<HTMLDivElement>(selected);
  const hasCentered = useRef(false);
  const today = toIsoDate(new Date());

  // Also when the date was changed with the arrows of the date header. The
  // first time without animation, so the page does not open with a slide.
  useEffect(() => {
    const scroller = scrollerRef.current;
    const chip = scroller?.querySelector<HTMLElement>(
      `[data-date="${selected}"]`
    );
    if (!scroller || !chip) return;
    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;
    scroller.scrollTo({
      left: chip.offsetLeft - (scroller.clientWidth - chip.offsetWidth) / 2,
      behavior: hasCentered.current && !reduceMotion ? "smooth" : "auto",
    });
    hasCentered.current = true;
  }, [selected, scrollerRef]);

  const months = groupByMonth(dates);
  return (
    <div
      ref={scrollerRef}
      role="radiogroup"
      aria-label="Termin"
      onKeyDown={(event) => handleRadioKeys(event, dates, selected, onSelect)}
      // Bleeds to the screen edges and fades out there, which shows that
      // there is more to scroll. The scrollbar would only cover the chips.
      className="scroll-x -mx-4 flex gap-3 px-4 pb-1.5 [mask-image:linear-gradient(to_right,transparent,#000_1rem,#000_calc(100%-1rem),transparent)] [scrollbar-width:none] sm:-mx-6 sm:px-6 [&::-webkit-scrollbar]:hidden"
    >
      {/* The selected chip's fill, sliding from date to date. */}
      <span
        ref={indicatorRef}
        aria-hidden
        className="motion-indicator absolute left-0 top-0 rounded-lg bg-indigo-600 opacity-0 shadow-[inset_0_1px_0_rgb(255_255_255/0.14)] transition-[transform,width,height,opacity] duration-[250ms] ease-out-quart"
      />
      {months.map((month, index) => {
        const showYear =
          index === 0 ||
          month.key.slice(0, 4) !== months[index - 1].key.slice(0, 4);
        return (
          <div key={month.key} className="shrink-0">
            <p className="mb-1 px-1 text-xs font-medium text-slate-500">
              {parseDate(month.dates[0]).toLocaleDateString(
                "de-CH",
                showYear ? { month: "long", year: "numeric" } : { month: "long" }
              )}
            </p>
            <div className="flex gap-1">
              {month.dates.map((date) => {
                const isSelected = date === selected;
                const isFlagged = flagged?.has(date) ?? false;
                const day = parseDate(date);
                return (
                  <button
                    key={date}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    aria-label={`${day.toLocaleDateString("de-CH", {
                      weekday: "long",
                      day: "numeric",
                      month: "long",
                    })}${isFlagged ? ", mit Hinweisen" : ""}`}
                    tabIndex={isSelected ? 0 : -1}
                    data-date={date}
                    data-indicator-key={date}
                    onClick={() => onSelect(date)}
                    className={`relative flex h-14 w-11 flex-col items-center justify-center rounded-lg transition-[color,background-color,scale] duration-150 ease-out-quart focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60 focus-visible:ring-offset-2 active:[scale:0.94] ${
                      isSelected
                        ? "text-white"
                        : date < today
                          ? "text-slate-500 hover:bg-slate-100"
                          : "text-slate-900 hover:bg-slate-100"
                    }`}
                  >
                    <span
                      className={`text-[11px] font-medium leading-4 transition-colors duration-150 ${
                        isSelected ? "text-white/75" : "text-slate-500"
                      }`}
                    >
                      {day.toLocaleDateString("de-CH", { weekday: "short" })}
                    </span>
                    <span className="text-base font-semibold leading-5 tabular-nums">
                      {day.getDate()}
                    </span>
                    {isFlagged && (
                      <span
                        aria-hidden
                        // A fixed light amber on the selected chip: the
                        // themed scale turns dark in dark mode.
                        className={`absolute bottom-1.5 h-1 w-1 rounded-full ${
                          isSelected ? "bg-[rgb(252_211_77)]" : "bg-amber-500"
                        }`}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// The selected date with buttons to step to the previous and next one.
function DateHeader({
  dates,
  date,
  onSelect,
}: {
  dates: string[];
  date: string;
  onSelect: (date: string) => void;
}) {
  const index = dates.indexOf(date);
  return (
    <div className="flex items-center gap-2 p-1.5">
      <button
        type="button"
        onClick={() => onSelect(dates[index - 1])}
        disabled={index <= 0}
        aria-label="Vorheriger Termin"
        className="btn btn-ghost btn-icon h-11 w-11"
      >
        <ChevronLeft className="h-5 w-5" aria-hidden />
      </button>
      <div className="min-w-0 flex-1 text-center" aria-live="polite">
        <h3 className="text-base font-semibold text-slate-900">
          {parseDate(date).toLocaleDateString("de-CH", {
            weekday: "long",
            day: "numeric",
            month: "long",
          })}
        </h3>
        <p className="text-xs text-slate-500">
          Termin <AnimatedNumber value={index + 1} /> von {dates.length}
        </p>
      </div>
      <button
        type="button"
        onClick={() => onSelect(dates[index + 1])}
        disabled={index >= dates.length - 1}
        aria-label="Nächster Termin"
        className="btn btn-ghost btn-icon h-11 w-11"
      >
        <ChevronRight className="h-5 w-5" aria-hidden />
      </button>
    </div>
  );
}

function hintPrefix(date: string): string {
  // Hints read "Fr., 26.03.2027: Bass fehlt".
  return `${formatDateGerman(date)}: `;
}

export function PlanDateView({
  dates,
  config,
  plan,
  participants,
  warnings,
  selected,
  onSelect,
  onChange,
}: {
  dates: string[];
  config: LineupConfig;
  plan: Plan;
  participants: AdminParticipant[];
  // Derived from the edited plan, so a fixed gap disappears right away.
  warnings: string[];
  selected: string;
  onSelect: (date: string) => void;
  onChange: (date: string, updated: DateAssignment) => void;
}) {
  const enter = useEnterFrom(dates, selected);
  const flagged = new Set(
    dates.filter((date) =>
      warnings.some((warning) => warning.startsWith(hintPrefix(date)))
    )
  );
  const dateWarnings = warnings
    .filter((warning) => warning.startsWith(hintPrefix(selected)))
    .map((warning) => warning.slice(hintPrefix(selected).length));
  const assignment = plan[selected];

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3 text-xs text-slate-500">
        <span>Termin wählen</span>
        {flagged.size > 0 && (
          <span className="flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden />
            <span>
              <AnimatedNumber value={flagged.size} />{" "}
              {flagged.size === 1 ? "Termin" : "Termine"} mit Hinweisen
            </span>
          </span>
        )}
      </div>
      <DateStrip
        dates={dates}
        selected={selected}
        flagged={flagged}
        onSelect={onSelect}
      />
      <div className="card overflow-hidden">
        <DateHeader dates={dates} date={selected} onSelect={onSelect} />
        <div key={selected} className={enter}>
          {dateWarnings.length > 0 ? (
            <ul className="space-y-1 border-y border-amber-200/60 bg-amber-50/60 px-4 py-2.5 text-sm text-amber-900">
              {dateWarnings.map((warning) => (
                <li key={warning} className="flex gap-2">
                  <TriangleAlert
                    className="mt-0.5 h-4 w-4 shrink-0 text-amber-700"
                    aria-hidden
                  />
                  {warning}
                </li>
              ))}
            </ul>
          ) : (
            <p className="flex items-center justify-center gap-1.5 border-y border-slate-100 bg-slate-50/60 px-4 py-2 text-sm text-slate-600">
              <Check className="h-4 w-4 text-green-600" strokeWidth={2.5} aria-hidden />
              Keine Hinweise
            </p>
          )}
          {assignment && (
            <ul className="divide-y divide-slate-100">
              {config.roles.map((role) => {
                const count = (assignment.slots[role.id] ?? []).length;
                return (
                  <li key={role.id} className="px-4 py-3">
                    <div className="mb-1.5 flex items-baseline justify-between gap-3 text-xs">
                      <span className="font-medium text-slate-600">
                        {role.label}
                      </span>
                      {role.max > 1 && (
                        <span className="text-slate-500">
                          <AnimatedNumber value={count} /> von {role.max}
                        </span>
                      )}
                    </div>
                    <RoleSlotSelects
                      date={selected}
                      role={role}
                      config={config}
                      assignment={assignment}
                      participants={participants}
                      size="lg"
                      compact
                      onChange={(updated) => onChange(selected, updated)}
                    />
                  </li>
                );
              })}
              {mdEnabled(config) && (
                <li className="px-4 py-3">
                  <p className="mb-1.5 text-xs font-medium text-slate-600">MD</p>
                  <MdSelect
                    date={selected}
                    config={config}
                    assignment={assignment}
                    participants={participants}
                    size="lg"
                    onChange={(updated) => onChange(selected, updated)}
                  />
                </li>
              )}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

type AvailabilityMode = "date" | "person";

const AVAILABILITY_MODES: Array<{ value: AvailabilityMode; label: string }> = [
  { value: "date", label: "Nach Termin" },
  { value: "person", label: "Nach Person" },
];

const AVAILABILITY_MODE_VALUES = AVAILABILITY_MODES.map((mode) => mode.value);

export function AvailabilityViews({
  doodleId,
  status,
  dates,
  config,
  plan,
  participants,
  busy,
  selected,
  onSelect,
  onDelete,
}: {
  doodleId: string;
  status: "open" | "closed";
  dates: string[];
  config: LineupConfig;
  plan: Plan | null;
  participants: AdminParticipant[];
  busy: boolean;
  selected: string;
  onSelect: (date: string) => void;
  onDelete: (participantName: string) => void;
}) {
  const [mode, setMode] = useState<AvailabilityMode>("date");
  const modeEnter = useEnterFrom(AVAILABILITY_MODE_VALUES, mode);
  const { containerRef, indicatorRef } = useIndicator<HTMLDivElement>(mode);
  return (
    <div className="space-y-4">
      <div
        ref={containerRef}
        role="radiogroup"
        aria-label="Verfügbarkeiten anzeigen"
        className="relative grid grid-cols-2 gap-0.5 rounded-lg bg-slate-100 p-0.5"
        onKeyDown={(event) =>
          handleRadioKeys(event, AVAILABILITY_MODE_VALUES, mode, setMode)
        }
      >
        <span
          ref={indicatorRef}
          aria-hidden
          className="motion-indicator absolute left-0 top-0 rounded-md bg-raised opacity-0 shadow-[0_1px_2px_rgb(15_23_42/0.08),0_0_0_1px_rgb(15_23_42/0.04)] transition-[transform,width,height,opacity] duration-[250ms] ease-out-quart dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.06)]"
        />
        {AVAILABILITY_MODES.map((option) => {
          const isSelected = option.value === mode;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={isSelected}
              tabIndex={isSelected ? 0 : -1}
              data-indicator-key={option.value}
              onClick={() => setMode(option.value)}
              className={`relative h-10 rounded-md text-sm font-medium transition-[color,scale] duration-150 ease-out-quart focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60 active:[scale:0.97] ${
                isSelected ? "text-slate-900" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {option.label}
            </button>
          );
        })}
      </div>
      {/* «Nach Person» comes in from the right, «Nach Termin» from the
          left, like their places in the switch. */}
      {mode === "date" ? (
        <div key="date" className={modeEnter}>
          <AvailabilityByDate
            dates={dates}
            config={config}
            plan={plan}
            participants={participants}
            selected={selected}
            onSelect={onSelect}
          />
        </div>
      ) : (
        <div key="person" className={modeEnter}>
          <AvailabilityByPerson
            doodleId={doodleId}
            status={status}
            dates={dates}
            config={config}
            participants={participants}
            busy={busy}
            onDelete={onDelete}
          />
        </div>
      )}
    </div>
  );
}

function rolesOf(config: LineupConfig, participant: AdminParticipant): string {
  return participant.roles.map((role) => roleLabel(config, role)).join(", ");
}

function GroupHeading({
  value,
  label,
  count,
}: {
  value: Availability | undefined;
  label: string;
  count: number;
}) {
  return (
    <h4 className="flex items-center gap-2 border-t border-slate-100 bg-slate-50/60 px-4 py-2 text-xs font-medium text-slate-600">
      <span aria-hidden className="flex">
        {value ? (
          <AvailabilityMark value={value} />
        ) : (
          <span className="grid h-6 w-6 place-items-center">
            <span className="h-2 w-2 rounded-full border border-dashed border-slate-400" />
          </span>
        )}
      </span>
      {label}
      <span className="tabular-nums text-slate-500">{count}</span>
    </h4>
  );
}

// Who can play on one date: «Ja» and «Vielleicht» as a list with roles,
// the people already in the plan first, so the rest reads as who could still
// step in. «Nein» and missing answers only as names, since those are rarely
// what the admin looks for.
function AvailabilityByDate({
  dates,
  config,
  plan,
  participants,
  selected,
  onSelect,
}: {
  dates: string[];
  config: LineupConfig;
  plan: Plan | null;
  participants: AdminParticipant[];
  selected: string;
  onSelect: (date: string) => void;
}) {
  const enter = useEnterFrom(dates, selected);
  const groups: Record<Availability | "none", AdminParticipant[]> = {
    yes: [],
    maybe: [],
    no: [],
    none: [],
  };
  participants.forEach((participant) =>
    groups[participant.availability[selected] ?? "none"].push(participant)
  );
  const assignment = plan?.[selected];

  function plannedAs(name: string): string[] {
    if (!assignment) return [];
    const labels = config.roles
      .filter((role) => (assignment.slots[role.id] ?? []).includes(name))
      .map((role) => role.label);
    if (assignment.md === name) labels.push("MD");
    return labels;
  }

  function share(count: number): string {
    return `${(count / Math.max(participants.length, 1)) * 100}%`;
  }

  return (
    <div className="space-y-3">
      <DateStrip dates={dates} selected={selected} onSelect={onSelect} />
      <div className="card overflow-hidden">
        <DateHeader dates={dates} date={selected} onSelect={onSelect} />
        {/* The answers of this date at a glance, in the order of the groups
            below. Stays in place when the date changes, so the shares grow
            and shrink to the new date. */}
        <div className="px-4 pb-3" aria-hidden>
          <div className="flex h-1.5 overflow-hidden rounded-full bg-slate-100">
            {(
              [
                ["bg-green-500", groups.yes.length],
                ["bg-amber-400", groups.maybe.length],
                ["bg-red-400", groups.no.length],
              ] as const
            ).map(([color, count]) => (
              <span
                key={color}
                className={`${color} transition-[width] duration-300 ease-out-quart`}
                style={{ width: share(count) }}
              />
            ))}
          </div>
        </div>
        <div key={selected} className={enter}>
          {(["yes", "maybe"] as const).map(
            (value) =>
              groups[value].length > 0 && (
                <section key={value}>
                  <GroupHeading
                    value={value}
                    label={AVAILABILITY_LABELS[value]}
                    count={groups[value].length}
                  />
                  <ul className="divide-y divide-slate-100 border-t border-slate-100">
                    {[...groups[value]]
                      .sort(
                        (a, b) =>
                          Number(plannedAs(b.name).length > 0) -
                          Number(plannedAs(a.name).length > 0)
                      )
                      .map((participant) => {
                        const planned = plannedAs(participant.name);
                        return (
                          <li
                            key={participant.name}
                            className="flex items-center gap-3 px-4 py-2.5"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="flex flex-wrap items-center gap-1.5 text-sm">
                                <span className="font-medium text-slate-900">
                                  {participant.name}
                                </span>
                                {participant.can_md && (
                                  <span className="badge badge-indigo">MD</span>
                                )}
                              </p>
                              <p className="truncate text-xs text-slate-500">
                                {rolesOf(config, participant)}
                              </p>
                            </div>
                            {planned.length > 0 && (
                              <span
                                className="badge badge-indigo shrink-0"
                                title="Im Plan eingeteilt"
                              >
                                <CalendarCheck className="h-3 w-3" aria-hidden />
                                <span className="sr-only">Eingeteilt als</span>
                                {planned.join(", ")}
                              </span>
                            )}
                          </li>
                        );
                      })}
                  </ul>
                </section>
              )
          )}
          {(
            [
              ["no", AVAILABILITY_LABELS.no],
              ["none", "Keine Antwort"],
            ] as const
          ).map(
            ([value, label]) =>
              groups[value].length > 0 && (
                <section key={value}>
                  <GroupHeading
                    value={value === "none" ? undefined : value}
                    label={label}
                    count={groups[value].length}
                  />
                  <p className="border-t border-slate-100 px-4 py-2.5 text-sm leading-relaxed text-slate-600">
                    {groups[value].map((participant) => participant.name).join(", ")}
                  </p>
                </section>
              )
          )}
        </div>
      </div>
    </div>
  );
}

const COUNT_STYLES: Array<{
  value: Availability;
  symbol: React.ReactNode;
  color: string;
}> = [
  {
    value: "yes",
    symbol: <Check className="h-3.5 w-3.5" strokeWidth={2.5} />,
    color: "text-green-700",
  },
  {
    value: "maybe",
    symbol: <span className="w-3.5 text-center font-semibold">?</span>,
    color: "text-amber-700",
  },
  {
    value: "no",
    symbol: <X className="h-3.5 w-3.5" strokeWidth={2.5} />,
    color: "text-red-700",
  },
];

// Everyone as a row with their answers counted, expandable to all dates
// month by month. Also where entries are edited and deleted on the phone.
function AvailabilityByPerson({
  doodleId,
  status,
  dates,
  config,
  participants,
  busy,
  onDelete,
}: {
  doodleId: string;
  status: "open" | "closed";
  dates: string[];
  config: LineupConfig;
  participants: AdminParticipant[];
  busy: boolean;
  onDelete: (participantName: string) => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const months = groupByMonth(dates);
  // Weekly dates line up in columns like a calendar (first, second, ...
  // date of the month), spread over the width. A month with more dates
  // than fit as columns wraps instead.
  const columns = Math.max(1, ...months.map((month) => month.dates.length));
  const asColumns = columns <= 7;

  return (
    <Flip
      as="ul"
      className="card divide-y divide-slate-100 overflow-hidden"
      flipKey={participants.map((participant) => participant.name).join("|")}
    >
      {participants.map((participant, index) => {
        const isOpen = expanded === participant.name;
        const counts = { yes: 0, maybe: 0, no: 0 };
        dates.forEach((date) => {
          const value = participant.availability[date];
          if (value) counts[value] += 1;
        });
        const detailsId = `availability-person-${index}`;
        return (
          <li
            key={participant.name}
            data-flip-id={participant.name}
            data-entry={participant.name}
          >
            <button
              type="button"
              aria-expanded={isOpen}
              aria-controls={detailsId}
              onClick={() => setExpanded(isOpen ? null : participant.name)}
              className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors duration-150 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500/60"
            >
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-1.5 text-sm">
                  <span className="font-medium text-slate-900">
                    {participant.name}
                  </span>
                  {participant.can_md && (
                    <span className="badge badge-indigo">MD</span>
                  )}
                  {participant.max_per_month != null && (
                    <span className="badge badge-neutral">
                      max. {participant.max_per_month}×/Mt.
                    </span>
                  )}
                </p>
                <p className="truncate text-xs text-slate-500">
                  {rolesOf(config, participant)}
                </p>
              </div>
              <span className="sr-only">
                {counts.yes} Ja, {counts.maybe} Vielleicht, {counts.no} Nein
              </span>
              <span
                aria-hidden
                className="flex shrink-0 items-center gap-2.5 text-xs font-medium tabular-nums"
              >
                {COUNT_STYLES.map(({ value, symbol, color }) => (
                  <span
                    key={value}
                    // Zeros recede, so the answers that exist stand out.
                    className={`flex items-center gap-0.5 ${
                      counts[value] === 0 ? "text-slate-400" : color
                    }`}
                  >
                    {symbol}
                    {counts[value]}
                  </span>
                ))}
              </span>
              <ChevronDown
                className={`h-4 w-4 shrink-0 text-slate-400 transition-transform duration-200 ease-out-quart ${
                  isOpen ? "rotate-180" : ""
                }`}
                aria-hidden
              />
            </button>
            {/* Grows open below the row, which stays where it is. */}
            <div
              id={detailsId}
              className="collapsible"
              data-open={isOpen}
              {...inertWhen(!isOpen)}
            >
              <div>
                <div className="px-4 pb-4">
                  {/* Full width on phones. Wider screens would stretch the
                      columns too far apart, so there it keeps its own width. */}
                  <div className="space-y-2.5 rounded-lg bg-slate-50 p-3 sm:w-fit">
                    {months.map((month) => {
                      const cells = month.dates.map((date) => (
                        <span
                          key={date}
                          className={`flex flex-col items-center gap-0.5 ${
                            asColumns ? "" : "w-8"
                          }`}
                        >
                          <span className="text-[11px] tabular-nums text-slate-500">
                            {parseDate(date).getDate()}.
                          </span>
                          <AvailabilityMark value={participant.availability[date]} />
                        </span>
                      ));
                      const label = (
                        <span className="pt-px text-xs font-medium text-slate-500">
                          {parseDate(month.dates[0]).toLocaleDateString("de-CH", {
                            month: "short",
                          })}
                        </span>
                      );
                      return asColumns ? (
                        <div
                          key={month.key}
                          className="grid items-start gap-x-1"
                          style={{
                            gridTemplateColumns: `2.25rem repeat(${columns}, minmax(2rem, 3.5rem))`,
                          }}
                        >
                          {label}
                          {cells}
                        </div>
                      ) : (
                        <div key={month.key} className="flex gap-2">
                          <span className="w-9 shrink-0">{label}</span>
                          <div className="flex flex-wrap gap-1">{cells}</div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {/* Editing happens on the participant page, only possible
                        while the doodle is still open. */}
                    {status === "open" && (
                      <a
                        href={`/d/${doodleId}?name=${encodeURIComponent(participant.name)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="btn btn-secondary h-10"
                      >
                        <Pencil aria-hidden />
                        Bearbeiten
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => onDelete(participant.name)}
                      disabled={busy}
                      className="btn btn-danger h-10"
                    >
                      <Trash2 aria-hidden />
                      Löschen
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </li>
        );
      })}
    </Flip>
  );
}
