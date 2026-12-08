import { Check, ChevronDown, X } from "lucide-react";
import type {
  Availability,
  DateAssignment,
  LineupConfig,
  RoleConfig,
  RoleId,
} from "@/lib/types";
import { formatDateGerman, rolesCombinable } from "@/lib/roles";

// The editing controls of one date in the plan, shared by the table on
// larger screens and the date view on phones.

export interface AdminParticipant {
  name: string;
  roles: RoleId[];
  can_md: boolean;
  max_per_month: number | null;
  availability: Record<string, Availability>;
}

// Sentinel option value that opens a free-text prompt (guests etc.).
const CUSTOM_NAME_OPTION = "__custom__";

const AVAILABILITY_SYMBOLS: Record<Availability, string> = {
  yes: "✓",
  maybe: "?",
  no: "✗",
};

export const AVAILABILITY_LABELS: Record<Availability, string> = {
  yes: "Ja",
  maybe: "Vielleicht",
  no: "Nein",
};

// "sm" fits the dense table, "lg" is a full touch target with 16px text, so
// iOS does not zoom in when the select opens.
type ControlSize = "sm" | "lg";

const SIZE_STYLES: Record<
  ControlSize,
  { dot: string; select: string; chevron: string; gap: string }
> = {
  sm: {
    dot: "left-2.5 h-1.5 w-1.5",
    select: "h-8 pl-6 pr-6 text-[13px]",
    chevron: "right-1.5 h-3.5 w-3.5",
    gap: "space-y-1",
  },
  lg: {
    dot: "left-3.5 h-2 w-2",
    select: "h-11 pl-8 pr-9 text-base",
    chevron: "right-3 h-4 w-4",
    gap: "space-y-1.5",
  },
};

// Quiet by default: an available person reads as a plain pill with a green
// dot, only "vielleicht" and "nicht verfügbar" tint the control, so the
// cells that need a second look stand out in a full plan.
const SELECT_STATUS_STYLES: Record<
  Availability,
  { dot: string; control: string }
> = {
  yes: {
    dot: "bg-green-500",
    control: "border-slate-200 bg-surface text-slate-900 hover:border-slate-300",
  },
  maybe: {
    dot: "bg-amber-500",
    control: "border-amber-300 bg-amber-50 text-amber-950 hover:border-amber-400",
  },
  no: {
    dot: "bg-red-500",
    control: "border-red-300 bg-red-50 text-red-950 hover:border-red-400",
  },
};

