import type {
  DateAssignment,
  LineupConfig,
  Participant,
  Plan,
  RoleConfig,
} from "./types";
import { emptyDateAssignment } from "./types";
import { formatDateGerman, mdEnabled, rolesCombinable } from "./roles";

interface PlannerState {
  assignmentCounts: Map<string, number>;
  lastAssignedDateIndex: Map<string, number>;
  mdCounts: Map<string, number>;
  // name -> month ("2026-09") -> assignments in that month
  monthlyAssignmentCounts: Map<string, Map<string, number>>;
}

function monthOf(date: string): string {
  return date.slice(0, 7);
}

function monthlyCount(
  state: PlannerState,
  name: string,
  date: string
): number {
  return state.monthlyAssignmentCounts.get(name)?.get(monthOf(date)) ?? 0;
}

// Whether one more assignment in the month of `date` still fits the
// person's wish of at most so many assignments per month.
function hasRoomInWish(
  participant: Participant,
  date: string,
  state: PlannerState
): boolean {
  return (
    participant.max_per_month == null ||
    monthlyCount(state, participant.name, date) < participant.max_per_month
  );
}

interface PlannerResult {
  plan: Plan;
  warnings: string[];
}

// Every slot of a date with the role it stands for, in column order. Someone
// holding a combination of roles shows up once per slot.
function assignmentSlots(
  config: LineupConfig,
  assignment: DateAssignment
): Array<[RoleConfig, string]> {
  return config.roles.flatMap((role) =>
    (assignment.slots[role.id] ?? []).map(
      (name): [RoleConfig, string] => [role, name]
    )
  );
}

function scheduledNames(
  config: LineupConfig,
  assignment: DateAssignment
): string[] {
  return [
    ...new Set(assignmentSlots(config, assignment).map(([, name]) => name)),
  ];
}

// Whether `name` may take `role` on top of the slots they already hold on
// this date: every held role must be combinable with it. Also false for a
// second slot of the same role.
function canAlsoTake(
  config: LineupConfig,
  assignment: DateAssignment,
  name: string,
  role: RoleConfig
): boolean {
  return assignmentSlots(config, assignment)
    .filter(([, slotName]) => slotName === name)
    .every(([heldRole]) => rolesCombinable(config, heldRole, role));
}

function candidateCost(
  participant: Participant,
  date: string,
  dateIndex: number,
  state: PlannerState
): number {
  const availability = participant.availability[date];
  const count = state.assignmentCounts.get(participant.name) ?? 0;
  const lastIndex = state.lastAssignedDateIndex.get(participant.name);
  const maybePenalty = availability === "maybe" ? 4 : 0;
  const consecutivePenalty = lastIndex === dateIndex - 1 ? 3 : 0;
  // Strong (but not absolute) penalty once someone reached their personal
  // per-month wish - they are only picked if nobody else can fill the slot.
  const wishPenalty =
    participant.max_per_month != null &&
    monthlyCount(state, participant.name, date) >= participant.max_per_month
      ? 50
      : 0;
  return count * 10 + maybePenalty + consecutivePenalty + wishPenalty;
}

interface SlotCandidates {
  // Not scheduled on this date yet.
  free: Participant[];
  // Already scheduled on this date in a slot this role combines with, in
  // slot order.
  doublers: Participant[];
}

// `respectWish` drops everyone whose monthly wish is used up. Optional slots
// set it: an extra e-guitar is never worth scheduling someone more often than
// they asked for. Required slots leave it off, so the wish only weighs in the
// cost there and someone is still scheduled when nobody else can play.
function slotCandidates(
  participants: Participant[],
  config: LineupConfig,
  assignment: DateAssignment,
  role: RoleConfig,
  date: string,
  state: PlannerState,
  options: { yesOnly: boolean; respectWish: boolean }
): SlotCandidates {
  const participantsByName = new Map(
    participants.map((participant) => [participant.name, participant])
  );
  const scheduled = scheduledNames(config, assignment);
  // A role that is only played together with another one goes to doublers
  // alone.
  const free = (role.onlyCombined ? [] : participants)
    .filter((participant) => participant.roles.includes(role.id))
    .filter((participant) => !scheduled.includes(participant.name))
    .filter((participant) => {
      const availability = participant.availability[date];
      return options.yesOnly
        ? availability === "yes"
        : availability === "yes" || availability === "maybe";
    })
    .filter(
      (participant) =>
        !options.respectWish || hasRoomInWish(participant, date, state)
    );
  // Already coming that date, so their availability needs no second check,
  // and a second slot adds no assignment, so neither does their wish.
  const doublers = scheduled
    .map((name) => participantsByName.get(name))
    .filter(
      (participant): participant is Participant =>
        participant !== undefined &&
        participant.roles.includes(role.id) &&
        canAlsoTake(config, assignment, participant.name, role)
    );
  return { free, doublers };
}

