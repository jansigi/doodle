"use client";

import { useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import {
  CalendarDays,
  Check,
  ChevronDown,
  ChevronUp,
  ChevronsUpDown,
  Download,
  Guitar,
  Link as LinkIcon,
  LoaderCircle,
  Lock,
  Pencil,
  RotateCcw,
  Trash2,
  TriangleAlert,
  Users,
} from "lucide-react";
import type {
  DateAssignment,
  LineupConfig,
  Plan,
  RoleId,
} from "@/lib/types";
import {
  formatDateGerman,
  mdEnabled,
  roleLabel,
} from "@/lib/roles";
import type { PersonPlanStats } from "@/lib/stats";
import { collectPlanStats, median } from "@/lib/stats";
import { collectPlanWarnings } from "@/lib/planner";
import type { PlanChange } from "@/lib/plan-diff";
import { normalizePlan } from "@/lib/migrate";
import { collectPlanChanges } from "@/lib/plan-diff";
import { downloadAvailabilityCsv } from "@/lib/csv";
import { downloadAvailabilityExcel } from "@/lib/excel";
import { downloadPlanPdf } from "@/lib/pdf";
import {
  ConfirmDialog,
  Dialog,
  DialogFooter,
  DialogHeader,
  EmptyState,
  TabBar,
  panelId,
  tabId,
} from "../../../ui";
import {
  AnimatedNumber,
  Flip,
  Spotlight,
  Swap,
  animateOut,
  inertWhen,
  useEnterFrom,
  useMagnetic,
} from "../../../motion";
import { DateAdder, DateList } from "../../../date-editor";
import { LineupEditorDialog } from "../../../lineup-editor";
import type { AdminParticipant } from "./plan-controls";
import { AvailabilityMark, MdSelect, RoleSlotSelects } from "./plan-controls";
import {
  AvailabilityViews,
  PlanDateView,
  defaultFocusDate,
} from "./date-views";

interface AdminDoodle {
  id: string;
  title: string;
  status: "open" | "closed";
  dates: string[];
  config: LineupConfig;
  plan: Plan | null;
  warnings: string[] | null;
}

interface AdminResponse {
  doodle: AdminDoodle;
  participants: AdminParticipant[];
}

type AdminTab = "plan" | "stats" | "availability";

const ADMIN_TABS: readonly AdminTab[] = ["plan", "stats", "availability"];

// What the undo toast can take back: a regenerated plan, or a deleted entry
// together with its place in the list.
type UndoAction =
  | { kind: "regenerate"; plan: Plan }
  | { kind: "delete"; participant: AdminParticipant; index: number };

const TAB_LABELS: Record<AdminTab, string> = {
  plan: "Plan",
  stats: "Einsätze",
  availability: "Verfügbarkeiten",
};

function plural(count: number, singular: string, pluralForm: string): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

export default function AdminPage() {
  const { id } = useParams<{ id: string }>();
  const [password, setPassword] = useState("");
  const [loggedIn, setLoggedIn] = useState(false);
  const [doodle, setDoodle] = useState<AdminDoodle | null>(null);
  const [participants, setParticipants] = useState<AdminParticipant[]>([]);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The action currently in flight, so only its button shows a spinner.
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<AdminTab>("plan");
  const [showRegenerateConfirm, setShowRegenerateConfirm] = useState(false);
  const [showSaveConfirm, setShowSaveConfirm] = useState(false);
  const [editingDates, setEditingDates] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [editingLineup, setEditingLineup] = useState(false);
  // The id gives every offer its own toast, so the countdown starts over.
  const [undo, setUndo] = useState<{ id: number; action: UndoAction } | null>(
    null
  );
  const [undoSecondsLeft, setUndoSecondsLeft] = useState(0);
  const undoCount = useRef(0);
  const deleting = useRef(new Set<string>());
  const tabEnter = useEnterFrom(ADMIN_TABS, activeTab);
  const loginButtonRef = useMagnetic<HTMLButtonElement>();
  // The date shown in the phone views, shared by the plan and the
  // availability so switching tabs keeps it. null until one is picked.
  const [focusDate, setFocusDate] = useState<string | null>(null);
  const busy = busyAction !== null;

  useEffect(() => {
    const storedPassword = sessionStorage.getItem(`doodle-admin-${id}`);
    if (storedPassword) {
      setPassword(storedPassword);
      callAdmin("login", storedPassword);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Counts down the undo window. At zero the offer is dropped, so the toast
  // disappears and the change becomes final.
  useEffect(() => {
    if (!undo) return;
    if (undoSecondsLeft <= 0) {
      setUndo(null);
      return;
    }
    const timer = setTimeout(
      () => setUndoSecondsLeft((seconds) => seconds - 1),
      1000
    );
    return () => clearTimeout(timer);
  }, [undo, undoSecondsLeft]);

  function offerUndo(action: UndoAction) {
    undoCount.current += 1;
    setUndo({ id: undoCount.current, action });
    setUndoSecondsLeft(10);
  }

  // A regeneration cannot be undone once the plan it would bring back no
  // longer fits the dates or the lineup.
  function dropRegenerateUndo() {
    setUndo((current) =>
      current?.action.kind === "regenerate" ? null : current
    );
  }

  async function callAdmin(
    action: string,
    passwordOverride?: string,
    extra?: Record<string, unknown>
  ): Promise<AdminResponse | null> {
    setError(null);
    setBusyAction(action);
    const usedPassword = passwordOverride ?? password;
    const response = await fetch(`/api/doodles/${id}/admin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: usedPassword, action, ...extra }),
    });
    const result = await response.json();
    setBusyAction(null);
    if (!response.ok) {
      setError(result.error ?? "Unbekannter Fehler");
      if (response.status === 401)
        sessionStorage.removeItem(`doodle-admin-${id}`);
      return null;
    }
    sessionStorage.setItem(`doodle-admin-${id}`, usedPassword);
    setLoggedIn(true);
    setDoodle(result.doodle);
    setParticipants(result.participants);
    setPlan(result.doodle.plan);
    return result;
  }

  async function handleSaveConfirm() {
    setShowSaveConfirm(false);
    await callAdmin("updatePlan", undefined, { plan });
  }

  async function handleRegenerateConfirm() {
    setShowRegenerateConfirm(false);
    const previousPlan = doodle?.plan ?? null;
    const success = await callAdmin("regenerate");
    if (success && previousPlan)
      offerUndo({ kind: "regenerate", plan: previousPlan });
  }

  function insertParticipant(participant: AdminParticipant, index: number) {
    setParticipants((current) => {
      if (current.some((existing) => existing.name === participant.name))
        return current;
      const updated = [...current];
      updated.splice(Math.min(index, updated.length), 0, participant);
      return updated;
    });
  }

  // No confirmation: the entry leaves right away (in whichever view shows
  // it, the others close the gap) and the toast offers to bring it back.
  async function handleDelete(participantName: string) {
    const index = participants.findIndex(
      (participant) => participant.name === participantName
    );
    if (index < 0 || deleting.current.has(participantName)) return;
    deleting.current.add(participantName);
    const participant = participants[index];
    await animateOut(
      document.querySelectorAll(`[data-entry="${CSS.escape(participantName)}"]`)
    ).finished;
    setParticipants((current) =>
      current.filter((existing) => existing.name !== participantName)
    );
    const result = await callAdmin("deleteParticipant", undefined, {
      participantName,
    });
    deleting.current.delete(participantName);
    // Not deleted after all: back where it was.
    if (!result) return insertParticipant(participant, index);
    offerUndo({ kind: "delete", participant, index });
  }

  async function handleUndo() {
    if (!undo) return;
    const { action } = undo;
    setUndo(null);
    if (action.kind === "regenerate") {
      // The hints belonging to the restored plan are derived server-side.
      await callAdmin("updatePlan", undefined, { plan: action.plan });
      return;
    }
    // Back in its old place right away, the server follows.
    insertParticipant(action.participant, action.index);
    const result = await callAdmin("restoreParticipant", undefined, {
      participant: action.participant,
    });
    if (!result)
      setParticipants((current) =>
        current.filter(
          (existing) => existing.name !== action.participant.name
        )
      );
  }

  // Unsaved edits in the plan survive a change of the dates or the title:
  // the remaining dates keep their edited version, removed dates drop out,
  // new ones start empty.
  function keepPlanEdits(editedPlan: Plan | null, result: AdminResponse) {
    const savedPlan = result.doodle.plan;
    if (editedPlan && savedPlan)
      setPlan(
        Object.fromEntries(
          result.doodle.dates.map((date) => [
            date,
            editedPlan[date] ?? savedPlan[date],
          ])
        )
      );
  }

  async function handleSaveDates(dates: string[]) {
    const editedPlan = plan;
    const result = await callAdmin("updateDates", undefined, { dates });
    if (!result) return;
    setEditingDates(false);
    // The undo of a regeneration would bring back the plan of the old dates.
    dropRegenerateUndo();
    keepPlanEdits(editedPlan, result);
  }

  // Unsaved edits in the plan survive a new lineup as well: columns of
  // removed roles drop out, new roles start empty.
  async function handleSaveLineup(config: LineupConfig) {
    const editedPlan = plan;
    const result = await callAdmin("updateConfig", undefined, { config });
    if (!result) return;
    setEditingLineup(false);
    // The undo of a regeneration would bring back a plan of the old lineup.
    dropRegenerateUndo();
    if (editedPlan && result.doodle.plan)
      setPlan(normalizePlan(editedPlan, result.doodle.config));
  }

  async function handleSaveTitle(title: string) {
    const editedPlan = plan;
    const result = await callAdmin("updateTitle", undefined, { title });
    if (!result) return;
    setEditingTitle(false);
    keepPlanEdits(editedPlan, result);
  }

  function updateAssignment(date: string, updated: DateAssignment) {
    if (!plan) return;
    setPlan({ ...plan, [date]: updated });
  }

  if (!loggedIn) {
    return (
      <div className="mx-auto max-w-sm animate-rise-in sm:pt-8">
        <span className="grid h-11 w-11 place-items-center rounded-full bg-surface text-slate-600 shadow-card ring-1 ring-slate-200">
          <Lock className="h-5 w-5" aria-hidden />
        </span>
        <h1 className="mt-5 text-2xl font-semibold tracking-tight">
          Admin-Bereich
        </h1>
        <p className="mt-1.5 text-[15px] leading-relaxed text-slate-600">
          Gib das Passwort ein, das du beim Erstellen des Doodles festgelegt
          hast.
        </p>
        <form
          className="mt-8 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            callAdmin("login");
          }}
        >
          <div className="space-y-1.5">
            <label className="field-label" htmlFor="admin-password">
              Passwort
            </label>
            <input
              id="admin-password"
              type="password"
              autoComplete="current-password"
              autoFocus
              className="input"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
          {error && (
            <p role="alert" className="flex items-center gap-1.5 text-sm text-red-700">
              <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden />
              {error}
            </p>
          )}
          <button
            ref={loginButtonRef}
            type="submit"
            disabled={busy || !password}
            className="btn btn-primary btn-lg w-full"
          >
            {busy ? (
              <>
                <LoaderCircle className="animate-spin" aria-hidden />
                Wird geprüft…
              </>
            ) : (
              "Anmelden"
            )}
          </button>
        </form>
      </div>
    );
  }

  if (!doodle)
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="skeleton h-8 w-1/3" />
        <div className="skeleton h-4 w-1/4" />
        <div className="skeleton mt-8 h-64 w-full" />
      </div>
    );

  // Everything the admin changed since the last save. Editing a slot back to
  // its stored value makes it disappear from this list again.
  const planChanges = collectPlanChanges(
    doodle.dates,
    doodle.plan,
    plan,
    doodle.config
  );
  const bandUrl =
    typeof window !== "undefined" ? `${window.location.origin}/d/${id}` : "";
  const shownDate =
    focusDate && doodle.dates.includes(focusDate)
      ? focusDate
      : defaultFocusDate(doodle.dates);

  return (
    // Flex column instead of space-y: the fixed overlays below are out of
    // flow, so they get no gap - `space-y-*` would give them a top margin and
    // shift the whole backdrop down.
    <div
      className={`flex flex-col gap-6 ${planChanges.length > 0 ? "max-md:pb-24" : ""}`}
    >
      {/* The actions share the title's row and the facts get the full width
          below, so the layout stays the same whether two or four buttons
          are shown. On phones: title, facts, then the actions. */}
      <div className="grid gap-x-6 gap-y-3 [grid-template-areas:'title'_'facts'_'actions'] sm:grid-cols-[minmax(0,1fr)_auto] sm:[grid-template-areas:'title_actions'_'facts_facts']">
        <div className="flex min-w-0 items-start gap-1 [grid-area:title]">
          {/* Line height of a button, so a one-line title sits level with
              the actions. */}
          <h1 className="min-w-0 break-words text-2xl font-semibold leading-9 tracking-tight">
            {doodle.title}
          </h1>
          {/* The label slides out of the pencil when someone points at it. */}
          <button
            type="button"
            onClick={() => {
              setError(null);
              setEditingTitle(true);
            }}
            disabled={busy}
            aria-label="Titel ändern"
            className="expand-trigger btn btn-ghost mt-0.5 h-8 shrink-0 gap-0 px-2 text-slate-400 hover:text-slate-700"
          >
            <Pencil aria-hidden />
            <span className="expand-label" aria-hidden>
              <span className="pl-1.5 text-[13px]">Titel ändern</span>
            </span>
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-slate-600 [grid-area:facts]">
          {doodle.status === "open" ? (
            <span className="badge badge-green">
              <span className="h-1.5 w-1.5 rounded-full bg-green-600" aria-hidden />
              Offen
            </span>
          ) : (
            <span className="badge badge-neutral">
              <Lock className="h-3 w-3" aria-hidden />
              Geschlossen
            </span>
          )}
          <span className="flex items-center gap-1.5">
            <Users className="h-4 w-4 text-slate-500" aria-hidden />
            <span>
              <AnimatedNumber value={participants.length} />{" "}
              {participants.length === 1 ? "Person" : "Personen"}
            </span>
          </span>
          <EditableFact
            icon={<CalendarDays aria-hidden />}
            count={doodle.dates.length}
            singular="Termin"
            pluralForm="Termine"
            action="Termine bearbeiten"
            disabled={busy}
            onClick={() => {
              setError(null);
              setEditingDates(true);
            }}
          />
          <EditableFact
            icon={<Guitar aria-hidden />}
            count={doodle.config.roles.length}
            singular="Rolle"
            pluralForm="Rollen"
            action="Besetzung bearbeiten"
            disabled={busy}
            onClick={() => {
              setError(null);
              setEditingLineup(true);
            }}
          />
        </div>
        {/* On phones the buttons share each row, so they line up. */}
        <div className="flex flex-wrap items-center gap-2 [grid-area:actions] max-sm:[&>*]:flex-auto sm:justify-end">
          <CopyLinkButton url={bandUrl} />
          {doodle.status === "open" ? (
            <button
              type="button"
              onClick={() => callAdmin("close")}
              disabled={busy}
              className="btn btn-primary"
            >
              {busyAction === "close" && (
                <LoaderCircle className="animate-spin" aria-hidden />
              )}
              {/* An existing plan survives closing - only the first close
                  creates one. */}
              {plan ? "Schliessen" : "Schliessen & Plan erstellen"}
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => callAdmin("reopen")}
                disabled={busy}
                className="btn btn-secondary"
              >
                {busyAction === "reopen" && (
                  <LoaderCircle className="animate-spin" aria-hidden />
                )}
                Wieder öffnen
              </button>
              {/* Amber, like the confirmation dialog: this overwrites the
                  whole plan and should not read as a harmless action. */}
              <button
                type="button"
                onClick={() => setShowRegenerateConfirm(true)}
                disabled={busy}
                className="btn btn-warning"
              >
                <Swap
                  active={busyAction === "regenerate" ? "busy" : "idle"}
                  items={{
                    idle: <RotateCcw aria-hidden />,
                    busy: <LoaderCircle className="animate-spin" aria-hidden />,
                  }}
                />
                Plan neu generieren
              </button>
            </>
          )}
          {planChanges.length > 0 && (
            <button
              type="button"
              onClick={() => setShowSaveConfirm(true)}
              disabled={busy}
              className="btn btn-success hidden animate-pop-in md:inline-flex"
            >
              <Swap
                active={busyAction === "updatePlan" ? "busy" : "idle"}
                items={{
                  idle: <Check aria-hidden />,
                  busy: <LoaderCircle className="animate-spin" aria-hidden />,
                }}
              />
              <span>
                <AnimatedNumber value={planChanges.length} />{" "}
                {planChanges.length === 1 ? "Änderung" : "Änderungen"} speichern
              </span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <p
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden />
          {error}
        </p>
      )}

      {/* Without a plan there is only one thing to look at, so the tab bar
          would just be noise. */}
      {plan && (
        <TabBar
          tabs={[
            { id: "plan", label: TAB_LABELS.plan },
            { id: "stats", label: TAB_LABELS.stats },
            {
              id: "availability",
              label: TAB_LABELS.availability,
              count: participants.length,
            },
          ]}
          active={activeTab}
          idPrefix="admin"
          label="Ansicht"
          onSelect={setActiveTab}
        />
      )}

      {plan && activeTab === "plan" && (
        <div
          role="tabpanel"
          id={panelId("admin", "plan")}
          aria-labelledby={tabId("admin", "plan")}
          // Gap instead of space-y: the hints are hidden on phones and must
          // not leave their spacing behind.
          className={`flex flex-col gap-6 ${tabEnter}`}
        >
          {doodle.warnings && doodle.warnings.length > 0 && (
            // Phones show the hints at each date instead.
            <div className="hidden md:block">
              <WarningsAccordion warnings={doodle.warnings} />
            </div>
          )}
          <PlanEditor
            dates={doodle.dates}
            config={doodle.config}
            plan={plan}
            participants={participants}
            focusDate={shownDate}
            onFocusDate={setFocusDate}
            onDownloadPdf={() =>
              downloadPlanPdf(doodle.title, plan, doodle.config)
            }
            onChange={updateAssignment}
          />
        </div>
      )}

      {plan && activeTab === "stats" && (
        <div
          role="tabpanel"
          id={panelId("admin", "stats")}
          aria-labelledby={tabId("admin", "stats")}
          className={tabEnter}
        >
          <PlanStatistics
            dates={doodle.dates}
            config={doodle.config}
            plan={plan}
            participants={participants}
          />
        </div>
      )}

      {(!plan || activeTab === "availability") && (
        <div
          role="tabpanel"
          id={panelId("admin", "availability")}
          aria-labelledby={tabId("admin", "availability")}
          className={plan ? tabEnter : ""}
        >
          <AvailabilityMatrix
            plan={plan}
            focusDate={shownDate}
            onFocusDate={setFocusDate}
            title={doodle.title}
            doodleId={doodle.id}
            bandUrl={bandUrl}
            status={doodle.status}
            dates={doodle.dates}
            config={doodle.config}
            participants={participants}
            busy={busy}
            onDelete={handleDelete}
          />
        </div>
      )}

      {showRegenerateConfirm && (
        <ConfirmDialog
          title="Plan wirklich neu generieren?"
          description={
            <>
              <p>
                Der komplette Plan wird überschrieben und durch eine neue
                Zuteilung ersetzt. Bereits gespeicherte Änderungen gehen dabei
                verloren.
              </p>
              {planChanges.length > 0 && (
                <p className="mt-2 font-medium text-amber-800">
                  {planChanges.length === 1
                    ? "Du hast 1 ungespeicherte Änderung im Plan - auch diese geht verloren."
                    : `Du hast ${planChanges.length} ungespeicherte Änderungen im Plan - auch diese gehen verloren.`}
                </p>
              )}
            </>
          }
          confirmLabel="Plan überschreiben"
          tone="caution"
          onCancel={() => setShowRegenerateConfirm(false)}
          onConfirm={handleRegenerateConfirm}
        />
      )}

      {editingDates && (
        <DatesEditorDialog
          savedDates={doodle.dates}
          status={doodle.status}
          plan={doodle.plan}
          participantCount={participants.length}
          busy={busyAction === "updateDates"}
          error={error}
          onCancel={() => {
            setEditingDates(false);
            setError(null);
          }}
          onSave={handleSaveDates}
        />
      )}

      {editingLineup && (
        <LineupEditorDialog
          initial={doodle.config}
          applyLabel="Speichern"
          busy={busyAction === "updateConfig"}
          error={error}
          notes={(removedRoles) => {
            const affected = removedRoles
              .map((role) => ({
                role,
                chosenBy: participants.filter((participant) =>
                  participant.roles.includes(role.id)
                ).length,
                planned: Object.values(plan ?? {}).some(
                  (assignment) => (assignment.slots[role.id] ?? []).length > 0
                ),
              }))
              .filter(({ chosenBy, planned }) => chosenBy > 0 || planned);
            if (affected.length === 0) return null;
            return affected.map(({ role, chosenBy, planned }) => (
              <p key={role.id}>
                «{role.label}» wird entfernt.
                {chosenBy > 0 &&
                  ` ${plural(chosenBy, "Person hat", "Personen haben")} die Rolle gewählt, diese Angabe fällt weg.`}
                {planned && " Im Plan verschwindet die Spalte samt Einteilung."}
              </p>
            ));
          }}
          onCancel={() => {
            setEditingLineup(false);
            setError(null);
          }}
          onApply={handleSaveLineup}
        />
      )}

      {editingTitle && (
        <TitleEditorDialog
          savedTitle={doodle.title}
          busy={busyAction === "updateTitle"}
          error={error}
          onCancel={() => {
            setEditingTitle(false);
            setError(null);
          }}
          onSave={handleSaveTitle}
        />
      )}

      {showSaveConfirm && (
        <SaveConfirmDialog
          changes={planChanges}
          onCancel={() => setShowSaveConfirm(false)}
          onConfirm={handleSaveConfirm}
        />
      )}

      {undo && (
        <UndoToast
          key={undo.id}
          message={
            undo.action.kind === "regenerate"
              ? "Plan wurde neu generiert."
              : `Eintrag von «${undo.action.participant.name}» gelöscht.`
          }
          icon={
            undo.action.kind === "regenerate" ? (
              <Check className="h-4 w-4 shrink-0 text-green-400 dark:text-green-700" aria-hidden />
            ) : (
              <Trash2 className="h-4 w-4 shrink-0 text-white/60" aria-hidden />
            )
          }
          secondsLeft={undoSecondsLeft}
          onUndo={handleUndo}
        />
      )}

      {/* On phones the save button of the header is far away from the date
          being edited, so unsaved changes get a bar at the bottom edge. */}
      {planChanges.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-bar animate-rise-in border-t border-slate-200 bg-surface px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 md:hidden">
          <div className="flex items-center gap-4">
            <p className="min-w-0 flex-1 text-sm text-slate-600">
              <span className="font-medium text-slate-900">
                <AnimatedNumber value={planChanges.length} />
              </span>{" "}
              {planChanges.length === 1
                ? "ungespeicherte Änderung"
                : "ungespeicherte Änderungen"}
            </p>
            <button
              type="button"
              onClick={() => setShowSaveConfirm(true)}
              disabled={busy}
              className="btn btn-success btn-lg"
            >
              <Swap
                active={busyAction === "updatePlan" ? "busy" : "idle"}
                items={{
                  idle: <Check aria-hidden />,
                  busy: <LoaderCircle className="animate-spin" aria-hidden />,
                }}
              />
              Speichern
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// A fact in the header that opens its editor: the whole fact is the button,
// and the small pencil marks it as editable, like the one next to the title.
function EditableFact({
  icon,
  count,
  singular,
  pluralForm,
  action,
  disabled,
  onClick,
}: {
  icon: React.ReactNode;
  count: number;
  singular: string;
  pluralForm: string;
  // What clicking does, for the tooltip.
  action: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={action}
      aria-label={`${plural(count, singular, pluralForm)} bearbeiten`}
      className="group -mx-1.5 flex items-center gap-1.5 rounded-md px-1.5 py-0.5 transition-colors duration-150 ease-out-quart hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60 disabled:pointer-events-none disabled:opacity-50"
    >
      <span className="flex text-slate-500 [&_svg]:h-4 [&_svg]:w-4">{icon}</span>
      <span aria-hidden>
        <AnimatedNumber value={count} /> {count === 1 ? singular : pluralForm}
      </span>
      <Pencil
        className="h-3 w-3 text-slate-400 transition-colors group-hover:text-slate-600"
        aria-hidden
      />
    </button>
  );
}

function CopyLinkButton({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard.writeText(url);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }}
      className="btn btn-secondary"
    >
      {/* Morphs into the confirmation and back, at the width of the longer
          label so the button does not jump. */}
      <Swap
        kind="content"
        active={copied ? "copied" : "idle"}
        items={{
          idle: (
            <>
              <LinkIcon aria-hidden />
              Band-Link kopieren
            </>
          ),
          copied: (
            <>
              <Check className="text-green-700" aria-hidden />
              Kopiert
            </>
          ),
        }}
      />
    </button>
  );
}

// Saving is confirmed the same way as regenerating, but here the dialog can
// name every change instead of just warning about them.
function SaveConfirmDialog({
  changes,
  onCancel,
  onConfirm,
}: {
  changes: PlanChange[];
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog labelledBy="save-confirm-title" size="md" onClose={onCancel}>
      <DialogHeader
        id="save-confirm-title"
        title={
          changes.length === 1
            ? "1 Änderung speichern?"
            : `${changes.length} Änderungen speichern?`
        }
        description="Diese Anpassungen werden in den Plan übernommen. Die Hinweise werden dabei neu berechnet."
      />
      <ul className="mx-6 mb-5 max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
        {changes.map((change, index) => (
          <li
            key={`${change.date}-${change.slot}-${index}`}
            className="grid grid-cols-[5.5rem_1fr] gap-x-3 px-3 py-2.5 text-sm"
          >
            <span className="font-medium tabular-nums text-slate-900">
              {formatDateGerman(change.date).slice(0, -5)}
            </span>
            <span className="min-w-0">
              <span className="block text-xs text-slate-500">{change.slot}</span>
              <span className="block text-slate-800">{change.description}</span>
            </span>
          </li>
        ))}
      </ul>
      <DialogFooter>
        <button type="button" onClick={onCancel} className="btn btn-secondary">
          Abbrechen
        </button>
        <button type="button" onClick={onConfirm} className="btn btn-success">
          Speichern
        </button>
      </DialogFooter>
    </Dialog>
  );
}

function hasAssignment(assignment: DateAssignment | undefined): boolean {
  if (!assignment) return false;
  return (
    assignment.md !== null ||
    Object.values(assignment.slots).some((names) => names.length > 0)
  );
}

// Adds or removes celebrations after the doodle was created. Nothing is
// stored before «Speichern», and the notes say what the change means for the
// plan and the answers of the band.
function DatesEditorDialog({
  savedDates,
  status,
  plan,
  participantCount,
  busy,
  error,
  onCancel,
  onSave,
}: {
  savedDates: string[];
  status: "open" | "closed";
  // The stored plan, to name the assignments a removal deletes.
  plan: Plan | null;
  participantCount: number;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onSave: (dates: string[]) => void;
}) {
  const [dates, setDates] = useState(savedDates);
  const added = dates.filter((date) => !savedDates.includes(date));
  const removed = savedDates.filter((date) => !dates.includes(date));
  const removedAssigned = removed.filter((date) => hasAssignment(plan?.[date]));
  const changed = added.length > 0 || removed.length > 0;

  function addDates(newDates: string[]) {
    setDates((current) => [...new Set([...current, ...newDates])].sort());
  }

  const notes: string[] = [];
  if (added.length > 0) {
    if (status === "closed")
      notes.push(
        "Das Doodle ist geschlossen. Öffne es wieder, damit die Band neue Termine beantworten kann."
      );
    else if (participantCount > 0)
      notes.push(
        "Wer schon eingetragen ist, hat für neue Termine noch keine Antwort und muss den Eintrag ergänzen."
      );
    if (plan)
      notes.push(
        "Im Plan bleiben neue Termine leer, bis du sie von Hand besetzt oder den Plan neu generierst."
      );
  }

  const summary =
    dates.length === 0
      ? "Mindestens ein Termin muss bleiben"
      : !changed
        ? "Keine Änderungen"
        : [
            added.length > 0 && `${added.length} neu`,
            removed.length > 0 && `${removed.length} entfernt`,
          ]
            .filter(Boolean)
            .join(" · ");

  return (
    <Dialog labelledBy="dates-editor-title" size="md" onClose={onCancel}>
      <DialogHeader
        id="dates-editor-title"
        title="Termine bearbeiten"
        description="Füge Celebrations hinzu oder entferne sie. Alle anderen Termine behalten ihre Antworten und ihre Einteilung im Plan."
        onClose={onCancel}
      />
      <div className="flex-1 overflow-y-auto px-6 pb-6">
        <div className="space-y-5">
          <DateAdder onAdd={addDates} />
          <DateList
            dates={dates}
            savedDates={savedDates}
            onRemove={(date) =>
              setDates((current) =>
                current.filter((existing) => existing !== date)
              )
            }
            onRestore={(date) => addDates([date])}
          />
        </div>
        {/* Always rendered, so screen readers announce a note as it appears.
            Empty, it takes no space. */}
        <div aria-live="polite" className="space-y-2 [&:not(:empty)]:mt-5">
          {removedAssigned.length > 0 && (
            <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2.5 text-sm text-amber-900">
              <TriangleAlert
                className="mt-0.5 h-4 w-4 shrink-0 text-amber-700"
                aria-hidden
              />
              {removedAssigned.length === 1
                ? `Am ${formatDateGerman(removedAssigned[0]).slice(0, -5)} ist im Plan schon jemand eingeteilt. Diese Einteilung wird mit dem Termin gelöscht.`
                : `An ${removedAssigned.length} entfernten Terminen ist im Plan schon jemand eingeteilt. Diese Einteilungen werden mit den Terminen gelöscht.`}
            </p>
          )}
          {notes.map((note) => (
            <p key={note} className="text-sm leading-relaxed text-slate-600">
              {note}
            </p>
          ))}
        </div>
      </div>
      <DialogFooter>
        {error ? (
          <p
            role="alert"
            className="mr-auto flex items-start gap-1.5 text-sm text-red-700"
          >
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            {error}
          </p>
        ) : (
          <p className="mr-auto text-sm tabular-nums text-slate-600">
            {summary}
          </p>
        )}
        <button type="button" onClick={onCancel} className="btn btn-secondary">
          Abbrechen
        </button>
        <button
          type="button"
          onClick={() => onSave(dates)}
          disabled={!changed || dates.length === 0 || busy}
          className="btn btn-primary"
        >
          {busy && <LoaderCircle className="animate-spin" aria-hidden />}
          Speichern
        </button>
      </DialogFooter>
    </Dialog>
  );
}

// Renames the doodle. Only the title changes: links, answers and the plan
// stay as they are.
function TitleEditorDialog({
  savedTitle,
  busy,
  error,
  onCancel,
  onSave,
}: {
  savedTitle: string;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onSave: (title: string) => void;
}) {
  const [title, setTitle] = useState(savedTitle);
  const trimmed = title.trim();
  const canSave = trimmed !== "" && trimmed !== savedTitle && !busy;

  return (
    <Dialog labelledBy="title-editor-title" onClose={onCancel}>
      <form
        className="flex min-h-0 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          if (canSave) onSave(trimmed);
        }}
      >
        <DialogHeader
          id="title-editor-title"
          title="Titel ändern"
          description="Die Band sieht den neuen Titel sofort. Links, Antworten und Plan bleiben gleich."
          onClose={onCancel}
        />
        <div className="space-y-1.5 px-6 pb-6">
          <label className="field-label" htmlFor="title-editor-input">
            Titel
          </label>
          <input
            id="title-editor-input"
            className="input"
            autoFocus
            onFocus={(event) => event.currentTarget.select()}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </div>
        <DialogFooter>
          {error && (
            <p
              role="alert"
              className="mr-auto flex items-start gap-1.5 text-sm text-red-700"
            >
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              {error}
            </p>
          )}
          <button type="button" onClick={onCancel} className="btn btn-secondary">
            Abbrechen
          </button>
          <button type="submit" disabled={!canSave} className="btn btn-primary">
            {busy && <LoaderCircle className="animate-spin" aria-hidden />}
            Speichern
          </button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

function UndoToast({
  message,
  icon,
  secondsLeft,
  onUndo,
}: {
  message: string;
  icon: React.ReactNode;
  secondsLeft: number;
  onUndo: () => void;
}) {
  return (
    <div
      role="status"
      className="fixed bottom-6 left-1/2 z-toast w-[min(24rem,calc(100vw-2rem))] -translate-x-1/2"
    >
      {/* Dark in both themes. On the dark page it is lifted one step above
          the surfaces, since slate-900 is a text color there. */}
      <div className="relative animate-rise-in overflow-hidden rounded-lg bg-slate-900 text-sm text-white shadow-dialog dark:bg-raised">
        <div className="flex items-center gap-3 py-2.5 pl-4 pr-2.5">
          {icon}
          <span className="min-w-0 flex-1">{message}</span>
          <button
            type="button"
            onClick={onUndo}
            className="btn btn-sm bg-white/10 text-white hover:bg-white/20 focus-visible:ring-offset-slate-900 dark:focus-visible:ring-offset-raised"
          >
            Rückgängig
            <span className="text-white/60">
              <AnimatedNumber value={secondsLeft} />s
            </span>
          </button>
        </div>
        {/* Shows the remaining undo window at a glance. */}
        <span
          aria-hidden
          className="absolute inset-x-0 bottom-0 h-0.5 origin-left animate-countdown bg-white/30"
        />
      </div>
    </div>
  );
}

function WarningItem({ warning }: { warning: string }) {
  // Hints read "So., 15.11.2026: Bass fehlt".
  const separator = warning.indexOf(": ");
  const date = separator > 0 ? warning.slice(0, separator) : "";
  const message = separator > 0 ? warning.slice(separator + 2) : warning;
  return (
    <li className="flex flex-col gap-x-4 px-4 py-2 text-sm sm:flex-row">
      <span className="shrink-0 font-medium tabular-nums text-amber-950 sm:w-32">
        {date}
      </span>
      <span className="text-amber-900">{message}</span>
    </li>
  );
}

// The first five hints, the rest grows open below them on request.
function WarningsAccordion({ warnings }: { warnings: string[] }) {
  const [expanded, setExpanded] = useState(false);
  const rest = warnings.slice(5);
  return (
    <section className="overflow-hidden rounded-lg border border-amber-200 bg-amber-50/60">
      <h2 className="flex items-center gap-2 px-4 py-3 text-sm font-semibold text-amber-950">
        <TriangleAlert className="h-4 w-4 text-amber-700" aria-hidden />
        <span>
          <AnimatedNumber value={warnings.length} />{" "}
          {warnings.length === 1 ? "Hinweis" : "Hinweise"}
        </span>
      </h2>
      <ul className="divide-y divide-amber-200/60 border-t border-amber-200/60">
        {warnings.slice(0, 5).map((warning) => (
          <WarningItem key={warning} warning={warning} />
        ))}
      </ul>
      {rest.length > 0 && (
        <>
          <div
            id="more-warnings"
            className="collapsible"
            data-open={expanded}
            {...inertWhen(!expanded)}
          >
            <div>
              <ul className="divide-y divide-amber-200/60 border-t border-amber-200/60">
                {rest.map((warning) => (
                  <WarningItem key={warning} warning={warning} />
                ))}
              </ul>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setExpanded(!expanded)}
            aria-expanded={expanded}
            aria-controls="more-warnings"
            className="flex w-full items-center gap-1.5 border-t border-amber-200/60 px-4 py-2 text-left text-sm font-medium text-amber-900 transition-colors hover:bg-amber-100/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-600/50"
          >
            {expanded ? "Weniger anzeigen" : `Alle anzeigen (${rest.length} weitere)`}
            <ChevronDown
              className={`h-4 w-4 transition-transform duration-200 ease-out-quart ${
                expanded ? "rotate-180" : ""
              }`}
              aria-hidden
            />
          </button>
        </>
      )}
    </section>
  );
}

function PlanEditor({
  dates,
  config,
  plan,
  participants,
  focusDate,
  onFocusDate,
  onDownloadPdf,
  onChange,
}: {
  dates: string[];
  config: LineupConfig;
  plan: Plan;
  participants: AdminParticipant[];
  focusDate: string | null;
  onFocusDate: (date: string) => void;
  onDownloadPdf: () => void;
  onChange: (date: string, updated: DateAssignment) => void;
}) {
  const showMd = mdEnabled(config);
  const columnCount = config.roles.length + (showMd ? 1 : 0);
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Phones show a save bar as soon as something changed. */}
        <p className="hidden text-sm text-slate-600 md:block">
          Änderungen werden erst mit «Speichern» übernommen.
        </p>
        <button
          type="button"
          onClick={onDownloadPdf}
          className="btn btn-secondary btn-sm"
        >
          <Download aria-hidden />
          PDF herunterladen
        </button>
      </div>
      {/* Phones show one date at a time instead of the table. */}
      {focusDate && (
        <div className="md:hidden">
          <PlanDateView
            dates={dates}
            config={config}
            plan={plan}
            participants={participants}
            warnings={collectPlanWarnings(dates, participants, plan, config)}
            selected={focusDate}
            onSelect={onFocusDate}
            onChange={onChange}
          />
        </div>
      )}
      {/* Full-bleed: the plan table uses the entire viewport width so all
          role columns stay visible. */}
      <div className="relative left-1/2 hidden w-screen -translate-x-1/2 px-4 sm:px-6 md:block">
        <Spotlight>
          <div className="card scroll-x">
            <table
              className="w-full border-separate border-spacing-0 text-sm"
              // Enough room per column for a name with its status dot.
              style={{ minWidth: `${7 * 16 + columnCount * 156}px` }}
            >
              <thead>
                <tr className="text-left text-xs font-medium text-slate-500">
                  <th className="sticky left-0 z-sticky w-28 border-b border-slate-200 bg-slate-50 px-4 py-2.5 font-medium">
                    Datum
                  </th>
                  {config.roles.map((role) => (
                    <th
                      key={role.id}
                      className="border-b border-slate-200 bg-slate-50 px-1.5 py-2.5 font-medium"
                    >
                      {role.label}
                    </th>
                  ))}
                  {showMd && (
                    <th className="border-b border-slate-200 bg-slate-50 px-1.5 py-2.5 pr-4 font-medium">
                      MD
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {dates.map((date) => {
                  const assignment = plan[date];
                  if (!assignment) return null;
                  return (
                    <PlanRow
                      key={date}
                      date={date}
                      config={config}
                      showMd={showMd}
                      assignment={assignment}
                      participants={participants}
                      onChange={(updated) => onChange(date, updated)}
                    />
                  );
                })}
              </tbody>
            </table>
          </div>
        </Spotlight>
      </div>
      <p className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-600">
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-green-500" /> verfügbar
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-amber-500" /> vielleicht
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-red-500" /> nicht verfügbar
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full border border-dashed border-slate-400" />{" "}
          offen
        </span>
      </p>
    </section>
  );
}

function PlanRow({
  date,
  config,
  showMd,
  assignment,
  participants,
  onChange,
}: {
  date: string;
  config: LineupConfig;
  showMd: boolean;
  assignment: DateAssignment;
  participants: AdminParticipant[];
  onChange: (updated: DateAssignment) => void;
}) {
  const dateObject = new Date(date + "T00:00:00");
  return (
    <tr className="group align-top">
      <td className="sticky left-0 z-sticky whitespace-nowrap border-b border-slate-100 bg-surface px-4 py-2.5 transition-colors group-last:border-b-0 group-hover:bg-slate-50">
        <span className="block text-xs text-slate-500">
          {dateObject.toLocaleDateString("de-CH", { weekday: "long" })}
        </span>
        <span className="font-medium tabular-nums text-slate-900">
          {dateObject.toLocaleDateString("de-CH", {
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
          })}
        </span>
      </td>
      {config.roles.map((role) => (
        <td
          key={role.id}
          className="border-b border-slate-100 px-1.5 py-2 transition-colors group-last:border-b-0 group-hover:bg-slate-50"
        >
          <RoleSlotSelects
            date={date}
            role={role}
            config={config}
            assignment={assignment}
            participants={participants}
            onChange={onChange}
          />
        </td>
      ))}
      {showMd && (
        <td className="border-b border-slate-100 px-1.5 py-2 pr-4 transition-colors group-last:border-b-0 group-hover:bg-slate-50">
          <MdSelect
            date={date}
            config={config}
            assignment={assignment}
            participants={participants}
            onChange={onChange}
          />
        </td>
      )}
    </tr>
  );
}

// Every column of the statistics table can be sorted by. Role columns are
// prefixed so a configured role id can never collide with the fixed ones.
type StatsColumn = "name" | "dateCount" | "mdCount" | `role:${RoleId}`;

function statsValue(person: PersonPlanStats, column: StatsColumn): number {
  if (column === "dateCount") return person.dateCount;
  if (column === "mdCount") return person.mdCount;
  if (column === "name") return 0;
  return person.roleCounts[column.slice("role:".length)] ?? 0;
}

function StatsHeaderCell({
  column,
  label,
  align,
  sort,
  onSort,
}: {
  column: StatsColumn;
  label: string;
  align: "left" | "center";
  sort: { column: StatsColumn; ascending: boolean };
  onSort: (column: StatsColumn) => void;
}) {
  const active = sort.column === column;
  return (
    <th
      scope="col"
      aria-sort={
        active ? (sort.ascending ? "ascending" : "descending") : "none"
      }
      className="whitespace-nowrap border-b border-slate-200 bg-slate-50 px-3 py-2 font-medium first:pl-4 last:pr-4"
    >
      <button
        type="button"
        onClick={() => onSort(column)}
        className={`-mx-1.5 inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60 ${
          align === "center" ? "justify-center" : "justify-start"
        } ${active ? "text-slate-900" : ""}`}
      >
        {label}
        {/* The double chevron turns into one arrow, which flips over when
            the direction changes. */}
        <Swap
          active={active ? "sorted" : "unsorted"}
          items={{
            unsorted: (
              <ChevronsUpDown className="h-3.5 w-3.5 text-slate-400" aria-hidden />
            ),
            sorted: (
              <ChevronUp
                className={`h-3.5 w-3.5 text-indigo-600 transition-transform duration-200 ease-out-quart ${
                  sort.ascending ? "" : "rotate-180"
                }`}
                aria-hidden
              />
            ),
          }}
        />
      </button>
    </th>
  );
}

// Overview of how often each person plays which instrument in the current
// plan. It reads from the edited plan state, so manual changes above are
// reflected immediately.
function PlanStatistics({
  dates,
  config,
  plan,
  participants,
}: {
  dates: string[];
  config: LineupConfig;
  plan: Plan;
  participants: AdminParticipant[];
}) {
  // Names ascending by default, counts descending on first click - that is
  // the direction someone clicking a count column is looking for.
  const [sort, setSort] = useState<{ column: StatsColumn; ascending: boolean }>(
    { column: "name", ascending: true }
  );
  const stats = collectPlanStats(
    plan,
    dates,
    participants.map((participant) => participant.name),
    config
  );
  if (stats.length === 0) return null;

  const showMd = mdEnabled(config);
  // Slots that come on top of another one on the same date and therefore add
  // no celebration of their own.
  const extraSlotLabels = [
    ...(showMd ? ["MD"] : []),
    ...(config.combinations.length > 0 ? ["kombinierte Rollen"] : []),
  ];

  const dateCounts = stats.map((person) => person.dateCount);
  const maxDateCount = Math.max(...dateCounts);
  const totalAssignments = dateCounts.reduce((sum, count) => sum + count, 0);
  const medianCount = median(dateCounts);

  const sortedStats = [...stats].sort((a, b) => {
    const direction = sort.ascending ? 1 : -1;
    if (sort.column === "name")
      return direction * a.name.localeCompare(b.name, "de-CH");
    const difference = statsValue(a, sort.column) - statsValue(b, sort.column);
    // Equal counts stay alphabetical so the order never looks random.
    return difference !== 0
      ? direction * difference
      : a.name.localeCompare(b.name, "de-CH");
  });

  function toggleSort(column: StatsColumn) {
    setSort((current) =>
      current.column === column
        ? { column, ascending: !current.ascending }
        : { column, ascending: column === "name" }
    );
  }

  return (
    <section className="space-y-3">
      <p className="text-sm tabular-nums text-slate-600">
        <span className="font-medium text-slate-900">
          <AnimatedNumber value={totalAssignments} />
        </span>{" "}
        Einsätze auf{" "}
        <span className="font-medium text-slate-900">
          <AnimatedNumber value={stats.length} />
        </span>{" "}
        Personen · Median{" "}
        <span className="font-medium text-slate-900">
          {Number.isInteger(medianCount) ? medianCount : medianCount.toFixed(1)}
        </span>{" "}
        pro Person
      </p>
      {/* Phones: one row per person with the roles as text, sorted with a
          select instead of the column headers. */}
      <div className="space-y-3 md:hidden">
        <label className="flex items-center justify-between gap-3 text-sm text-slate-600">
          Sortieren nach
          <select
            className="select w-auto min-w-[10rem]"
            value={sort.column}
            onChange={(event) => {
              const column = event.target.value as StatsColumn;
              setSort({ column, ascending: column === "name" });
            }}
          >
            <option value="name">Name</option>
            <option value="dateCount">Einsätze</option>
            {config.roles.map((role) => (
              <option key={role.id} value={`role:${role.id}`}>
                {role.label}
              </option>
            ))}
            {showMd && <option value="mdCount">MD</option>}
          </select>
        </label>
        <Flip
          as="ul"
          className="card divide-y divide-slate-100"
          flipKey={sortedStats.map((person) => person.name).join("|")}
        >
          {sortedStats.map((person) => {
            const breakdown = [
              ...config.roles
                .filter((role) => (person.roleCounts[role.id] ?? 0) > 0)
                .map((role) => `${role.label} ${person.roleCounts[role.id]}`),
              ...(showMd && person.mdCount > 0 ? [`MD ${person.mdCount}`] : []),
            ];
            return (
              <li key={person.name} data-flip-id={person.name} className="px-4 py-3">
                <div className="flex items-center gap-3">
                  <p className="min-w-0 flex-1 truncate text-sm font-medium text-slate-900">
                    {person.name}
                    {person.isGuest && (
                      <span className="badge badge-neutral ml-1.5">Gast</span>
                    )}
                  </p>
                  <span className="h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-slate-100">
                    <span
                      className="block h-full rounded-full bg-indigo-500 transition-[width] duration-300 ease-out-quart"
                      style={{
                        width: `${
                          maxDateCount === 0
                            ? 0
                            : (person.dateCount / maxDateCount) * 100
                        }%`,
                      }}
                    />
                  </span>
                  <span
                    className={`w-6 shrink-0 text-right text-sm font-semibold ${
                      person.dateCount === 0 ? "text-slate-400" : "text-slate-900"
                    }`}
                  >
                    <AnimatedNumber value={person.dateCount} />
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-500">
                  {breakdown.length > 0
                    ? breakdown.join(" · ")
                    : "Nicht eingeteilt"}
                </p>
              </li>
            );
          })}
        </Flip>
      </div>
      <Spotlight className="hidden md:block">
        <div className="card scroll-x">
          <table className="w-full border-separate border-spacing-0 text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500">
                <StatsHeaderCell
                  column="name"
                  label="Person"
                  align="left"
                  sort={sort}
                  onSort={toggleSort}
                />
                <StatsHeaderCell
                  column="dateCount"
                  label="Einsätze"
                  align="left"
                  sort={sort}
                  onSort={toggleSort}
                />
                {config.roles.map((role) => (
                  <StatsHeaderCell
                    key={role.id}
                    column={`role:${role.id}`}
                    label={role.label}
                    align="center"
                    sort={sort}
                    onSort={toggleSort}
                  />
                ))}
                {showMd && (
                  <StatsHeaderCell
                    column="mdCount"
                    label="MD"
                    align="center"
                    sort={sort}
                    onSort={toggleSort}
                  />
                )}
              </tr>
            </thead>
            {/* Re-sorting lets every row travel to its new place. */}
            <Flip
              as="tbody"
              flipKey={sortedStats.map((person) => person.name).join("|")}
            >
              {sortedStats.map((person) => (
                <tr key={person.name} data-flip-id={person.name} className="group">
                  <td className="whitespace-nowrap border-b border-slate-100 py-2 pl-4 pr-3 font-medium text-slate-900 transition-colors group-last:border-b-0 group-hover:bg-slate-50">
                    {person.name}
                    {person.isGuest && (
                      <span className="badge badge-neutral ml-1.5">Gast</span>
                    )}
                  </td>
                  <td className="border-b border-slate-100 px-3 py-2 transition-colors group-last:border-b-0 group-hover:bg-slate-50">
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`w-5 text-right font-semibold ${
                          person.dateCount === 0
                            ? "text-slate-400"
                            : "text-slate-900"
                        }`}
                      >
                        <AnimatedNumber value={person.dateCount} />
                      </span>
                      {/* Bar makes an unfair distribution visible at a glance. */}
                      <span className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-100">
                        <span
                          className="block h-full rounded-full bg-indigo-500 transition-[width] duration-300 ease-out-quart"
                          style={{
                            width: `${
                              maxDateCount === 0
                                ? 0
                                : (person.dateCount / maxDateCount) * 100
                            }%`,
                          }}
                        />
                      </span>
                    </div>
                  </td>
                  {config.roles.map((role) => (
                    <StatCountCell
                      key={role.id}
                      count={person.roleCounts[role.id] ?? 0}
                    />
                  ))}
                  {showMd && <StatCountCell count={person.mdCount} />}
                </tr>
              ))}
            </Flip>
          </table>
        </div>
      </Spotlight>
      {extraSlotLabels.length > 0 && (
        <p className="text-xs leading-relaxed text-slate-600">
          «Einsätze» zählt Termine, nicht Slots: {extraSlotLabels.join(" und ")}{" "}
          {extraSlotLabels.length === 1 ? "ergibt" : "ergeben"} keinen
          zusätzlichen Einsatz.
        </p>
      )}
    </section>
  );
}

function StatCountCell({ count }: { count: number }) {
  return (
    <td className="border-b border-slate-100 px-3 py-2 text-center tabular-nums transition-colors group-last:border-b-0 group-hover:bg-slate-50 last:pr-4">
      {count === 0 ? (
        <>
          <span className="text-slate-300" aria-hidden>
            ·
          </span>
          <span className="sr-only">0</span>
        </>
      ) : (
        <span className="font-medium text-slate-900">
          <AnimatedNumber value={count} />
        </span>
      )}
    </td>
  );
}

// Export picker for the availability table: Excel by default, CSV for
// whoever needs the raw data.
function DownloadMenu({
  busy,
  onSelect,
}: {
  busy: boolean;
  onSelect: (format: "excel" | "csv") => void;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (!containerRef.current?.contains(event.target as Node))
        setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const options: Array<{ format: "excel" | "csv"; label: string; hint: string }> =
    [
      { format: "excel", label: "Excel", hint: ".xlsx" },
      { format: "csv", label: "CSV", hint: ".csv" },
    ];

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        disabled={busy}
        aria-haspopup="menu"
        aria-expanded={open}
        className="btn btn-secondary btn-sm"
      >
        <Swap
          active={busy ? "busy" : "idle"}
          items={{
            idle: <Download aria-hidden />,
            busy: <LoaderCircle className="animate-spin" aria-hidden />,
          }}
        />
        {busy ? "Datei wird erstellt…" : "Herunterladen"}
        <ChevronDown
          className={`-mr-0.5 text-slate-400 transition-transform duration-200 ease-out-quart ${
            open ? "rotate-180" : ""
          }`}
          aria-hidden
        />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 z-dropdown mt-1.5 w-44 origin-top-right animate-pop-in rounded-lg bg-surface p-1 shadow-popover"
        >
          {options.map((option) => (
            <button
              key={option.format}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onSelect(option.format);
              }}
              className="flex w-full items-baseline justify-between rounded-md px-2.5 py-2 text-left text-sm text-slate-800 transition-colors hover:bg-slate-100 focus-visible:bg-slate-100 focus-visible:outline-none"
            >
              {option.label}
              <span className="text-xs text-slate-500">{option.hint}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function AvailabilityMatrix({
  plan,
  focusDate,
  onFocusDate,
  title,
  doodleId,
  bandUrl,
  status,
  dates,
  config,
  participants,
  busy,
  onDelete,
}: {
  plan: Plan | null;
  focusDate: string | null;
  onFocusDate: (date: string) => void;
  title: string;
  doodleId: string;
  bandUrl: string;
  status: "open" | "closed";
  dates: string[];
  config: LineupConfig;
  participants: AdminParticipant[];
  busy: boolean;
  onDelete: (participantName: string) => void;
}) {
  const [exporting, setExporting] = useState(false);
  if (participants.length === 0)
    return (
      <div className="card">
        <EmptyState icon={<Users aria-hidden />} title="Noch niemand eingetragen">
          <p>Teile den Band-Link, damit sich alle eintragen können.</p>
          <div className="mt-4 flex justify-center">
            <CopyLinkButton url={bandUrl} />
          </div>
        </EmptyState>
      </div>
    );

  async function handleDownload(format: "excel" | "csv") {
    setExporting(true);
    try {
      if (format === "excel")
        await downloadAvailabilityExcel(title, dates, participants, config);
      else downloadAvailabilityCsv(title, dates, participants, config);
    } finally {
      setExporting(false);
    }
  }

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-600">
          <AnimatedNumber value={participants.length} />{" "}
          {participants.length === 1 ? "Person" : "Personen"} ·{" "}
          {plural(dates.length, "Termin", "Termine")}
        </p>
        <DownloadMenu busy={exporting} onSelect={handleDownload} />
      </div>
      {/* Phones get a view per date and a list of people instead of the
          matrix. */}
      {focusDate && (
        <div className="md:hidden">
          <AvailabilityViews
            doodleId={doodleId}
            status={status}
            dates={dates}
            config={config}
            plan={plan}
            participants={participants}
            busy={busy}
            selected={focusDate}
            onSelect={onFocusDate}
            onDelete={onDelete}
          />
        </div>
      )}
      <Spotlight className="hidden md:block">
        <div className="card scroll-x">
          <table className="w-full border-separate border-spacing-0 text-sm">
            <thead>
              <tr className="text-left text-xs font-medium text-slate-500">
                <th className="sticky left-0 z-sticky min-w-[13rem] border-b border-slate-200 bg-slate-50 py-2 pl-4 pr-3 font-medium">
                  Person
                </th>
                {dates.map((date) => {
                  const dateObject = new Date(date + "T00:00:00");
                  return (
                    <th
                      key={date}
                      className="whitespace-nowrap border-b border-slate-200 bg-slate-50 px-1.5 py-2 text-center font-medium"
                    >
                      <span className="block text-[11px] text-slate-500">
                        {dateObject.toLocaleDateString("de-CH", { weekday: "short" })}
                      </span>
                      <span className="tabular-nums text-slate-700">
                        {dateObject.toLocaleDateString("de-CH", {
                          day: "2-digit",
                          month: "2-digit",
                        })}
                      </span>
                    </th>
                  );
                })}
                <th className="border-b border-slate-200 bg-slate-50 py-2 pl-3 pr-4 text-right font-medium">
                  <span className="sr-only">Aktionen</span>
                </th>
              </tr>
            </thead>
            <Flip
              as="tbody"
              flipKey={participants.map((participant) => participant.name).join("|")}
            >
              {participants.map((participant) => (
                <tr
                  key={participant.name}
                  data-flip-id={participant.name}
                  data-entry={participant.name}
                  className="group"
                >
                  <td className="sticky left-0 z-sticky border-b border-slate-100 bg-surface py-2 pl-4 pr-3 transition-colors group-last:border-b-0 group-hover:bg-slate-50">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="whitespace-nowrap font-medium text-slate-900">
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
                    </div>
                    <p className="mt-0.5 max-w-[16rem] truncate text-xs text-slate-500">
                      {participant.roles
                        .map((role) => roleLabel(config, role))
                        .join(", ")}
                    </p>
                  </td>
                  {dates.map((date) => (
                    <td
                      key={date}
                      className="border-b border-slate-100 px-1.5 py-2 text-center transition-colors group-last:border-b-0 group-hover:bg-slate-50"
                    >
                      <AvailabilityMark value={participant.availability[date]} />
                    </td>
                  ))}
                  <td className="whitespace-nowrap border-b border-slate-100 py-2 pl-3 pr-3 text-right transition-colors group-last:border-b-0 group-hover:bg-slate-50">
                    {/* Editing happens on the participant page - only possible
                        while the doodle is still open. */}
                    {status === "open" && (
                      <a
                        href={`/d/${doodleId}?name=${encodeURIComponent(participant.name)}`}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`${participant.name} bearbeiten`}
                        title="Bearbeiten"
                        className="btn btn-ghost btn-icon"
                      >
                        <Pencil aria-hidden />
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => onDelete(participant.name)}
                      disabled={busy}
                      aria-label={`${participant.name} löschen`}
                      title="Löschen"
                      className="btn btn-ghost btn-icon hover:bg-red-50 hover:text-red-700"
                    >
                      <Trash2 aria-hidden />
                    </button>
                  </td>
                </tr>
              ))}
            </Flip>
          </table>
        </div>
      </Spotlight>
    </section>
  );
}
