// Factories that assemble a brand-new PaymentItem from form input, kept in the
// core so the UI never hand-builds (or mis-builds) one. Pure: all
// non-determinism (id generation, "now") is injected via a context object, so
// these are trivially testable and identical across every platform.
// State transitions of an existing item live in payment-item-mutations.ts.

import type { BnplProviderId } from "../constants/bnpl-providers";
import { splitMoney, type Money } from "../primitives/money";
import type { RecurrenceRule } from "../primitives/recurrence";
import type { ReminderRule } from "../primitives/reminder";
import {
  alignToOccurrence,
  nextOnGrid,
  nthWeekdayOfMonth,
  type WeekendShift,
} from "../primitives/schedule-dates";
import type { CalendarDate, Timestamp } from "../primitives/temporal";

/** A weekday-anchored rule's grid must START on the anchor — snap the chosen
 *  first date to its month's anchored day (a no-op when already matching). */
function snapToAnchor(first: CalendarDate, recurrence: RecurrenceRule): CalendarDate {
  return recurrence.unit === "month" && recurrence.anchor
    ? nthWeekdayOfMonth(first, recurrence.anchor)
    : first;
}
import type { Installment } from "./installment";
import type {
  InstallmentSchedule,
  IntroOffer,
  PaymentItem,
  RecurringSchedule,
  SettlementMode,
} from "./payment-item";

/** The user-supplied shape behind the "new subscription" form. */
export interface NewRecurringInput {
  name: string;
  amount: Money;
  recurrence: RecurrenceRule;
  firstChargeDate: CalendarDate;
  settlementMode: SettlementMode;
  accountId?: string;
  categoryId?: string;
  color?: string;
  domain?: string;
  icon?: string;
  reminder?: ReminderRule;
  reminders?: readonly ReminderRule[];
  weekendShift?: WeekendShift;
  notes?: string;
  endDate?: CalendarDate;
  /** A trial/intro offer: `amount` is the intro price (0 = free) until
   *  `introOffer.convertsOn`, then `introOffer.regularAmount`. */
  introOffer?: IntroOffer;
}

export interface MakeContext {
  id: string;
  now: Timestamp;
}