function cheapestCandidate(
  candidates: Participant[],
  date: string,
  dateIndex: number,
  state: PlannerState
): Participant | null {
  return candidates.reduce<Participant | null>((best, candidate) => {
    if (best === null) return candidate;
    const bestCost = candidateCost(best, date, dateIndex, state);
    const candidateCostValue = candidateCost(candidate, date, dateIndex, state);
    if (candidateCostValue < bestCost) return candidate;
    if (candidateCostValue === bestCost && candidate.name < best.name)
      return candidate;
    return best;
  }, null);
}

// Doubling adds no celebration for that person, so the one with the fewest
// assignments so far gets it.
function leastBusy(
  candidates: Participant[],
  counts: Map<string, number>
): Participant | null {
  return candidates.reduce<Participant | null>((best, candidate) => {
    if (best === null) return candidate;
    const bestCount = counts.get(best.name) ?? 0;
    const candidateCount = counts.get(candidate.name) ?? 0;
    return candidateCount < bestCount ? candidate : best;
  }, null);
}

// Someone who answered «Vielleicht» on `date` and holds no other slot that
// date, so leaving `role` frees them completely. Next to a «Ja» on a slot
// above the minimum, such a person is not needed (see fillSlot).
function maybeHolder(
  config: LineupConfig,
  assignment: DateAssignment,
  role: RoleConfig,
  date: string,
  participantsByName: Map<string, Participant>
): string | undefined {
  const slots = assignmentSlots(config, assignment);
  return (assignment.slots[role.id] ?? []).find(
    (name) =>
      participantsByName.get(name)?.availability[date] === "maybe" &&
      slots.filter(([, slotName]) => slotName === name).length === 1
  );
}

function recordAssignment(
  participant: Participant,
  date: string,
  dateIndex: number,
  state: PlannerState
): void {
  state.assignmentCounts.set(
    participant.name,
    (state.assignmentCounts.get(participant.name) ?? 0) + 1
  );
  state.lastAssignedDateIndex.set(participant.name, dateIndex);
  const monthCounts =
    state.monthlyAssignmentCounts.get(participant.name) ?? new Map<string, number>();
  monthCounts.set(monthOf(date), (monthCounts.get(monthOf(date)) ?? 0) + 1);
  state.monthlyAssignmentCounts.set(participant.name, monthCounts);
}

function unrecordAssignment(
  name: string,
  date: string,
  state: PlannerState
): void {
  state.assignmentCounts.set(name, (state.assignmentCounts.get(name) ?? 1) - 1);
  const monthCounts = state.monthlyAssignmentCounts.get(name);
  monthCounts?.set(monthOf(date), (monthCounts.get(monthOf(date)) ?? 1) - 1);
}

