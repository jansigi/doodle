import type {
  DateAssignment,
  LineupConfig,
  Participant,
  Plan,
  RoleConfig,
} from "./types";
import { emptyDateAssignment } from "./types";
import {
  findRole,
  formatDateGerman,
  mdEnabled,
  rolesCombinable,
} from "./roles";

interface PlannerState {
  assignmentCounts: Map<string, number>;
  lastAssignedDateIndex: Map<string, number>;
  mdCounts: Map<string, number>;
  // name -> month ("2026-09") -> assignments in that month
  monthlyAssignmentCounts: Map<string, Map<string, number>>;
  // name -> singing slots minus instrument slots so far, see sideLean.
  sideBalance: Map<string, number>;
  // Seed of the tie lottery, see tieRank.
  seed: string;
}

// How strongly someone who sings and plays is steered toward the side they
// did less often. At 3, being 4 slots ahead on one side outweighs one
// assignment more than someone else, so a drummer who also sings still
// drums noticeably more often, but the people who only drum keep most of
// the drums.
const SIDE_BALANCE_WEIGHT = 3;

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

// Whether someone can both sing and play an instrument. A role that is only
// played together with another one (the acoustic guitar to the own singing)
// never stands alone, so it counts for neither side.
function singsAndPlays(participant: Participant, config: LineupConfig): boolean {
  const sides = new Set(
    participant.roles
      .map((roleId) => findRole(config, roleId))
      .filter(
        (role): role is RoleConfig => role !== undefined && !role.onlyCombined
      )
      .map((role) => role.singing)
  );
  return sides.size === 2;
}

// +1 for a singing slot, -1 for an instrument slot, 0 for a role that is
// only played together with another one.
function sideOf(role: RoleConfig): number {
  if (role.onlyCombined) return 0;
  return role.singing ? 1 : -1;
}

// For someone who sings and plays: how far `role` adds to the side they
// already did more often, given their singing minus instrument slots so far.
// Negative when it catches up on the other side. Zero for everyone else.
function sideLean(
  participant: Participant,
  role: RoleConfig,
  config: LineupConfig,
  balance: number
): number {
  if (!singsAndPlays(participant, config)) return 0;
  return sideOf(role) * balance;
}

function candidateCost(
  participant: Participant,
  role: RoleConfig,
  config: LineupConfig,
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
  // Someone who sings and plays gets both roughly alike instead of being
  // used up on vocals while the instrument goes to others. The side they did
  // less becomes cheaper by as much as the other one gets more expensive.
  const sidePenalty =
    SIDE_BALANCE_WEIGHT *
    sideLean(
      participant,
      role,
      config,
      state.sideBalance.get(participant.name) ?? 0
    );
  return (
    count * 10 + maybePenalty + consecutivePenalty + wishPenalty + sidePenalty
  );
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
  role: RoleConfig,
  config: LineupConfig,
  date: string,
  dateIndex: number,
  state: PlannerState
): Participant | null {
  const cost = (participant: Participant) =>
    candidateCost(participant, role, config, date, dateIndex, state);
  // Among equally cheap candidates, whoever played longest ago (or not yet)
  // goes first, and after that tieRank decides.
  const lastPlayed = (participant: Participant) =>
    state.lastAssignedDateIndex.get(participant.name) ?? -1;
  return candidates.reduce<Participant | null>((best, candidate) => {
    if (best === null) return candidate;
    const bestCost = cost(best);
    const candidateCostValue = cost(candidate);
    if (candidateCostValue !== bestCost)
      return candidateCostValue < bestCost ? candidate : best;
    if (lastPlayed(candidate) !== lastPlayed(best))
      return lastPlayed(candidate) < lastPlayed(best) ? candidate : best;
    return tieRank(state.seed, candidate.name, date) <
      tieRank(state.seed, best.name, date)
      ? candidate
      : best;
  }, null);
}

