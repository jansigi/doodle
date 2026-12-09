"use client";

import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  GripVertical,
  LoaderCircle,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  TriangleAlert,
  Undo2,
  X,
} from "lucide-react";
import type { LineupConfig, RoleConfig, RoleId } from "@/lib/types";
import {
  DEFAULT_LINEUP,
  MAX_PEOPLE_PER_ROLE,
  MAX_ROLE_LABEL_LENGTH,
  MAX_ROLES,
  formatRoleCount,
  lineupsEqual,
  parseLineupConfig,
} from "@/lib/roles";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  TabBar,
  ToggleChip,
  handleRadioKeys,
  panelId,
  tabId,
} from "./ui";
import {
  AnimatedNumber,
  EASE_OUT,
  Flip,
  animateOut,
  prefersReducedMotion,
  useEnterFrom,
  useIndicator,
} from "./motion";

function peopleCount(role: RoleConfig): string {
  return `${formatRoleCount(role)} ${role.max === 1 ? "Person" : "Personen"}`;
}

function displayLabel(role: RoleConfig | undefined): string {
  return role?.label.trim() || "Neue Rolle";
}

// Singing roles first, like the columns of the plan.
function inPlanOrder(roles: RoleConfig[]): RoleConfig[] {
  return [
    ...roles.filter((role) => role.singing),
    ...roles.filter((role) => !role.singing),
  ];
}

function sortedPairs(
  roles: RoleConfig[],
  combinations: Array<[RoleId, RoleId]>
): Array<[RoleConfig, RoleConfig]> {
  const ordered = inPlanOrder(roles);
  const position = (id: RoleId) => ordered.findIndex((role) => role.id === id);
  return combinations
    .map(([a, b]): [RoleId, RoleId] => (position(a) <= position(b) ? [a, b] : [b, a]))
    .sort((x, y) => position(x[0]) - position(y[0]) || position(x[1]) - position(y[1]))
    .map(([a, b]): [RoleConfig, RoleConfig] => [
      ordered[position(a)],
      ordered[position(b)],
    ]);
}