// Fills one slot of `role`. Required slots (up to the minimum) are shared
// fairly among people who are not scheduled that date yet - doubling up is
// only the fallback when nobody else is available. Optional slots prefer
// someone who is there anyway (e.g. the worship leader brings the acoustic
// guitar), so the extra needs no additional person.
//
// An optional slot only takes a «Ja». If someone with «Vielleicht» holds one
// of the required slots of the role, the newcomer takes their place instead
// of joining: with a «Ja» there, the «Vielleicht» is not needed any more, and
// the extra slot stays open for the next «Ja».
function fillSlot(
  config: LineupConfig,
  participantsByName: Map<string, Participant>,
  assignment: DateAssignment,
  role: RoleConfig,
  candidates: SlotCandidates,
  required: boolean,
  date: string,
  dateIndex: number,
  state: PlannerState
): boolean {
  const freePick = cheapestCandidate(candidates.free, date, dateIndex, state);
  const doublerPick = leastBusy(candidates.doublers, state.assignmentCounts);
  const doubling = required
    ? freePick === null && doublerPick !== null
    : doublerPick !== null;
  const chosen = doubling ? doublerPick : freePick;
  if (chosen === null) return false;
  const replaced = required
    ? undefined
    : maybeHolder(config, assignment, role, date, participantsByName);
  if (replaced === undefined) {
    assignment.slots[role.id].push(chosen.name);
  } else {
    assignment.slots[role.id] = assignment.slots[role.id].map((name) =>
      name === replaced ? chosen.name : name
    );
    unrecordAssignment(replaced, date, state);
  }
  // A second slot on the same date is no additional assignment.
  if (!doubling) recordAssignment(chosen, date, dateIndex, state);
  return true;
}

// Order in which required slots are filled: a singing role with a single
// slot (the lead, e.g. the worship leader) first, then the instruments, then
// the remaining vocals. Singers are the most flexible to leave open, while a
// missing instrument blocks the celebration.
function fillGroup(role: RoleConfig): number {
  if (!role.singing) return 1;
  return role.max === 1 ? 0 : 2;
}

// Derives the hints from a finished plan instead of collecting them while
// assigning, so a manually edited plan produces exactly the same warnings as
// a freshly generated one. Only things that block a celebration are reported:
// a missing instrument, a missing MD and people scheduled more often than
// they wished. Singers are flexible enough to be left open, and
// «vielleicht» is a normal case rather than a problem.
export function collectPlanWarnings(
  dates: string[],
  // Only what the checks read, so the admin page can derive live hints for
  // an edited plan from the participants it has.
  participants: Array<Pick<Participant, "name" | "max_per_month">>,
  plan: Plan,
  config: LineupConfig
): string[] {
  const sortedDates = [...dates].sort();
  const participantsByName = new Map(
    participants.map((participant) => [participant.name, participant])
  );
  const warnings: string[] = [];
  // name -> month -> assignments so far, walked in date order.
  const monthlyCounts = new Map<string, Map<string, number>>();

  sortedDates.forEach((date) => {
    const assignment = plan[date];
    if (!assignment) return;
    const namesOnThisDate = new Set<string>();

    assignmentSlots(config, assignment).forEach(([role, name]) => {
      // Guests are not participants and carry no wishes to check.
      const participant = participantsByName.get(name);
      if (!participant) return;
      // A combination of roles on one date stays one assignment.
      if (namesOnThisDate.has(name)) return;
      namesOnThisDate.add(name);
      const counts = monthlyCounts.get(name) ?? new Map<string, number>();
      const monthCount = (counts.get(monthOf(date)) ?? 0) + 1;
      counts.set(monthOf(date), monthCount);
      monthlyCounts.set(name, counts);
      if (
        participant.max_per_month != null &&
        monthCount > participant.max_per_month
      ) {
        warnings.push(
          `${formatDateGerman(date)}: ${name} (${role.label}) ist öfter eingeteilt als gewünscht (max. ${participant.max_per_month}×/Monat)`
        );
      }
    });

    // Covers both cases: nobody eligible was available and the admin cleared
    // the slot by hand.
    if (mdEnabled(config) && assignment.md === null)
      warnings.push(`${formatDateGerman(date)}: MD fehlt`);

    config.roles
      .filter((role) => !role.singing)
      .forEach((role) => {
        const count = (assignment.slots[role.id] ?? []).length;
        if (count >= role.min) return;
        warnings.push(
          role.min === 1
            ? `${formatDateGerman(date)}: ${role.label} fehlt`
            : `${formatDateGerman(date)}: Nur ${count} von ${role.min} ${role.label} gefunden`
        );
      });
  });

  return warnings.sort();
}