// Doubling adds no celebration for that person, so the one with the fewest
// assignments so far gets it.
function leastBusy(
  candidates: Participant[],
  counts: Map<string, number>,
  date: string,
  seed: string
): Participant | null {
  return candidates.reduce<Participant | null>((best, candidate) => {
    if (best === null) return candidate;
    const bestCount = counts.get(best.name) ?? 0;
    const candidateCount = counts.get(candidate.name) ?? 0;
    if (candidateCount !== bestCount)
      return candidateCount < bestCount ? candidate : best;
    return tieRank(seed, candidate.name, date) <
      tieRank(seed, best.name, date)
      ? candidate
      : best;
  }, null);
}

// A fixed but arbitrary rank per person (or change) and date. Ties between
// otherwise equal choices go by it, so they are decided differently from
// date to date instead of always going to the same people, as they would by
// alphabet or list order. The seed is the doodle's id: every doodle draws
// its own lots, and generating it again with the same answers gives the
// same plan, also after the title was changed.
function tieRank(seed: string, key: string, date: string): number {
  let hash = 2166136261;
  for (const char of `${seed}|${date}|${key}`) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  // Mix the bits, so keys that differ only at the end spread out as well.
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return hash >>> 0;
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
  const freePick = cheapestCandidate(
    candidates.free,
    role,
    config,
    date,
    dateIndex,
    state
  );
  const doublerPick = leastBusy(
    candidates.doublers,
    state.assignmentCounts,
    date,
    state.seed
  );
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
    shiftSideBalance(replaced, role, -1, state);
  }
  // A second slot on the same date is no additional assignment, but it is
  // one more time on that side.
  if (!doubling) recordAssignment(chosen, date, dateIndex, state);
  shiftSideBalance(chosen.name, role, 1, state);
  return true;
}