function StatusSelect({
  label,
  value,
  status,
  accent = false,
  size,
  children,
  onChange,
}: {
  label: string;
  value: string;
  status: Availability | null;
  // The MD column: a role tag rather than an availability.
  accent?: boolean;
  size: ControlSize;
  children: React.ReactNode;
  onChange: (value: string) => void;
}) {
  const assigned = value !== "";
  // status === null with a value means a free-text entry (guest) without
  // availability data - shown neutrally instead of red.
  const dotClass = !assigned
    ? "border border-dashed border-slate-400 bg-transparent"
    : accent
      ? "bg-indigo-500"
      : status === null
        ? "bg-slate-400"
        : SELECT_STATUS_STYLES[status].dot;
  const controlClass = !assigned
    ? "border-dashed border-slate-300 bg-transparent text-slate-500 hover:border-slate-400 hover:text-slate-700"
    : accent
      ? "border-indigo-200 bg-indigo-50/70 text-indigo-950 hover:border-indigo-300"
      : status === null
        ? "border-slate-200 bg-surface text-slate-900 hover:border-slate-300"
        : SELECT_STATUS_STYLES[status].control;
  const sizes = SIZE_STYLES[size];
  return (
    <div className="relative">
      <span
        className={`pointer-events-none absolute top-1/2 -translate-y-1/2 rounded-full ${sizes.dot} ${dotClass}`}
      />
      <select
        aria-label={label}
        className={`w-full cursor-pointer appearance-none truncate rounded-md border font-medium shadow-xs transition-[border-color,background-color,color] duration-150 ease-out-quart focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60 ${sizes.select} ${controlClass}`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {children}
      </select>
      <ChevronDown
        className={`pointer-events-none absolute top-1/2 -translate-y-1/2 text-slate-400 ${sizes.chevron}`}
        aria-hidden
      />
    </div>
  );
}

function askForName(): string | null {
  return window.prompt("Name eingeben:")?.trim() || null;
}

function PersonSelect({
  date,
  role,
  value,
  participants,
  excluded,
  size,
  onSelect,
}: {
  date: string;
  role: RoleConfig;
  value: string | null;
  participants: AdminParticipant[];
  excluded: string[];
  size: ControlSize;
  onSelect: (name: string | null) => void;
}) {
  const options = participants.filter(
    (participant) =>
      participant.roles.includes(role.id) &&
      !excluded.includes(participant.name)
  );
  // A value that is no participant is a free-text entry (e.g. a guest).
  const isCustomValue =
    value !== null &&
    !participants.some((participant) => participant.name === value);
  const currentAvailability =
    value !== null && !isCustomValue
      ? participants.find((participant) => participant.name === value)
          ?.availability[date] ?? "no"
      : null;

  return (
    <StatusSelect
      label={`${role.label} am ${formatDateGerman(date)}: ${value ?? "offen"}`}
      value={value ?? ""}
      status={currentAvailability}
      size={size}
      onChange={(selected) => {
        if (selected === CUSTOM_NAME_OPTION) {
          const entered = askForName();
          if (entered) onSelect(entered);
          return;
        }
        onSelect(selected || null);
      }}
    >
      <option value="">offen</option>
      {isCustomValue && <option value={value}>{value} (Gast)</option>}
      {options.map((participant) => {
        const availability = participant.availability[date] ?? "no";
        // The selected name shows its status as the dot, so the symbol is
        // left out there and the name keeps the full width.
        return (
          <option key={participant.name} value={participant.name}>
            {participant.name === value
              ? participant.name
              : `${participant.name} ${AVAILABILITY_SYMBOLS[availability]}`}
          </option>
        );
      })}
      <option value={CUSTOM_NAME_OPTION}>✎ Anderer Name…</option>
    </StatusSelect>
  );
}

function holdsMdSlot(
  config: LineupConfig,
  assignment: DateAssignment,
  name: string
): boolean {
  return config.roles.some(
    (role) => role.canMd && (assignment.slots[role.id] ?? []).includes(name)
  );
}

// The selects of one role on one date. `compact` shows only one empty slot
// above the minimum: the next one appears once it is filled, so a role with
// many optional places does not fill a phone screen with «offen».
export function RoleSlotSelects({
  date,
  role,
  config,
  assignment,
  participants,
  size = "sm",
  compact = false,
  onChange,
}: {
  date: string;
  role: RoleConfig;
  config: LineupConfig;
  assignment: DateAssignment;
  participants: AdminParticipant[];
  size?: ControlSize;
  compact?: boolean;
  onChange: (updated: DateAssignment) => void;
}) {
  const values = assignment.slots[role.id] ?? [];
  const slotCount = compact
    ? Math.max(
        values.length,
        Math.min(role.max, Math.max(values.length + 1, role.min))
      )
    : Math.max(role.max, values.length);
  const slots = config.roles.flatMap((slotRole) =>
    (assignment.slots[slotRole.id] ?? []).map((name, index) => ({
      role: slotRole,
      index,
      name,
    }))
  );

  return (
    <div className={SIZE_STYLES[size].gap}>
      {Array.from({ length: slotCount }).map((_, index) => (
        <PersonSelect
          key={index}
          date={date}
          role={role}
          value={values[index] ?? null}
          participants={participants}
          size={size}
          // Everyone holding another slot that date is blocked, unless that
          // slot is configured as combinable with this one.
          excluded={slots
            .filter((slot) => !(slot.role.id === role.id && slot.index === index))
            .filter((slot) => !rolesCombinable(config, slot.role, role))
            .map((slot) => slot.name)}
          onSelect={(name) => {
            const updatedValues = [...values];
            if (name === null) updatedValues.splice(index, 1);
            else updatedValues[index] = name;
            const updated: DateAssignment = {
              ...assignment,
              slots: {
                ...assignment.slots,
                [role.id]: updatedValues.filter(Boolean),
              },
            };
            // The MD keeps the role as long as they still hold another
            // MD-eligible slot (e.g. they only stopped singing).
            if (
              assignment.md !== null &&
              values[index] === assignment.md &&
              name !== assignment.md &&
              !holdsMdSlot(config, updated, assignment.md)
            )
              updated.md = null;
            onChange(updated);
          }}
        />
      ))}
    </div>
  );
}

export function MdSelect({
  date,
  config,
  assignment,
  participants,
  size = "sm",
  onChange,
}: {
  date: string;
  config: LineupConfig;
  assignment: DateAssignment;
  participants: AdminParticipant[];
  size?: ControlSize;
  onChange: (updated: DateAssignment) => void;
}) {
  // Only people on an MD-eligible slot can be MD.
  const candidates = participants.filter(
    (participant) =>
      participant.can_md && holdsMdSlot(config, assignment, participant.name)
  );
  return (
    <StatusSelect
      label={`MD am ${formatDateGerman(date)}`}
      value={assignment.md ?? ""}
      status={null}
      accent
      size={size}
      onChange={(selected) => {
        if (selected === CUSTOM_NAME_OPTION) {
          const entered = askForName();
          if (entered) onChange({ ...assignment, md: entered });
          return;
        }
        onChange({ ...assignment, md: selected || null });
      }}
    >
      <option value="">offen</option>
      {assignment.md !== null &&
        !candidates.some((candidate) => candidate.name === assignment.md) && (
          <option value={assignment.md}>{assignment.md} (Gast)</option>
        )}
      {candidates.map((candidate) => (
        <option key={candidate.name} value={candidate.name}>
          {candidate.name}
        </option>
      ))}
      <option value={CUSTOM_NAME_OPTION}>✎ Anderer Name…</option>
    </StatusSelect>
  );
}

export function AvailabilityMark({
  value,
}: {
  value: Availability | undefined;
}) {
  if (!value)
    return (
      <>
        <span className="text-slate-300" aria-hidden>
          ·
        </span>
        <span className="sr-only">keine Antwort</span>
      </>
    );
  const styles: Record<Availability, string> = {
    yes: "bg-green-50 text-green-700 ring-green-600/20",
    maybe: "bg-amber-50 text-amber-800 ring-amber-600/25",
    no: "bg-red-50 text-red-700 ring-red-600/20",
  };
  return (
    <span
      className={`inline-grid h-6 w-6 place-items-center rounded-md text-xs font-semibold ring-1 ring-inset ${styles[value]}`}
      title={AVAILABILITY_LABELS[value]}
    >
      {value === "yes" ? (
        <Check className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden />
      ) : value === "no" ? (
        <X className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden />
      ) : (
        <span aria-hidden>?</span>
      )}
      <span className="sr-only">{AVAILABILITY_LABELS[value]}</span>
    </span>
  );
}