// One edit of a single slot list: someone leaves it, someone joins it, or
// both (the newcomer takes the leaver's place).
interface SlotChange {
  date: string;
  role: RoleConfig;
  remove?: string;
  add?: string;
}

// What the polish pass weighs, most important first. The first four are
// problems to remove, `soft` only breaks ties between changes that remove
// the same problems.
interface PlanScore {
  // Slots below a role's minimum.
  missing: number;
  // Assignments beyond someone's monthly wish plus MD_WISH_TOLERANCE.
  overbookedBeyondTolerance: number;
  // Dates without anyone on an MD slot who can be MD.
  mdMissing: number;
  // Assignments beyond someone's monthly wish.
  overbooked: number;
  // «Vielleicht» answers on a role that has more people than its minimum:
  // dropping them would still leave the minimum covered.
  needlessMaybes: number;
  // Uneven load, «vielleicht» answers used and back-to-back weeks, weighted
  // like the costs of the greedy passes.
  soft: number;
}

// How often per month someone may be scheduled beyond their wish so that a
// date gets an MD at all. Only a missing MD outranks the wish, and only by
// this much: the tolerance sits between the two overbooking counts below,
// so it is never used for anything else.
const MD_WISH_TOLERANCE = 1;

const HINT_KEYS = [
  "missing",
  "overbookedBeyondTolerance",
  "mdMissing",
  "overbooked",
  "needlessMaybes",
] as const;

function compareScores(a: PlanScore, b: PlanScore, withSoft: boolean): number {
  for (const key of HINT_KEYS) if (a[key] !== b[key]) return a[key] - b[key];
  return withSoft ? a.soft - b.soft : 0;
}

function applyChanges(plan: Plan, changes: SlotChange[]): Plan {
  const updated = { ...plan };
  for (const { date, role, remove, add } of changes) {
    const names = updated[date].slots[role.id] ?? [];
    const next =
      remove === undefined
        ? [...names, add as string]
        : add === undefined
          ? names.filter((name) => name !== remove)
          : names.map((name) => (name === remove ? add : name));
    updated[date] = {
      ...updated[date],
      slots: { ...updated[date].slots, [role.id]: next },
    };
  }
  return updated;
}

function hasMdCandidate(
  config: LineupConfig,
  assignment: DateAssignment,
  participantsByName: Map<string, Participant>
): boolean {
  return config.roles.some(
    (role) =>
      role.canMd &&
      (assignment.slots[role.id] ?? []).some(
        (name) => participantsByName.get(name)?.can_md
      )
  );
}

// name -> month -> assignments, counting a combination of roles once.
function monthlyCountsOf(
  plan: Plan,
  dates: string[],
  config: LineupConfig
): Map<string, Map<string, number>> {
  const counts = new Map<string, Map<string, number>>();
  dates.forEach((date) => {
    scheduledNames(config, plan[date]).forEach((name) => {
      const months = counts.get(name) ?? new Map<string, number>();
      months.set(monthOf(date), (months.get(monthOf(date)) ?? 0) + 1);
      counts.set(name, months);
    });
  });
  return counts;
}