/** Build a valid, active RECURRING PaymentItem from form input. */
export function makeRecurringPaymentItem(input: NewRecurringInput, ctx: MakeContext): PaymentItem {
  const firstChargeDate = snapToAnchor(input.firstChargeDate, input.recurrence);
  const schedule: RecurringSchedule = {
    kind: "RECURRING",
    recurrence: input.recurrence,
    amount: input.amount,
    firstChargeDate,
    // The first charge hasn't happened yet, so the next one due IS the first.
    nextChargeDate: firstChargeDate,
    // The end date is a *last billing* date, so it must sit on the billing
    // grid — snap it to the latest occurrence ≤ the supplied date. Updates
    // rebuild through here, so editing the cycle realigns a stored end date.
    endDate: input.endDate
      ? alignToOccurrence(firstChargeDate, input.recurrence, input.endDate)
      : undefined,
    // Seed price history with the opening amount so later changes stay accurate.
    priceHistory: [{ amount: input.amount, effectiveFrom: firstChargeDate }],
    introOffer: input.introOffer,
  };

  return {
    id: ctx.id,
    name: input.name,
    settlementMode: input.settlementMode,
    accountId: input.accountId,
    categoryId: input.categoryId,
    color: input.color,
    domain: input.domain,
    icon: input.icon,
    reminder: input.reminder,
    reminders: input.reminders,
    weekendShift: input.weekendShift,
    notes: input.notes,
    scheduleType: "RECURRING",
    schedule,
    status: "active",
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
}

/** The user-supplied shape behind the "Pay in X" (BNPL) form. */
export interface NewInstallmentInput {
  name: string;
  totalAmount: Money;
  numberOfInstallments: number;
  recurrence: RecurrenceRule;
  firstInstallmentDate: CalendarDate;
  /** Due dates set by hand, one per payment (a provider that counts 30 days,
   *  or follows no rhythm). Used only when there is exactly one per payment;
   *  otherwise the dates follow the recurrence. */
  dueDates?: readonly CalendarDate[];
  /** Amounts set by hand, one per payment (a provider that puts the odd cent
   *  last, a larger first payment). Used only when there is exactly one per
   *  payment and they add up to the total; otherwise the total is split
   *  evenly. With `dueDates`, amount i belongs to date i. */
  amounts?: readonly Money[];
  provider?: BnplProviderId;
  settlementMode: SettlementMode;
  accountId?: string;
  categoryId?: string;
  color?: string;
  domain?: string;
  icon?: string;
  reminder?: ReminderRule;
  reminders?: readonly ReminderRule[];
  weekendShift?: WeekendShift;
  notes?: string;
}

export interface MakeInstallmentContext {
  id: string;
  now: Timestamp;
  /** Produces a fresh unique id for each generated installment. */
  makeId: () => string;
}

/** The due dates of a plan that follows its rhythm: the first date (snapped
 *  to a weekday anchor), then one step of the recurrence per payment. */
export function installmentDueDates(
  first: CalendarDate,
  recurrence: RecurrenceRule,
  count: number,
): CalendarDate[] {
  const start = snapToAnchor(first, recurrence);
  const dates = [start];
  while (dates.length < count) dates.push(nextOnGrid(start, recurrence, dates[dates.length - 1]));
  return dates;
}

/** True when a plan's stored dates are not the ones its rhythm gives: they
 *  were set by hand, and "every month" would no longer describe them. */
export function hasCustomInstallmentDates(schedule: InstallmentSchedule): boolean {
  const rhythm = installmentDueDates(
    schedule.firstInstallmentDate,
    schedule.recurrence,
    schedule.installments.length,
  );
  return schedule.installments.some((inst, i) => inst.dueDate !== rhythm[i]);
}

/** True when a plan's stored amounts are not the even split of its total:
 *  they were set by hand. */
export function hasCustomInstallmentAmounts(schedule: InstallmentSchedule): boolean {
  const even = splitMoney(schedule.totalAmount, schedule.installments.length);
  return schedule.installments.some((inst, i) => inst.amount.amount !== even[i].amount);
}

/**
 * Build an active INSTALLMENT (BNPL) PaymentItem from form input. Generates the
 * N individual installments up front — the explicit list is what makes
 * "following the X payments" easy. Amounts are an even `splitMoney` of the
 * total (summing back exactly); due dates step from the first by the
 * recurrence, unless `dueDates` gives them by hand.
 */
export function makeInstallmentPaymentItem(
  input: NewInstallmentInput,
  ctx: MakeInstallmentContext,
): PaymentItem {
  const n = Math.max(1, Math.floor(input.numberOfInstallments));
  const { amount: total, currency } = input.totalAmount;
  const byHand =
    input.amounts?.length === n &&
    input.amounts.every((a) => a.currency === currency && a.amount >= 0) &&
    input.amounts.reduce((sum, a) => sum + a.amount, 0) === total;
  const parts = byHand ? input.amounts! : splitMoney(input.totalAmount, n);

  // Hand-set dates are sorted so payment 1 is always the earliest: marking
  // "the next payment" walks the list by index. Each amount stays with its
  // date through the sort.
  const payments = (
    input.dueDates?.length === n
      ? input.dueDates
      : installmentDueDates(input.firstInstallmentDate, input.recurrence, n)
  )
    .map((dueDate, i) => ({ dueDate, amount: parts[i] }))
    .sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0));
  const firstInstallmentDate = payments[0].dueDate;
  const installments: Installment[] = payments.map(({ dueDate, amount }, i) => ({
    id: ctx.makeId(),
    installmentScheduleId: ctx.id,
    index: i + 1,
    dueDate,
    amount,
    status: "upcoming",
  }));

  const schedule: InstallmentSchedule = {
    kind: "INSTALLMENT",
    totalAmount: input.totalAmount,
    numberOfInstallments: n,
    recurrence: input.recurrence,
    firstInstallmentDate,
    installments,
    provider: input.provider,
  };

  return {
    id: ctx.id,
    name: input.name,
    settlementMode: input.settlementMode,
    accountId: input.accountId,
    categoryId: input.categoryId,
    color: input.color,
    domain: input.domain,
    icon: input.icon,
    reminder: input.reminder,
    reminders: input.reminders,
    weekendShift: input.weekendShift,
    notes: input.notes,
    scheduleType: "INSTALLMENT",
    schedule,
    status: "active",
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
}