function shiftSideBalance(
  name: string,
  role: RoleConfig,
  direction: 1 | -1,
  state: PlannerState
): void {
  state.sideBalance.set(
    name,
    (state.sideBalance.get(name) ?? 0) + direction * sideOf(role)
  );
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
  // Dates whose only possible MDs are beyond their monthly wish that month.
  // No hint by itself, but bringing someone else who can be MD there is the
  // first step to taking the overbooked one off again, which a single
  // change cannot do without leaving the date without an MD.
  mdOnlyOverbooked: number;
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
  "mdOnlyOverbooked",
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

// Whether everyone on the date who could be MD is beyond their monthly wish
// that month. False for a date without any MD candidate.
function mdOnlyThroughOverbooked(
  config: LineupConfig,
  assignment: DateAssignment,
  date: string,
  participantsByName: Map<string, Participant>,
  monthlyCounts: Map<string, Map<string, number>>
): boolean {
  const candidates = config.roles
    .filter((role) => role.canMd)
    .flatMap((role) => assignment.slots[role.id] ?? [])
    .map((name) => participantsByName.get(name))
    .filter(
      (participant): participant is Participant =>
        participant?.can_md === true
    );
  return (
    candidates.length > 0 &&
    candidates.every(
      (participant) =>
        participant.max_per_month != null &&
        (monthlyCounts.get(participant.name)?.get(monthOf(date)) ?? 0) >
          participant.max_per_month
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
  const monthlyCounts = monthlyCountsOf(plan, dates, config);
  monthlyCounts.forEach((months, name) => {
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
  const mdOnlyOverbooked = mdEnabled(config)
    ? dates.filter((date) =>
        mdOnlyThroughOverbooked(
          config,
          plan[date],
          date,
          participantsByName,
          monthlyCounts
        )
      ).length
    : 0;
  // The sum of squares grows with every extra assignment of someone who
  // already plays a lot: handing a slot from a person with `a` assignments
  // to one with `b` changes it by 2 * (b - a + 1), so the factor 5 matches
  // the 10 per assignment of the greedy cost.
  let fairness = 0;
  totals.forEach((count) => {
    fairness += count * count;
  });
  // Likewise for someone who sings and plays: a slot on the side they are
  // `d` ahead instead of the other side changes d² by 4d, so half the
  // weight matches the 2 * d * weight of the greedy cost.
  let sides = 0;
  sideBalancesOf(plan, dates, config, participantsByName).forEach(
    (balance) => {
      sides += balance * balance;
    }
  );
  return {
    missing,
    overbookedBeyondTolerance,
    mdMissing,
    overbooked,
    mdOnlyOverbooked,
    needlessMaybes,
    soft:
      fairness * 5 +
      maybes * 4 +
      backToBack * 3 +
      sides * (SIDE_BALANCE_WEIGHT / 2),
  };
}

// name -> singing slots minus instrument slots in the plan, for everyone
// who sings and plays.
function sideBalancesOf(
  plan: Plan,
  dates: string[],
  config: LineupConfig,
  participantsByName: Map<string, Participant>
): Map<string, number> {
  const balances = new Map<string, number>();
  dates.forEach((date) => {
    assignmentSlots(config, plan[date]).forEach(([role, name]) => {
      const participant = participantsByName.get(name);
      if (!participant || !singsAndPlays(participant, config)) return;
      balances.set(name, (balances.get(name) ?? 0) + sideOf(role));
    });
  });
  return balances;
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
// exceeded at all, an MD who is only there beyond their wish (see
// mdOnlyOverbooked), a «Vielleicht» that is not needed. A change is either a
// single slot edit or a move of someone with a monthly wish from one date to
// another date in the same month, so their count stays the same while they
// end up where they are needed most.
function polishPlan(
  plan: Plan,
  dates: string[],
  participants: Participant[],
  config: LineupConfig,
  seed: string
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
    // Dates that need someone else who can be MD: nobody can be MD there, or
    // only people who are beyond their monthly wish.
    const mdNeededDates = new Set(
      dates.filter(
        (date) =>
          mdEnabled(config) &&
          (!hasMdCandidate(config, current[date], participantsByName) ||
            mdOnlyThroughOverbooked(
              config,
              current[date],
              date,
              participantsByName,
              monthlyCounts
            ))
      )
    );
    // Only these edits can remove a problem by themselves: filling a slot
    // below the minimum, taking a slot from someone who is overbooked that
    // month or who said «Vielleicht» on a role above its minimum, or
    // bringing someone who can be MD to a date that needs one. Scoring
    // nothing else keeps large doodles fast.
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
        mdNeededDates.has(date) &&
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

    let best: BestChange | null = null;
    for (const changes of moves) {
      const candidate = applyChanges(current, changes);
      if (!changesAllowed(candidate, changes, dates, config, participantsByName))
        continue;
      const score = scorePlan(candidate, dates, config, participantsByName);
      if (compareScores(score, currentScore, false) >= 0) continue;
      const option = { plan: candidate, score, changes };
      if (isBetterChange(option, best, seed)) best = option;
    }
    if (best === null) return current;
    current = best.plan;
    currentScore = best.score;
  }
}

interface BestChange {
  plan: Plan;
  score: PlanScore;
  changes: SlotChange[];
}

// Of two changes that score the same, tieRank picks one, instead of the
// first one found, which would favor the names early in the list.
function isBetterChange(
  option: BestChange,
  best: BestChange | null,
  seed: string
): boolean {
  if (best === null) return true;
  const difference = compareScores(option.score, best.score, true);
  if (difference !== 0) return difference < 0;
  return changeRank(option.changes, seed) < changeRank(best.changes, seed);
}

function changeRank(changes: SlotChange[], seed: string): number {
  return tieRank(
    seed,
    changes
      .map(
        ({ date, role, remove, add }) =>
          `${date}:${role.id}:${remove ?? ""}>${add ?? ""}`
      )
      .join(" "),
    ""
  );
}

// The greedy passes fill the instruments of a date before the vocals and
// give each slot to whoever played least so far. Someone who sings and
// plays but rarely comes (e.g. a wish of once a month) is then always the
// cheapest instrumentalist and never sings, however much the side balance
// weighs. This pass moves such a person to their other side on a date: they
// take the slot of someone there, who either takes over their instrument
// or makes room for someone not scheduled that date. It keeps a change only
// if no hint gets worse and the plan gets more even overall, which also
// weighs the load of the two people who swap in and out.
function balanceSides(
  plan: Plan,
  dates: string[],
  participants: Participant[],
  config: LineupConfig,
  seed: string
): Plan {
  const participantsByName = new Map(
    participants.map((participant) => [participant.name, participant])
  );
  const mixed = participants.filter((participant) =>
    singsAndPlays(participant, config)
  );
  if (mixed.length === 0) return plan;
  let current = plan;
  let currentScore = scorePlan(current, dates, config, participantsByName);

  // Every accepted change makes the score strictly better, so this ends.
  for (;;) {
    const balances = sideBalancesOf(current, dates, config, participantsByName);
    let best: BestChange | null = null;
    for (const date of dates) {
      const assignment = current[date];
      const scheduled = new Set(scheduledNames(config, assignment));
      for (const person of mixed) {
        if (!scheduled.has(person.name)) continue;
        const balance = balances.get(person.name) ?? 0;
        for (const from of config.roles) {
          // Only a move away from the side they are at least 2 ahead on
          // evens anything out.
          if (sideOf(from) * balance < 2) continue;
          if (!(assignment.slots[from.id] ?? []).includes(person.name))
            continue;
          const takers = participants.filter(
            (participant) =>
              participant.roles.includes(from.id) &&
              !scheduled.has(participant.name) &&
              (participant.availability[date] === "yes" ||
                participant.availability[date] === "maybe")
          );
          for (const to of config.roles) {
            if (
              sideOf(to) !== -sideOf(from) ||
              !person.roles.includes(to.id) ||
              (assignment.slots[to.id] ?? []).includes(person.name)
            )
              continue;
            for (const leaving of assignment.slots[to.id] ?? []) {
              const swapsBack = participantsByName
                .get(leaving)
                ?.roles.includes(from.id);
              const replacements = [
                ...(swapsBack ? [leaving] : []),
                ...takers.map((participant) => participant.name),
              ];
              for (const replacement of replacements) {
                const changes: SlotChange[] = [
                  { date, role: from, remove: person.name, add: replacement },
                  { date, role: to, remove: leaving, add: person.name },
                ];
                const candidate = applyChanges(current, changes);
                if (
                  !changesAllowed(
                    candidate,
                    changes,
                    dates,
                    config,
                    participantsByName
                  )
                )
                  continue;
                const score = scorePlan(
                  candidate,
                  dates,
                  config,
                  participantsByName
                );
                if (
                  compareScores(score, currentScore, false) > 0 ||
                  compareScores(score, currentScore, true) >= 0
                )
                  continue;
                const option = { plan: candidate, score, changes };
                if (isBetterChange(option, best, seed)) best = option;
              }
            }
          }
        }
      }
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

// `seed` decides ties between otherwise equal choices (see tieRank): the
// doodle's id, so the same doodle always gets the same plan.
export function generatePlan(
  dates: string[],
  participants: Participant[],
  config: LineupConfig,
  seed: string
): PlannerResult {
  const sortedDates = [...dates].sort();
  const state: PlannerState = {
    assignmentCounts: new Map(),
    lastAssignedDateIndex: new Map(),
    mdCounts: new Map(),
    monthlyAssignmentCounts: new Map(),
    sideBalance: new Map(),
    seed,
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
  // Pass 5: share the slots of people who sing and play between both sides,
  // see balanceSides.
  const finished = balanceSides(
    polishPlan(plan, sortedDates, participants, config, seed),
    sortedDates,
    participants,
    config,
    seed
  );

  // Pass 6: pick a musical director per date from the people on an
  // MD-eligible slot that date.
  sortedDates.forEach((date) => {
    const assignment = finished[date];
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
    const chosen = leastBusy(mdCandidates, state.mdCounts, date, state.seed);
    if (chosen) {
      assignment.md = chosen.name;
      state.mdCounts.set(chosen.name, (state.mdCounts.get(chosen.name) ?? 0) + 1);
    }
  });

  return {
    plan: finished,
    warnings: collectPlanWarnings(sortedDates, participants, finished, config),
  };
}