function scorePlan(
  plan: Plan,
  dates: string[],
  config: LineupConfig,
  participantsByName: Map<string, Participant>
): PlanScore {
  let missing = 0;
  let mdMissing = 0;
  let needlessMaybes = 0;
  let maybes = 0;
  let backToBack = 0;
  const totals = new Map<string, number>();
  let previous = new Set<string>();
  dates.forEach((date) => {
    const assignment = plan[date];
    const slots = assignmentSlots(config, assignment);
    config.roles.forEach((role) => {
      const names = assignment.slots[role.id] ?? [];
      missing += Math.max(0, role.min - names.length);
      // Someone who doubles up is coming anyway, so their answer is no
      // reason to drop them.
      const maybeCount = names.filter(
        (name) =>
          participantsByName.get(name)?.availability[date] === "maybe" &&
          slots.filter(([, slotName]) => slotName === name).length === 1
      ).length;
      needlessMaybes += Math.min(maybeCount, Math.max(0, names.length - role.min));
    });
    const names = new Set(scheduledNames(config, assignment));
    names.forEach((name) => {
      totals.set(name, (totals.get(name) ?? 0) + 1);
      if (participantsByName.get(name)?.availability[date] === "maybe") maybes++;
      if (previous.has(name)) backToBack++;
    });
    previous = names;
    if (
      mdEnabled(config) &&
      !hasMdCandidate(config, assignment, participantsByName)
    )
      mdMissing++;
  });
  let overbooked = 0;
  let overbookedBeyondTolerance = 0;
  monthlyCountsOf(plan, dates, config).forEach((months, name) => {
    const max = participantsByName.get(name)?.max_per_month;
    if (max == null) return;
    months.forEach((count) => {
      overbooked += Math.max(0, count - max);
      overbookedBeyondTolerance += Math.max(
        0,
        count - max - MD_WISH_TOLERANCE
      );
    });
  });
  // The sum of squares grows with every extra assignment of someone who
  // already plays a lot: handing a slot from a person with `a` assignments
  // to one with `b` changes it by 2 * (b - a + 1), so the factor 5 matches
  // the 10 per assignment of the greedy cost.
  let fairness = 0;
  totals.forEach((count) => {
    fairness += count * count;
  });
  return {
    missing,
    overbookedBeyondTolerance,
    mdMissing,
    overbooked,
    needlessMaybes,
    soft: fairness * 5 + maybes * 4 + backToBack * 3,
  };
}

// The same rules as the greedy passes: a required slot takes «Ja» or
// «Vielleicht», a slot above the minimum only «Ja» and only while the
// person's monthly wish has room. Checked on the changed plan, so a swap
// that keeps someone's count in the month the same passes.
function changesAllowed(
  plan: Plan,
  changes: SlotChange[],
  dates: string[],
  config: LineupConfig,
  participantsByName: Map<string, Participant>
): boolean {
  // Nobody may be left on a role that is only played together with another
  // one, e.g. after their vocal slot went to someone else.
  const strandedOnDate = changes.some(({ date }) => {
    const slots = assignmentSlots(config, plan[date]);
    return slots.some(
      ([role, name]) =>
        role.onlyCombined &&
        !slots.some(
          ([otherRole, otherName]) =>
            otherName === name && rolesCombinable(config, role, otherRole)
        )
    );
  });
  if (strandedOnDate) return false;
  let monthlyCounts: Map<string, Map<string, number>> | null = null;
  return changes.every(({ date, role, add }) => {
    if (add === undefined) return true;
    const participant = participantsByName.get(add);
    if (!participant) return false;
    const availability = participant.availability[date];
    if ((plan[date].slots[role.id] ?? []).length <= role.min)
      return availability === "yes" || availability === "maybe";
    if (availability !== "yes") return false;
    if (participant.max_per_month == null) return true;
    monthlyCounts ??= monthlyCountsOf(plan, dates, config);
    const count = monthlyCounts.get(add)?.get(monthOf(date)) ?? 0;
    return count <= participant.max_per_month;
  });
}

// Every change of one slot list that keeps the plan valid: drop someone
// from a slot above the minimum, give a slot to someone who is not
// scheduled that date, or fill a free slot.
function singleChanges(
  plan: Plan,
  date: string,
  config: LineupConfig,
  participants: Participant[]
): SlotChange[] {
  const assignment = plan[date];
  const scheduled = new Set(scheduledNames(config, assignment));
  const changes: SlotChange[] = [];
  config.roles.forEach((role) => {
    const names = assignment.slots[role.id] ?? [];
    // Someone not scheduled that date can never take a role that is only
    // played together with another one.
    const free = participants.filter(
      (participant) =>
        !role.onlyCombined &&
        participant.roles.includes(role.id) &&
        !scheduled.has(participant.name) &&
        participant.availability[date] !== undefined &&
        participant.availability[date] !== "no"
    );
    names.forEach((name) => {
      if (names.length > role.min) changes.push({ date, role, remove: name });
      free.forEach((participant) =>
        changes.push({ date, role, remove: name, add: participant.name })
      );
    });
    if (names.length < role.max)
      free.forEach((participant) =>
        changes.push({ date, role, add: participant.name })
      );
  });
  return changes;
}