// Read-only overview on the create page. Editing happens in the dialog, so
// the default lineup needs no interaction at all.
export function LineupSummary({
  config,
  onEdit,
  onReset,
}: {
  config: LineupConfig;
  onEdit: () => void;
  onReset: () => void;
}) {
  const isDefault = lineupsEqual(config, DEFAULT_LINEUP);
  const groups: Array<{ title: string; roles: RoleConfig[] }> = [
    { title: "Gesang", roles: config.roles.filter((role) => role.singing) },
    {
      title: "Instrumente",
      roles: config.roles.filter((role) => !role.singing),
    },
  ];
  const minSlots = config.roles.reduce((sum, role) => sum + role.min, 0);
  const maxSlots = config.roles.reduce((sum, role) => sum + role.max, 0);
  const pairs = sortedPairs(config.roles, config.combinations);

  return (
    <div className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-slate-900">
            {isDefault ? "Standard-Besetzung" : "Angepasste Besetzung"}
          </p>
          <p className="text-xs tabular-nums text-slate-600">
            {minSlots === maxSlots ? minSlots : `${minSlots}-${maxSlots}`}{" "}
            Plätze pro Celebration
          </p>
        </div>
        <div className="flex items-center gap-1">
          {!isDefault && (
            <button
              type="button"
              onClick={onReset}
              className="btn btn-ghost btn-sm"
            >
              <RotateCcw aria-hidden />
              Standard
            </button>
          )}
          <button
            type="button"
            onClick={onEdit}
            className="btn btn-secondary btn-sm"
          >
            <Pencil aria-hidden />
            Bearbeiten
          </button>
        </div>
      </div>
      {groups
        .filter((group) => group.roles.length > 0)
        .map((group) => (
          <div key={group.title} className="px-4 pb-1 pt-3">
            <p className="text-xs font-medium text-slate-500">{group.title}</p>
            <ul className="divide-y divide-slate-100">
              {group.roles.map((role) => (
                <li
                  key={role.id}
                  className="flex items-center justify-between gap-3 py-2.5 text-sm"
                >
                  <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="font-medium text-slate-800">
                      {role.label}
                    </span>
                    {role.canMd && (
                      <span className="badge badge-indigo">MD möglich</span>
                    )}
                    {role.onlyCombined && (
                      <span className="badge badge-neutral">Nur kombiniert</span>
                    )}
                  </span>
                  <span className="whitespace-nowrap tabular-nums text-slate-600">
                    {peopleCount(role)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      <div className="border-t border-slate-100 px-4 py-3">
        <p className="text-xs font-medium text-slate-500">Kombinierbar</p>
        {pairs.length === 0 ? (
          <p className="mt-1 text-sm text-slate-600">
            Jede Person übernimmt pro Celebration genau eine Rolle.
          </p>
        ) : (
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {pairs.map(([a, b]) => (
              <li key={`${a.id}|${b.id}`} className="badge badge-neutral">
                {a.label} + {b.label}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

// Only has to be unique within one lineup and match the id pattern the API
// accepts.
function newRoleId(): string {
  return `role-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function newRole(singing: boolean): RoleConfig {
  return {
    id: newRoleId(),
    label: "",
    singing,
    min: 1,
    max: 1,
    // Most instruments can lead the band, singers usually do not.
    canMd: !singing,
    onlyCombined: false,
  };
}

// A role that is only played together with another one loses that setting
// with its last combination: nobody could be scheduled on it otherwise.
function withoutStrandedRoles(
  roles: RoleConfig[],
  combinations: Array<[RoleId, RoleId]>
): RoleConfig[] {
  return roles.map((role) =>
    role.onlyCombined && !combinations.some((pair) => pair.includes(role.id))
      ? { ...role, onlyCombined: false }
      : role
  );
}

// Empty number inputs stay NaN while typing - the validation rejects them.
function parseCount(value: string): number {
  return value === "" ? Number.NaN : Number(value);
}

type EditorTab = "roles" | "combinations";

const EDITOR_TABS: readonly EditorTab[] = ["roles", "combinations"];

// The last removed role with everything needed to put it back where it was:
// its place, its combinations and the «only combined» settings of roles
// that lost their last combination with it.
interface RemovedRole {
  role: RoleConfig;
  index: number;
  pairs: Array<[RoleId, RoleId]>;
  strandedIds: RoleId[];
}

export function LineupEditorDialog({
  initial,
  applyLabel = "Übernehmen",
  busy = false,
  error: saveError = null,
  notes,
  onCancel,
  onApply,
}: {
  initial: LineupConfig;
  applyLabel?: string;
  // While the caller stores the lineup (admin page).
  busy?: boolean;
  // A failed save, shown where validation errors appear.
  error?: string | null;
  // What the change means for existing answers and the plan, e.g. when a
  // role is removed. Gets the roles of `initial` that are gone.
  notes?: (removedRoles: RoleConfig[]) => React.ReactNode;
  onCancel: () => void;
  onApply: (config: LineupConfig) => void;
}) {
  const [roles, setRoles] = useState<RoleConfig[]>(initial.roles);
  const [combinations, setCombinations] = useState<Array<[RoleId, RoleId]>>(
    initial.combinations
  );
  const [tab, setTab] = useState<EditorTab>("roles");
  const [focusRoleId, setFocusRoleId] = useState<string | null>(null);
  const [lastRemoved, setLastRemoved] = useState<RemovedRole | null>(null);
  const tabEnter = useEnterFrom(EDITOR_TABS, tab);
  // A role leaves with an animation first, so its removal runs a moment
  // after the click and must see the state of that moment.
  const latest = useRef({ roles, combinations });
  latest.current = { roles, combinations };

  const parsed = parseLineupConfig({ roles, combinations });
  const validationError = "error" in parsed ? parsed.error : null;
  const error = validationError ?? saveError;
  const removedRoles = initial.roles.filter(
    (role) => !roles.some((current) => current.id === role.id)
  );
  const notesContent = notes?.(removedRoles);

  function updateRole(id: string, changes: Partial<RoleConfig>) {
    setRoles((current) =>
      current.map((role) => (role.id === id ? { ...role, ...changes } : role))
    );
  }

  // Keeps min <= max while typing, so the admin never has to fix the other
  // field by hand.
  function updateMin(role: RoleConfig, min: number) {
    updateRole(role.id, {
      min,
      max: Number.isNaN(min) ? role.max : Math.max(role.max, min),
    });
  }

  function updateMax(role: RoleConfig, max: number) {
    updateRole(role.id, {
      max,
      min: Number.isNaN(max) ? role.min : Math.min(role.min, max),
    });
  }

  // A removed role takes its combinations with it. It can be put back
  // until the next one is removed.
  function removeRole(id: string) {
    const { roles: currentRoles, combinations: currentCombinations } =
      latest.current;
    const index = currentRoles.findIndex((role) => role.id === id);
    if (index < 0) return;
    const remainingCombinations = currentCombinations.filter(
      (pair) => !pair.includes(id)
    );
    const remainingRoles = withoutStrandedRoles(
      currentRoles.filter((role) => role.id !== id),
      remainingCombinations
    );
    setLastRemoved({
      role: currentRoles[index],
      index,
      pairs: currentCombinations.filter((pair) => pair.includes(id)),
      strandedIds: currentRoles
        .filter(
          (role) =>
            role.onlyCombined &&
            remainingRoles.some(
              (remaining) => remaining.id === role.id && !remaining.onlyCombined
            )
        )
        .map((role) => role.id),
    });
    setRoles(remainingRoles);
    setCombinations(remainingCombinations);
  }

  // Back to its old place, with the combinations whose other role still
  // exists.
  function undoRemove() {
    if (!lastRemoved) return;
    const { role, index, pairs, strandedIds } = lastRemoved;
    const present = new Set([role.id, ...roles.map((current) => current.id)]);
    const restoredPairs = pairs.filter((pair) =>
      pair.every((id) => present.has(id))
    );
    const restoredRoles = roles.map((current) =>
      strandedIds.includes(current.id) &&
      restoredPairs.some((pair) => pair.includes(current.id))
        ? { ...current, onlyCombined: true }
        : current
    );
    restoredRoles.splice(Math.min(index, restoredRoles.length), 0, role);
    setRoles(restoredRoles);
    setCombinations([...combinations, ...restoredPairs]);
    setLastRemoved(null);
  }

  // Moves within the role's own group (singing or instruments).
  function moveRole(id: string, offset: -1 | 1) {
    setRoles((current) => {
      const role = current.find((candidate) => candidate.id === id);
      if (!role) return current;
      const group = current.filter(
        (candidate) => candidate.singing === role.singing
      );
      const index = group.indexOf(role);
      const target = group[index + offset];
      if (!target) return current;
      return current.map((candidate) =>
        candidate === role ? target : candidate === target ? role : candidate
      );
    });
  }

  function addRole(singing: boolean) {
    const role = newRole(singing);
    setRoles((current) => [...current, role]);
    setFocusRoleId(role.id);
  }

  function toggleCombination(a: RoleId, b: RoleId) {
    const exists = combinations.some(
      ([first, second]) =>
        (first === a && second === b) || (first === b && second === a)
    );
    const updated: Array<[RoleId, RoleId]> = exists
      ? combinations.filter(
          ([first, second]) =>
            !((first === a && second === b) || (first === b && second === a))
        )
      : [...combinations, [a, b]];
    setCombinations(updated);
    setRoles((current) => withoutStrandedRoles(current, updated));
  }

  function apply() {
    if ("config" in parsed) onApply(parsed.config);
  }

  return (
    <Dialog labelledBy="lineup-editor-title" size="lg" onClose={onCancel}>
      <DialogHeader
        id="lineup-editor-title"
        title="Besetzung konfigurieren"
        description="Welche Rollen es gibt, wie viele Personen pro Celebration eingeteilt werden und wer mehrere Rollen gleichzeitig übernehmen darf."
        onClose={onCancel}
      />
      <div className="px-6">
        <TabBar
          tabs={[
            { id: "roles", label: "Rollen", count: roles.length },
            {
              id: "combinations",
              label: "Kombinationen",
              count: combinations.length,
            },
          ]}
          active={tab}
          idPrefix="lineup"
          label="Bereich"
          onSelect={setTab}
        />
      </div>

      <div
        role="tabpanel"
        id={panelId("lineup", tab)}
        aria-labelledby={tabId("lineup", tab)}
        // No sideways scrolling while a tab slides in.
        className="flex-1 overflow-y-auto overflow-x-hidden px-6 py-5 sm:min-h-[27rem]"
      >
        {tab === "roles" ? (
          <div key="roles" className={`space-y-7 ${tabEnter}`}>
            <RoleGroupEditor
              title="Gesang"
              singing
              roles={roles.filter((role) => role.singing)}
              canAdd={roles.length < MAX_ROLES}
              focusRoleId={focusRoleId}
              removedRole={
                lastRemoved?.role.singing ? lastRemoved.role : null
              }
              onUpdate={updateRole}
              onUpdateMin={updateMin}
              onUpdateMax={updateMax}
              onMove={moveRole}
              onRemove={removeRole}
              onUndoRemove={undoRemove}
              onAdd={() => addRole(true)}
            />
            <RoleGroupEditor
              title="Instrumente"
              singing={false}
              roles={roles.filter((role) => !role.singing)}
              canAdd={roles.length < MAX_ROLES}
              focusRoleId={focusRoleId}
              removedRole={
                lastRemoved && !lastRemoved.role.singing
                  ? lastRemoved.role
                  : null
              }
              onUpdate={updateRole}
              onUpdateMin={updateMin}
              onUpdateMax={updateMax}
              onMove={moveRole}
              onRemove={removeRole}
              onUndoRemove={undoRemove}
              onAdd={() => addRole(false)}
            />
            <dl className="grid gap-x-5 gap-y-2 rounded-lg bg-slate-50 p-4 text-[13px] leading-relaxed text-slate-600 sm:grid-cols-[auto_1fr]">
              <dt className="font-medium text-slate-800">Mind.</dt>
              <dd>
                Wird immer besetzt, wenn genug Leute können. Fehlt ein
                Instrument, erscheint ein Hinweis.
              </dd>
              <dt className="font-medium text-slate-800">Max.</dt>
              <dd>
                Weitere Plätze werden nur mit Leuten besetzt, die «Ja» gesagt
                haben.
              </dd>
              <dt className="font-medium text-slate-800">MD möglich</dt>
              <dd>Wer diese Rolle spielt, kann als MD eingeteilt werden.</dd>
            </dl>
          </div>
        ) : (
          <div key="combinations" className={tabEnter}>
            <CombinationEditor
              roles={roles}
              combinations={combinations}
              onToggle={toggleCombination}
              onSetOnlyCombined={(id, onlyCombined) =>
                updateRole(id, { onlyCombined })
              }
            />
          </div>
        )}
      </div>

      {notesContent && (
        <div className="space-y-2 border-t border-slate-100 px-6 py-3.5 text-sm leading-relaxed text-slate-600">
          {notesContent}
        </div>
      )}

      <DialogFooter>
        <button
          type="button"
          onClick={() => {
            setRoles(DEFAULT_LINEUP.roles);
            setCombinations(DEFAULT_LINEUP.combinations);
            setLastRemoved(null);
          }}
          disabled={lineupsEqual({ roles, combinations }, DEFAULT_LINEUP)}
          className="btn btn-ghost btn-sm mr-auto"
        >
          <RotateCcw aria-hidden />
          Auf Standard zurücksetzen
        </button>
        {error && (
          <p
            role="alert"
            className="flex w-full items-start gap-1.5 text-sm text-red-700 sm:w-auto"
          >
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            {error}
          </p>
        )}
        <button type="button" onClick={onCancel} className="btn btn-secondary">
          Abbrechen
        </button>
        <button
          type="button"
          onClick={apply}
          disabled={validationError !== null || busy}
          className="btn btn-primary"
        >
          {busy && <LoaderCircle className="animate-spin" aria-hidden />}
          {applyLabel}
        </button>
      </DialogFooter>
    </Dialog>
  );
}

// Pick a role on the left, switch on everything it may be combined with on
// the right. The relation is symmetric, so every pair is edited from both
// sides and listed once below.
function CombinationEditor({
  roles,
  combinations,
  onToggle,
  onSetOnlyCombined,
}: {
  roles: RoleConfig[];
  combinations: Array<[RoleId, RoleId]>;
  onToggle: (a: RoleId, b: RoleId) => void;
  onSetOnlyCombined: (id: RoleId, onlyCombined: boolean) => void;
}) {
  const ordered = inPlanOrder(roles);
  const [selectedId, setSelectedId] = useState<RoleId | undefined>(
    ordered[0]?.id
  );
  const selected =
    ordered.find((role) => role.id === selectedId) ?? ordered[0];
  const { containerRef, indicatorRef } = useIndicator<HTMLDivElement>(
    selected?.id
  );
  const panelEnter = useEnterFrom(
    ordered.map((role) => role.id),
    selected?.id ?? ""
  );
  const leavingPairs = useRef(new Set<string>());
  if (!selected)
    return (
      <p className="text-sm text-slate-600">
        Lege zuerst im Tab «Rollen» mindestens eine Rolle an.
      </p>
    );

  const groups = [
    { title: "Gesang", roles: ordered.filter((role) => role.singing) },
    { title: "Instrumente", roles: ordered.filter((role) => !role.singing) },
  ].filter((group) => group.roles.length > 0);
  const combined = (a: RoleId, b: RoleId) =>
    combinations.some(
      ([first, second]) =>
        (first === a && second === b) || (first === b && second === a)
    );
  const countFor = (id: RoleId) =>
    combinations.filter((pair) => pair.includes(id)).length;
  const pairs = sortedPairs(roles, combinations);

  return (
    <div className="space-y-6">
      <p className="text-sm leading-relaxed text-slate-600">
        Normalerweise übernimmt jede Person pro Celebration genau eine Rolle.
        Lege hier fest, welche Rollen dieselbe Person am gleichen Termin
        zusammen übernehmen darf, zum Beispiel Worship Leader und A-Gitarre.
      </p>

      <div className="grid gap-4 sm:grid-cols-[12rem_minmax(0,1fr)]">
        <div
          ref={containerRef}
          role="radiogroup"
          aria-label="Rolle wählen"
          onKeyDown={(event) =>
            handleRadioKeys(
              event,
              ordered.map((role) => role.id),
              selected.id,
              setSelectedId
            )
          }
          className="relative -mx-1 flex gap-1 overflow-x-auto px-1 pb-1 sm:mx-0 sm:flex-col sm:overflow-visible sm:px-0 sm:pb-0"
        >
          {/* Slides to the selected role. */}
          <span
            ref={indicatorRef}
            aria-hidden
            className="motion-indicator absolute left-0 top-0 rounded-md bg-indigo-50 opacity-0 transition-[transform,width,height,opacity] duration-[250ms] ease-out-quart"
          />
          {groups.map((group) => (
            <Fragment key={group.title}>
              <p className="hidden px-2.5 pb-1 pt-3 text-xs font-medium text-slate-500 first:pt-0 sm:block">
                {group.title}
              </p>
              {group.roles.map((role) => {
                const isSelected = role.id === selected.id;
                const count = countFor(role.id);
                return (
                  <button
                    key={role.id}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    tabIndex={isSelected ? 0 : -1}
                    data-indicator-key={role.id}
                    onClick={() => setSelectedId(role.id)}
                    className={`relative flex shrink-0 items-center justify-between gap-3 rounded-md px-2.5 py-2 text-left text-sm font-medium transition-[color,background-color,scale] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60 active:[scale:0.98] ${
                      isSelected
                        ? "text-indigo-900"
                        : "text-slate-700 hover:bg-slate-100 hover:text-slate-900"
                    }`}
                  >
                    <span className="truncate">{displayLabel(role)}</span>
                    {count > 0 && (
                      <span
                        className={`overflow-hidden rounded-full px-1.5 text-xs transition-colors duration-150 ${
                          isSelected
                            ? "bg-indigo-100 text-indigo-700"
                            : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        <AnimatedNumber value={count} />
                      </span>
                    )}
                  </button>
                );
              })}
            </Fragment>
          ))}
        </div>

        <div
          key={selected.id}
          className={`rounded-lg border border-slate-200 bg-surface p-4 shadow-xs ${panelEnter}`}
        >
          <p className="text-sm text-slate-600">
            Wer{" "}
            <span className="font-medium text-slate-900">
              {displayLabel(selected)}
            </span>{" "}
            übernimmt, darf am selben Termin auch:
          </p>
          <div className="mt-4 space-y-4">
            {groups.map((group) => {
              const others = group.roles.filter(
                (role) => role.id !== selected.id
              );
              if (others.length === 0) return null;
              return (
                <div key={group.title}>
                  <p className="mb-2 text-xs font-medium text-slate-500">
                    {group.title}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {others.map((role) => (
                      <ToggleChip
                        key={role.id}
                        size="sm"
                        pressed={combined(selected.id, role.id)}
                        onClick={() => onToggle(selected.id, role.id)}
                      >
                        {displayLabel(role)}
                      </ToggleChip>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
          <label
            className={`mt-5 flex items-start gap-3 border-t border-slate-100 pt-4 ${
              countFor(selected.id) > 0 ? "cursor-pointer" : "cursor-not-allowed"
            }`}
          >
            <input
              type="checkbox"
              className="checkbox mt-0.5 disabled:cursor-not-allowed"
              checked={selected.onlyCombined}
              disabled={countFor(selected.id) === 0}
              onChange={(event) =>
                onSetOnlyCombined(selected.id, event.target.checked)
              }
            />
            <span className="min-w-0">
              <span
                className={`block text-sm font-medium ${
                  countFor(selected.id) > 0 ? "text-slate-900" : "text-slate-500"
                }`}
              >
                Nur zusammen mit einer dieser Rollen
              </span>
              <span className="mt-0.5 block text-[13px] leading-relaxed text-slate-600">
                {countFor(selected.id) > 0
                  ? `${displayLabel(selected)} wird nur eingeteilt, wenn dieselbe Person am Termin auch eine der gewählten Rollen übernimmt.`
                  : "Wähle zuerst oben mindestens eine Rolle."}
              </span>
            </span>
          </label>
        </div>
      </div>

      <div>
        <p className="text-sm font-medium text-slate-900">
          Alle Kombinationen{" "}
          <span className="font-normal text-slate-500">
            (<AnimatedNumber value={pairs.length} />)
          </span>
        </p>
        {pairs.length === 0 ? (
          <p className="mt-1.5 text-sm text-slate-600">
            Noch keine. Jede Person übernimmt pro Celebration genau eine Rolle.
          </p>
        ) : (
          <Flip
            as="ul"
            className="mt-2 flex flex-wrap gap-2"
            flipKey={pairs.map(([a, b]) => `${a.id}+${b.id}`).join("|")}
          >
            {pairs.map(([a, b]) => {
              const key = `${a.id}+${b.id}`;
              return (
                <li
                  key={key}
                  data-flip-id={key}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 bg-surface pl-2.5 pr-0.5 text-sm text-slate-800 shadow-xs"
                >
                  {displayLabel(a)}
                  <Plus className="h-3 w-3 text-slate-400" aria-hidden />
                  {displayLabel(b)}
                  <button
                    type="button"
                    onClick={(event) => {
                      // Leaves first, then the others close the gap.
                      const chip = event.currentTarget.closest("li");
                      if (!chip || leavingPairs.current.has(key)) return;
                      leavingPairs.current.add(key);
                      animateOut([chip]).finished.then(() => {
                        leavingPairs.current.delete(key);
                        onToggle(a.id, b.id);
                      });
                    }}
                    aria-label={`Kombination ${displayLabel(a)} und ${displayLabel(b)} entfernen`}
                    className="grid h-7 w-7 place-items-center rounded text-slate-500 transition-[color,background-color,scale] duration-150 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60 active:[scale:0.9]"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </li>
              );
            })}
          </Flip>
        )}
      </div>
    </div>
  );
}

// Minus and plus around a number field: quick to click, still typeable.
function Stepper({
  value,
  min,
  max,
  label,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  label: string;
  onChange: (value: number) => void;
}) {
  const valid = !Number.isNaN(value);
  const stepButton =
    "grid w-7 place-items-center text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-900 disabled:pointer-events-none disabled:opacity-35";
  return (
    <div className="inline-flex h-9 items-stretch overflow-hidden rounded-md border border-slate-300 bg-surface shadow-xs transition-[border-color,box-shadow] duration-150 focus-within:border-indigo-500 focus-within:ring-[3px] focus-within:ring-indigo-500/15">
      {/* Keyboard users type or use the arrow keys in the field itself. */}
      <button
        type="button"
        tabIndex={-1}
        aria-label={`${label} verringern`}
        disabled={!valid || value <= min}
        onClick={() => onChange(value - 1)}
        className={stepButton}
      >
        <Minus className="h-3.5 w-3.5" aria-hidden />
      </button>
      <input
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        aria-label={label}
        value={valid ? value : ""}
        onChange={(event) => onChange(parseCount(event.target.value))}
        className="w-9 border-0 bg-transparent p-0 text-center text-sm tabular-nums text-slate-900 [appearance:textfield] focus:outline-none focus:ring-0 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label={`${label} erhöhen`}
        disabled={!valid || value >= max}
        onClick={() => onChange(value + 1)}
        className={stepButton}
      >
        <Plus className="h-3.5 w-3.5" aria-hidden />
      </button>
    </div>
  );
}

// Where a dragged row is: the pointer that drags it, where it was grabbed,
// where it should be on screen and how far it is moved from its own place.
// `swapping` is set from a swap until React has rendered it, so a fast
// pointer cannot ask for the same swap twice.
interface RowDrag {
  id: string;
  pointerId: number;
  grabOffset: number;
  visualTop: number;
  offset: number;
  swapping: boolean;
}

// The same columns for the header and every row, so both groups line up.
const ROLE_GRID =
  "grid grid-cols-[2rem_minmax(0,1fr)_7rem_7rem_6rem_7rem] items-center";

function RoleGroupEditor({
  title,
  singing,
  roles,
  canAdd,
  focusRoleId,
  removedRole,
  onUpdate,
  onUpdateMin,
  onUpdateMax,
  onMove,
  onRemove,
  onUndoRemove,
  onAdd,
}: {
  title: string;
  singing: boolean;
  roles: RoleConfig[];
  canAdd: boolean;
  focusRoleId: string | null;
  // The last removed role, if it belonged to this group.
  removedRole: RoleConfig | null;
  onUpdate: (id: string, changes: Partial<RoleConfig>) => void;
  onUpdateMin: (role: RoleConfig, min: number) => void;
  onUpdateMax: (role: RoleConfig, max: number) => void;
  onMove: (id: string, offset: -1 | 1) => void;
  onRemove: (id: string) => void;
  onUndoRemove: () => void;
  onAdd: () => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const drag = useRef<RowDrag | null>(null);
  const stopDrag = useRef<(() => void) | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  // A grip moved with the keyboard gets its focus back after the reorder.
  const refocusId = useRef<string | null>(null);
  const leaving = useRef(new Set<string>());
  // The pointer handlers live on the window and outlast a render.
  const latest = useRef({ roles, onMove });
  latest.current = { roles, onMove };

  function rowOf(id: string): HTMLElement | null {
    return (
      listRef.current?.querySelector<HTMLElement>(
        `[data-flip-id="${CSS.escape(id)}"]`
      ) ?? null
    );
  }

  function announcePosition(id: string) {
    const current = latest.current.roles;
    const index = current.findIndex((role) => role.id === id);
    if (index >= 0)
      setAnnouncement(
        `${displayLabel(current[index])}: Position ${index + 1} von ${current.length}`
      );
  }

  // After a reorder during a drag the row sits somewhere else in the
  // layout. Its offset is corrected so it stays under the pointer.
  useLayoutEffect(() => {
    const state = drag.current;
    if (state) {
      const row = rowOf(state.id);
      if (row) {
        const naturalTop = row.getBoundingClientRect().top - state.offset;
        state.offset = state.visualTop - naturalTop;
        row.style.transform = `translateY(${state.offset}px)`;
      }
      state.swapping = false;
    }
    if (refocusId.current) {
      rowOf(refocusId.current)
        ?.querySelector<HTMLElement>("[data-grip]")
        ?.focus();
      refocusId.current = null;
    }
  });

  useEffect(() => () => stopDrag.current?.(), []);

  // Follows the pointer and swaps places with a neighbor as soon as the row
  // covers half of it, so the others make room while dragging.
  function dragTo(clientY: number) {
    const state = drag.current;
    const row = state && rowOf(state.id);
    const list = listRef.current;
    if (!state || !row || !list) return;
    const rowRect = row.getBoundingClientRect();
    const listRect = list.getBoundingClientRect();
    const naturalTop = rowRect.top - state.offset;
    state.visualTop = Math.min(
      Math.max(clientY - state.grabOffset, listRect.top),
      listRect.bottom - rowRect.height
    );
    state.offset = state.visualTop - naturalTop;
    row.style.transform = `translateY(${state.offset}px)`;

    if (state.swapping) return;
    const { roles: current, onMove: move } = latest.current;
    const index = current.findIndex((role) => role.id === state.id);
    const direction = state.offset > 0 ? 1 : -1;
    const neighbor = current[index + direction];
    const neighborRow = neighbor && rowOf(neighbor.id);
    if (neighborRow && Math.abs(state.offset) > neighborRow.offsetHeight / 2) {
      state.swapping = true;
      move(state.id, direction);
    }
  }

  function startDrag(event: React.PointerEvent<HTMLButtonElement>, id: string) {
    // One row at a time, with the main button or one finger.
    if (drag.current || event.button !== 0 || !event.isPrimary) return;
    const row = rowOf(id);
    if (!row) return;
    event.preventDefault();
    const rect = row.getBoundingClientRect();
    const state: RowDrag = {
      id,
      pointerId: event.pointerId,
      grabOffset: event.clientY - rect.top,
      visualTop: rect.top,
      offset: 0,
      swapping: false,
    };
    drag.current = state;
    setDraggingId(id);
    document.documentElement.style.cursor = "grabbing";

    // On the window rather than with pointer capture: reordering moves the
    // row in the DOM, which would end a capture.
    function onPointerMove(moveEvent: PointerEvent) {
      if (moveEvent.pointerId === state.pointerId) dragTo(moveEvent.clientY);
    }
    function onPointerEnd(endEvent: PointerEvent) {
      if (endEvent.pointerId === state.pointerId) finish();
    }
    function finish() {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerEnd);
      window.removeEventListener("pointercancel", onPointerEnd);
      document.documentElement.style.cursor = "";
      stopDrag.current = null;
      drag.current = null;
      setDraggingId(null);
      // Settles into its place from wherever it was let go.
      const row = rowOf(state.id);
      if (row) {
        row.style.transform = "";
        if (!prefersReducedMotion() && Math.abs(state.offset) > 0.5)
          row.animate(
            [{ transform: `translateY(${state.offset}px)` }, { transform: "none" }],
            { duration: 200, easing: EASE_OUT }
          );
      }
      announcePosition(state.id);
    }
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerEnd);
    window.addEventListener("pointercancel", onPointerEnd);
    stopDrag.current = finish;
  }

  function moveWithKeyboard(event: React.KeyboardEvent, role: RoleConfig) {
    const direction =
      event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    if (direction === 0) return;
    event.preventDefault();
    const index = roles.findIndex((current) => current.id === role.id);
    if (!roles[index + direction]) return;
    refocusId.current = role.id;
    onMove(role.id, direction);
    setAnnouncement(
      `${displayLabel(role)}: Position ${index + direction + 1} von ${roles.length}`
    );
  }

  // The row leaves first, then the rows below close the gap.
  function remove(role: RoleConfig) {
    const row = rowOf(role.id);
    if (!row) return onRemove(role.id);
    if (leaving.current.has(role.id)) return;
    leaving.current.add(role.id);
    animateOut([row]).finished.then(() => {
      leaving.current.delete(role.id);
      onRemove(role.id);
    });
  }

  const hintId = `role-grip-hint-${singing ? "singing" : "instruments"}`;

  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      <p id={hintId} className="sr-only">
        Ziehen oder mit den Pfeiltasten nach oben und unten verschieben.
      </p>
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
      {roles.length > 0 && (
        // Room above and below, so a lifted row's shadow is not cut off.
        <div className="scroll-x -mx-1 -my-1 px-1 py-1">
          <div className="min-w-[36rem] text-sm">
            <div className={`${ROLE_GRID} pb-1.5 text-xs font-medium text-slate-500`}>
              <span />
              <span className="pr-2">Rolle</span>
              <span className="px-1 text-center">Mind.</span>
              <span className="px-1 text-center">Max.</span>
              <span className="px-1 text-center">MD möglich</span>
              <span className="sr-only">Aktionen</span>
            </div>
            <div ref={listRef}>
              <Flip flipKey={roles.map((role) => role.id).join("|")}>
                {roles.map((role) => {
                  const name = displayLabel(role);
                  const isDragging = draggingId === role.id;
                  return (
                    <div
                      key={role.id}
                      data-flip-id={role.id}
                      data-dragging={isDragging ? "" : undefined}
                      className={`${ROLE_GRID} rounded-lg py-1 transition-[background-color,box-shadow] duration-150 ease-out-quart ${
                        isDragging
                          ? "relative z-10 bg-surface shadow-[0_0_0_1px_rgb(var(--slate-200)),0_8px_20px_-6px_rgb(15_23_42/0.22)]"
                          : ""
                      }`}
                    >
                      <div className="flex justify-center">
                        <button
                          type="button"
                          data-grip
                          aria-label={`${name} verschieben`}
                          aria-describedby={hintId}
                          title="Ziehen zum Verschieben"
                          onPointerDown={(event) => startDrag(event, role.id)}
                          onKeyDown={(event) => moveWithKeyboard(event, role)}
                          className={`grid h-8 w-6 touch-none place-items-center rounded text-slate-400 transition-colors duration-150 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60 ${
                            isDragging
                              ? "cursor-grabbing text-slate-700"
                              : "cursor-grab"
                          }`}
                        >
                          <GripVertical className="h-4 w-4" aria-hidden />
                        </button>
                      </div>
                      <div className="pr-2">
                        <input
                          className="input input-compact"
                          value={role.label}
                          maxLength={MAX_ROLE_LABEL_LENGTH}
                          placeholder={singing ? "z.B. Chor" : "z.B. Cello"}
                          aria-label="Name der Rolle"
                          autoFocus={role.id === focusRoleId}
                          onChange={(event) =>
                            onUpdate(role.id, { label: event.target.value })
                          }
                        />
                      </div>
                      <div className="flex justify-center px-1">
                        <Stepper
                          value={role.min}
                          min={0}
                          max={MAX_PEOPLE_PER_ROLE}
                          label={`${name}: Mindestanzahl`}
                          onChange={(value) => onUpdateMin(role, value)}
                        />
                      </div>
                      <div className="flex justify-center px-1">
                        <Stepper
                          value={role.max}
                          min={1}
                          max={MAX_PEOPLE_PER_ROLE}
                          label={`${name}: Höchstanzahl`}
                          onChange={(value) => onUpdateMax(role, value)}
                        />
                      </div>
                      <div className="flex justify-center px-1">
                        <input
                          type="checkbox"
                          className="checkbox"
                          checked={role.canMd}
                          aria-label={`${name}: MD möglich`}
                          onChange={(event) =>
                            onUpdate(role.id, { canMd: event.target.checked })
                          }
                        />
                      </div>
                      <div className="flex justify-end pl-2">
                        {/* The label slides out on hover, the icon alone is
                            enough the rest of the time. */}
                        <button
                          type="button"
                          onClick={() => remove(role)}
                          aria-label={`${name} entfernen`}
                          className="expand-trigger btn btn-ghost h-8 gap-0 px-2 hover:bg-red-50 hover:text-red-700"
                        >
                          <Trash2 aria-hidden />
                          <span className="expand-label" aria-hidden>
                            <span className="pl-1.5">Entfernen</span>
                          </span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </Flip>
            </div>
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <button
          type="button"
          onClick={onAdd}
          disabled={!canAdd}
          className="btn btn-ghost btn-sm -ml-2.5 text-indigo-700 hover:bg-indigo-50 hover:text-indigo-800"
        >
          <Plus aria-hidden />
          {singing ? "Gesangsrolle hinzufügen" : "Instrument hinzufügen"}
        </button>
        {removedRole && (
          <p
            key={removedRole.id}
            role="status"
            className="flex animate-pop-in items-center gap-1 text-[13px] text-slate-600"
          >
            «{displayLabel(removedRole)}» entfernt
            <button
              type="button"
              onClick={onUndoRemove}
              className="btn btn-ghost btn-sm text-indigo-700 hover:bg-indigo-50 hover:text-indigo-800"
            >
              <Undo2 aria-hidden />
              Rückgängig
            </button>
          </p>
        )}
      </div>
    </section>
  );
}