// The greedy passes walk the dates in order and cannot look ahead: they use
// up someone's monthly wish early and then need them on a later date, or
// spend the only MD of a month on a date where another MD would have been
// there anyway. The polish tries small changes on the finished plan and
// keeps one only when it removes a problem, in the order missing
// instrument, wish exceeded by more than the MD tolerance, missing MD, wish
// exceeded at all, a «Vielleicht» that is not needed. A change is either a
// single slot edit or a move of someone with a monthly wish from one date to
// another date in the same month, so their count stays the same while they
// end up where they are needed most.
function polishPlan(
  plan: Plan,
  dates: string[],
  participants: Participant[],
  config: LineupConfig
): Plan {
  const participantsByName = new Map(
    participants.map((participant) => [participant.name, participant])
  );
  const withWish = participants.filter(
    (participant) => participant.max_per_month != null
  );
  const months = [...new Set(dates.map(monthOf))];
  let current = plan;
  let currentScore = scorePlan(current, dates, config, participantsByName);

  // Every accepted change removes at least one problem, so this ends.
  for (;;) {
    const monthlyCounts = monthlyCountsOf(current, dates, config);
    const mdMissingDates = new Set(
      dates.filter(
        (date) =>
          mdEnabled(config) &&
          !hasMdCandidate(config, current[date], participantsByName)
      )
    );
    // Only these edits can remove a problem by themselves: filling a slot
    // below the minimum, taking a slot from someone who is overbooked that
    // month or who said «Vielleicht» on a role above its minimum, or
    // bringing someone who can be MD to a date without one. Scoring nothing
    // else keeps large doodles fast.
    const canHelp = ({ date, role, remove, add }: SlotChange): boolean => {
      if (remove === undefined) {
        if ((current[date].slots[role.id] ?? []).length < role.min)
          return true;
      } else {
        const leaving = participantsByName.get(remove);
        const max = leaving?.max_per_month;
        if (
          max != null &&
          (monthlyCounts.get(remove)?.get(monthOf(date)) ?? 0) > max
        )
          return true;
        if (
          leaving?.availability[date] === "maybe" &&
          (current[date].slots[role.id] ?? []).length > role.min
        )
          return true;
      }
      return (
        add !== undefined &&
        role.canMd &&
        mdMissingDates.has(date) &&
        participantsByName.get(add)?.can_md === true
      );
    };

    const singles = dates.flatMap((date) =>
      singleChanges(current, date, config, participants)
    );
    const moves: SlotChange[][] = singles
      .filter(canHelp)
      .map((change) => [change]);
    withWish.forEach((participant) => {
      months.forEach((month) => {
        const inMonth = singles.filter(
          (change) => monthOf(change.date) === month
        );
        const joins = inMonth.filter(
          (change) => change.add === participant.name && canHelp(change)
        );
        const leaves = inMonth.filter(
          (change) => change.remove === participant.name
        );
        joins.forEach((join) =>
          leaves
            .filter((leave) => leave.date !== join.date)
            .forEach((leave) => moves.push([join, leave]))
        );
      });
    });

    let best: { plan: Plan; score: PlanScore } | null = null;
    for (const changes of moves) {
      const candidate = applyChanges(current, changes);
      if (!changesAllowed(candidate, changes, dates, config, participantsByName))
        continue;
      const score = scorePlan(candidate, dates, config, participantsByName);
      if (compareScores(score, currentScore, false) >= 0) continue;
      if (best === null || compareScores(score, best.score, true) < 0)
        best = { plan: candidate, score };
    }
    if (best === null) return current;
    current = best.plan;
    currentScore = best.score;
  }
}

// Fits a plan to a changed list of dates: assignments of the remaining dates
// stay as they are, removed dates drop out and new dates start empty, ready
// to be filled by hand or by regenerating the plan.
export function planForDates(
  plan: Plan,
  dates: string[],
  config: LineupConfig
): Plan {
  return Object.fromEntries(
    dates.map((date) => [date, plan[date] ?? emptyDateAssignment(config)])
  );
}

export function generatePlan(
  dates: string[],
  participants: Participant[],
  config: LineupConfig
): PlannerResult {
  const sortedDates = [...dates].sort();
  const state: PlannerState = {
    assignmentCounts: new Map(),
    lastAssignedDateIndex: new Map(),
    mdCounts: new Map(),
    monthlyAssignmentCounts: new Map(),
  };
  const plan: Plan = Object.fromEntries(
    sortedDates.map((date) => [date, emptyDateAssignment(config)])
  );
  const requiredRoles = config.roles.filter((role) => role.min > 0);
  const optionalRoles = config.roles.filter((role) => role.min === 0);
  const participantsByName = new Map(
    participants.map((participant) => [participant.name, participant])
  );

  // Pass 1: fill the required minimum of every role for every date,
  // balancing total load and avoiding back-to-back weeks where possible.
  // Within a fill group, the role with the fewest spare candidates goes
  // first, so a drummer who also plays keys is not used up on the keys while
  // the drums stay empty.
  sortedDates.forEach((date, dateIndex) => {
    const assignment = plan[date];
    for (;;) {
      const open = requiredRoles
        .map((role) => {
          const candidates = slotCandidates(
            participants,
            config,
            assignment,
            role,
            date,
            state,
            { yesOnly: false, respectWish: false }
          );
          return {
            role,
            candidates,
            spare:
              candidates.free.length +
              candidates.doublers.length -
              (role.min - assignment.slots[role.id].length),
          };
        })
        .filter(
          ({ role, candidates }) =>
            assignment.slots[role.id].length < role.min &&
            candidates.free.length + candidates.doublers.length > 0
        );
      if (open.length === 0) break;
      const next = open.reduce((best, entry) => {
        const groupDifference = fillGroup(entry.role) - fillGroup(best.role);
        if (groupDifference !== 0) return groupDifference < 0 ? entry : best;
        return entry.spare < best.spare ? entry : best;
      });
      fillSlot(
        config,
        participantsByName,
        assignment,
        next.role,
        next.candidates,
        true,
        date,
        dateIndex,
        state
      );
    }
  });

  // Pass 2: fill optional extra slots of the required roles (e.g. a 2nd
  // e-guitar) with people who answered "yes", keeping the load balanced.
  // Pass 3: roles without a minimum (e.g. A-Guitar) last, so they can be
  // added to someone who is already scheduled.
  [requiredRoles, optionalRoles].forEach((roles) => {
    sortedDates.forEach((date, dateIndex) => {
      const assignment = plan[date];
      roles.forEach((role) => {
        while (assignment.slots[role.id].length < role.max) {
          const candidates = slotCandidates(
            participants,
            config,
            assignment,
            role,
            date,
            state,
            { yesOnly: true, respectWish: true }
          );
          if (
            !fillSlot(
              config,
              participantsByName,
              assignment,
              role,
              candidates,
              false,
              date,
              dateIndex,
              state
            )
          )
            break;
        }
      });
    });
  });

  // Pass 4: fix what the greedy passes could not see coming, see polishPlan.
  const polished = polishPlan(plan, sortedDates, participants, config);

  // Pass 5: pick a musical director per date from the people on an
  // MD-eligible slot that date.
  sortedDates.forEach((date) => {
    const assignment = polished[date];
    const mdCandidates = [
      ...new Set(
        config.roles
          .filter((role) => role.canMd)
          .flatMap((role) => assignment.slots[role.id])
      ),
    ]
      .map((name) => participantsByName.get(name))
      .filter(
        (participant): participant is Participant =>
          participant !== undefined && participant.can_md
      );
    const chosen = leastBusy(mdCandidates, state.mdCounts);
    if (chosen) {
      assignment.md = chosen.name;
      state.mdCounts.set(chosen.name, (state.mdCounts.get(chosen.name) ?? 0) + 1);
    }
  });

  return {
    plan: polished,
    warnings: collectPlanWarnings(sortedDates, participants, polished, config),
  };
}
