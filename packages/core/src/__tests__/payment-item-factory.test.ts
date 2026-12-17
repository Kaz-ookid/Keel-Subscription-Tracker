import { describe, expect, it } from "vitest";
import {
  accrueDueInstallments,
  accrueDueOccurrences,
  backdatedHistory,
  calendarDate,
  canMarkNextInstallmentPaid,
  canMarkPaid,
  fromMajor,
  hasCustomInstallmentAmounts,
  hasCustomInstallmentDates,
  installmentDueDates,
  isCurrentCyclePaid,
  isInstallmentSchedule,
  summarizeInstallmentPlan,
  isPaymentItemComplete,
  isRecurringSchedule,
  makeInstallmentPaymentItem,
  makeRecurringPaymentItem,
  markNextInstallmentPaid,
  now,
  pausePaymentItem,
  recordRecurringPayment,
  RECURRENCE_PRESETS,
  removePriceChange,
  resumePaymentItem,
  rewindRecurringPayment,
  settleImportedItem,
  skipRecurringPayment,
  sumMoney,
  unmarkLastInstallmentPaid,
  updateInstallmentPaymentItem,
  updateRecurringPaymentItem,
} from "../index";
import type { NewInstallmentInput, NewRecurringInput } from "../index";

const input: NewRecurringInput = {
  name: "Netflix",
  amount: fromMajor(15.99, "EUR"),
  recurrence: RECURRENCE_PRESETS.MONTHLY,
  firstChargeDate: calendarDate("2026-01-15"),
  settlementMode: "manual",
};

describe("makeRecurringPaymentItem", () => {
  it("builds an active recurring item, seeding priceHistory and nextChargeDate", () => {
    const item = makeRecurringPaymentItem(input, { id: "item-1", now: now() });

    expect(item.status).toBe("active");
    expect(item.scheduleType).toBe("RECURRING");
    expect(item.settlementMode).toBe("manual");
    expect(item.accountId).toBeUndefined(); // manual → not pre-linked
    if (!isRecurringSchedule(item.schedule)) throw new Error("expected recurring");
    expect(item.schedule.nextChargeDate).toBe("2026-01-15");
    expect(item.schedule.priceHistory).toEqual([
      { amount: { amount: 1599, currency: "EUR" }, effectiveFrom: "2026-01-15" },
    ]);
  });

  it("passes the identity fields (color, domain, icon) through to the item", () => {
    const item = makeRecurringPaymentItem(
      { ...input, color: "#E50914", domain: "netflix.com", icon: "tv.fill" },
      { id: "item-1", now: now() },
    );
    expect(item.color).toBe("#E50914");
    expect(item.domain).toBe("netflix.com");
    expect(item.icon).toBe("tv.fill");
  });

  it("snaps an off-grid end date down to the latest billing date", () => {
    // Bills monthly on the 15th — the 20th isn't a billing date.
    const item = makeRecurringPaymentItem(
      { ...input, endDate: calendarDate("2026-04-20") },
      { id: "item-1", now: now() },
    );
    if (!isRecurringSchedule(item.schedule)) throw new Error("expected recurring");
    expect(item.schedule.endDate).toBe("2026-04-15");
  });
});

describe("recordRecurringPayment", () => {
  it("logs a charged occurrence and advances the next due date by one cycle", () => {
    const item = makeRecurringPaymentItem(input, { id: "item-1", now: now() });

    const { item: advanced, occurrence } = recordRecurringPayment(item, {
      id: "occ-1",
      paidDate: calendarDate("2026-01-15"),
      now: now(),
      paidFromAccountId: "acc-checking",
    });

    expect(occurrence.status).toBe("charged");
    expect(occurrence.dueDate).toBe("2026-01-15");
    expect(occurrence.paidFromAccountId).toBe("acc-checking");
    expect(occurrence.amount).toEqual({ amount: 1599, currency: "EUR" });
    expect(occurrence.recordedAt).toBeTruthy(); // ledger audit timestamp

    if (!isRecurringSchedule(advanced.schedule)) throw new Error("expected recurring");
    expect(advanced.schedule.nextChargeDate).toBe("2026-02-15");
  });
});

describe("accrueDueOccurrences (automatic catch-up)", () => {
  const ids = () => {
    let n = 0;
    return () => `occ-${++n}`;
  };

  it("emits one occurrence per due date that has arrived and advances the schedule", () => {
    // First charge 2026-01-15, monthly, caught up as of 2026-03-20 → Jan, Feb, Mar.
    const item = makeRecurringPaymentItem(input, { id: "item-1", now: now() });
    const { item: advanced, occurrences } = accrueDueOccurrences(item, calendarDate("2026-03-20"), {
      now: now(),
      makeId: ids(),
    });

    expect(occurrences.map((o) => o.dueDate)).toEqual(["2026-01-15", "2026-02-15", "2026-03-15"]);
    expect(occurrences.every((o) => o.status === "charged")).toBe(true);
    if (!isRecurringSchedule(advanced.schedule)) throw new Error("expected recurring");
    expect(advanced.schedule.nextChargeDate).toBe("2026-04-15");
  });

  it("emits nothing when the first charge is still in the future", () => {
    const future: NewRecurringInput = { ...input, firstChargeDate: calendarDate("2026-12-01") };
    const item = makeRecurringPaymentItem(future, { id: "item-2", now: now() });
    const { item: same, occurrences } = accrueDueOccurrences(item, calendarDate("2026-06-08"), {
      now: now(),
      makeId: ids(),
    });

    expect(occurrences).toHaveLength(0);
    expect(same).toBe(item); // untouched
  });

  it("stops accruing at endDate and marks the item completed", () => {
    const item = makeRecurringPaymentItem(
      { ...input, settlementMode: "automatic", endDate: calendarDate("2026-03-31") },
      { id: "item-1", now: now() },
    );
    const { item: done, occurrences } = accrueDueOccurrences(item, calendarDate("2026-12-31"), {
      now: now(),
      makeId: ids(),
    });

    // Charges on Jan/Feb/Mar 15; Apr 15 is past the end date, so it's dropped.
    expect(occurrences.map((o) => o.dueDate)).toEqual(["2026-01-15", "2026-02-15", "2026-03-15"]);
    expect(done.status).toBe("completed");
  });
});

describe("makeInstallmentPaymentItem (BNPL)", () => {
  const ids = () => {
    let n = 0;
    return () => `inst-${++n}`;
  };

  it("generates N installments that step by the recurrence and sum to the total", () => {
    const item = makeInstallmentPaymentItem(
      {
        name: "iPhone (Klarna 3x)",
        totalAmount: fromMajor(300, "EUR"),
        numberOfInstallments: 3,
        recurrence: RECURRENCE_PRESETS.MONTHLY,
        firstInstallmentDate: calendarDate("2026-01-10"),
        provider: "klarna",
        settlementMode: "manual",
      },
      { id: "plan-1", now: now(), makeId: ids() },
    );

    expect(item.scheduleType).toBe("INSTALLMENT");
    if (item.schedule.kind !== "INSTALLMENT") throw new Error("expected installment");
    const s = item.schedule;

    expect(s.installments.map((i) => i.dueDate)).toEqual([
      "2026-01-10",
      "2026-02-10",
      "2026-03-10",
    ]);
    expect(s.installments.map((i) => i.index)).toEqual([1, 2, 3]);
    expect(s.installments.every((i) => i.status === "upcoming")).toBe(true);
    expect(s.installments.every((i) => i.installmentScheduleId === "plan-1")).toBe(true);
    expect(
      sumMoney(
        s.installments.map((i) => i.amount),
        "EUR",
      ),
    ).toEqual(s.totalAmount);
    expect(s.provider).toBe("klarna");
  });

  const plan: NewInstallmentInput = {
    name: "Bike (pay in 3)",
    totalAmount: fromMajor(300, "EUR"),
    numberOfInstallments: 3,
    recurrence: { unit: "day", interval: 30 },
    firstInstallmentDate: calendarDate("2026-12-13"),
    settlementMode: "manual",
  };
  const datesOf = (item: ReturnType<typeof makeInstallmentPaymentItem>) => {
    if (!isInstallmentSchedule(item.schedule)) throw new Error("expected installment");
    return item.schedule.installments.map((i) => i.dueDate);
  };

  it("steps every 30 days, as a provider that counts days does", () => {
    const item = makeInstallmentPaymentItem(plan, { id: "p", now: now(), makeId: ids() });
    expect(datesOf(item)).toEqual(["2026-12-13", "2027-01-12", "2027-02-11"]);
    if (!isInstallmentSchedule(item.schedule)) throw new Error("expected installment");
    expect(hasCustomInstallmentDates(item.schedule)).toBe(false);
  });

  it("uses dates set by hand, in date order, and starts the plan at the earliest", () => {
    const byHand = ["2027-02-20", "2026-12-13", "2027-01-05"].map(calendarDate);
    const item = makeInstallmentPaymentItem(
      { ...plan, dueDates: byHand },
      { id: "p", now: now(), makeId: ids() },
    );
    expect(datesOf(item)).toEqual(["2026-12-13", "2027-01-05", "2027-02-20"]);
    if (!isInstallmentSchedule(item.schedule)) throw new Error("expected installment");
    expect(item.schedule.firstInstallmentDate).toBe("2026-12-13");
    expect(item.schedule.installments.map((i) => i.index)).toEqual([1, 2, 3]);
    expect(hasCustomInstallmentDates(item.schedule)).toBe(true);
  });

  it("ignores hand-set dates that do not count one per payment", () => {
    const item = makeInstallmentPaymentItem(
      { ...plan, dueDates: [calendarDate("2026-12-20")] },
      { id: "p", now: now(), makeId: ids() },
    );
    expect(datesOf(item)).toEqual(
      installmentDueDates(plan.firstInstallmentDate, plan.recurrence, 3),
    );
  });

  it("keeps hand-set dates and a payment already made through an edit", () => {
    const byHand = ["2026-12-13", "2027-01-05", "2027-02-20"].map(calendarDate);
    let item = makeInstallmentPaymentItem(
      { ...plan, dueDates: byHand },
      { id: "p", now: now(), makeId: ids() },
    );
    item = markNextInstallmentPaid(item, { paidDate: calendarDate("2026-12-13"), now: now() });
    const moved = [byHand[0], byHand[1], calendarDate("2027-03-01")];
    const edited = updateInstallmentPaymentItem(
      item,
      { ...plan, name: "Bike", dueDates: moved },
      { now: now(), makeId: ids() },
    );
    expect(datesOf(edited)).toEqual(moved);
    if (!isInstallmentSchedule(edited.schedule)) throw new Error("expected installment");
    expect(edited.schedule.installments.map((i) => i.status)).toEqual([
      "paid",
      "upcoming",
      "upcoming",
    ]);
  });

  const centsOf = (item: ReturnType<typeof makeInstallmentPaymentItem>) => {
    if (!isInstallmentSchedule(item.schedule)) throw new Error("expected installment");
    return item.schedule.installments.map((i) => i.amount.amount);
  };
  const money = (cents: number) => ({ amount: cents, currency: plan.totalAmount.currency });
  const even = centsOf(makeInstallmentPaymentItem(plan, { id: "p", now: now(), makeId: ids() }));
  // The even split with one cent moved from the first payment to the last.
  const moved = [even[0] - 1, even[1], even[2] + 1];

  it("uses amounts set by hand when they add up to the total", () => {
    const item = makeInstallmentPaymentItem(
      { ...plan, amounts: moved.map(money) },
      { id: "p", now: now(), makeId: ids() },
    );
    expect(centsOf(item)).toEqual(moved);
    if (!isInstallmentSchedule(item.schedule)) throw new Error("expected installment");
    expect(hasCustomInstallmentAmounts(item.schedule)).toBe(true);
    expect(hasCustomInstallmentDates(item.schedule)).toBe(false);
  });

  it("splits evenly when hand amounts do not add up or do not count one per payment", () => {
    const make = (amounts: number[]) =>
      makeInstallmentPaymentItem(
        { ...plan, amounts: amounts.map(money) },
        { id: "p", now: now(), makeId: ids() },
      );
    expect(centsOf(make([even[0] + 1, even[1], even[2]]))).toEqual(even);
    expect(centsOf(make([even[0] + even[1], even[2]]))).toEqual(even);
    const item = make(even);
    if (!isInstallmentSchedule(item.schedule)) throw new Error("expected installment");
    expect(hasCustomInstallmentAmounts(item.schedule)).toBe(false);
  });

  it("keeps each hand amount with its hand date, and through an edit", () => {
    const byHand = ["2027-02-20", "2026-12-13", "2027-01-05"].map(calendarDate);
    let item = makeInstallmentPaymentItem(
      { ...plan, dueDates: byHand, amounts: moved.map(money) },
      { id: "p", now: now(), makeId: ids() },
    );
    // Sorted by date: the amount typed beside 20 February is now the last.
    expect(centsOf(item)).toEqual([moved[1], moved[2], moved[0]]);
    item = markNextInstallmentPaid(item, { paidDate: calendarDate("2026-12-13"), now: now() });
    const edited = updateInstallmentPaymentItem(
      item,
      { ...plan, amounts: moved.map(money) },
      { now: now(), makeId: ids() },
    );
    expect(centsOf(edited)).toEqual(moved);
    if (!isInstallmentSchedule(edited.schedule)) throw new Error("expected installment");
    expect(edited.schedule.installments[0].status).toBe("paid");
  });
});

describe("update helpers", () => {
  // input: Netflix, 15.99 EUR, monthly, first charge 2026-01-15, manual.

  it("keeps nextChargeDate (and id/createdAt) when the schedule is unchanged", () => {
    const existing = makeRecurringPaymentItem(input, { id: "item-1", now: now() });
    const edited = updateRecurringPaymentItem(
      existing,
      { ...input, name: "Renamed" },
      { now: now(), lastChargedDate: calendarDate("2026-04-15") },
    );
    expect(edited.id).toBe("item-1");
    expect(edited.createdAt).toBe(existing.createdAt);
    if (!isRecurringSchedule(edited.schedule)) throw new Error("expected recurring");
    expect(edited.schedule.nextChargeDate).toBe("2026-05-15"); // first monthly after last charge
  });

  it("keeps a cursor a resume moved forward, so an edit never rewinds it", () => {
    // Charged Jan 15, paused, resumed May 20: the cursor sits on Jun 15
    // with no ledger row for Feb..May. A rename must not recompute it from
    // the last charge, or the next catch-up would log four paused months.
    const existing = makeRecurringPaymentItem(
      { ...input, settlementMode: "automatic" },
      { id: "item-1", now: now() },
    );
    const paused = pausePaymentItem(existing, { now: now() });
    const resumed = resumePaymentItem(paused, { now: now(), asOf: calendarDate("2026-05-20") });
    if (!isRecurringSchedule(resumed.schedule)) throw new Error("expected recurring");
    expect(resumed.schedule.nextChargeDate).toBe("2026-06-15");
    const renamed = updateRecurringPaymentItem(
      resumed,
      { ...input, settlementMode: "automatic", name: "Renamed" },
      { now: now(), lastChargedDate: calendarDate("2026-01-15") },
    );
    if (!isRecurringSchedule(renamed.schedule)) throw new Error("expected recurring");
    expect(renamed.schedule.nextChargeDate).toBe("2026-06-15");
  });

  it("moves nextChargeDate when the recurrence changes", () => {
    const existing = makeRecurringPaymentItem(input, { id: "item-1", now: now() });
    const edited = updateRecurringPaymentItem(
      existing,
      { ...input, recurrence: RECURRENCE_PRESETS.WEEKLY },
      { now: now(), lastChargedDate: calendarDate("2026-03-15") },
    );
    if (!isRecurringSchedule(edited.schedule)) throw new Error("expected recurring");
    expect(edited.schedule.nextChargeDate).toBe("2026-03-19"); // next weekly slot after last charge
  });

  it("sets nextChargeDate to the new first billing when nothing has been charged", () => {
    const existing = makeRecurringPaymentItem(input, { id: "item-1", now: now() });
    const edited = updateRecurringPaymentItem(
      existing,
      { ...input, firstChargeDate: calendarDate("2026-08-01") },
      { now: now() },
    );
    if (!isRecurringSchedule(edited.schedule)) throw new Error("expected recurring");
    expect(edited.schedule.nextChargeDate).toBe("2026-08-01");
  });

  it("appends a price-history entry only when the amount changes", () => {
    const existing = makeRecurringPaymentItem(input, { id: "item-1", now: now() });
    if (!isRecurringSchedule(existing.schedule)) throw new Error("expected recurring");
    expect(existing.schedule.priceHistory).toHaveLength(1);

    const renamed = updateRecurringPaymentItem(existing, { ...input, name: "x" }, { now: now() });
    if (!isRecurringSchedule(renamed.schedule)) throw new Error("expected recurring");
    expect(renamed.schedule.priceHistory).toHaveLength(1);

    const repriced = updateRecurringPaymentItem(
      existing,
      { ...input, amount: fromMajor(19.99, "EUR") },
      { now: now() },
    );
    if (!isRecurringSchedule(repriced.schedule)) throw new Error("expected recurring");
    expect(repriced.schedule.priceHistory).toHaveLength(2);
    expect(repriced.schedule.priceHistory[1].amount).toEqual({ amount: 1999, currency: "EUR" });
  });

  it("a correction rewrites the latest price in place instead of appending", () => {
    // Signed up with a typo (15.99 should have been 12.99): the fix must not
    // read as a price change.
    const existing = makeRecurringPaymentItem(input, { id: "item-1", now: now() });
    const fixed = updateRecurringPaymentItem(
      existing,
      { ...input, amount: fromMajor(12.99, "EUR") },
      { now: now(), priceEdit: "correction" },
    );
    if (!isRecurringSchedule(fixed.schedule)) throw new Error("expected recurring");
    expect(fixed.schedule.priceHistory).toEqual([
      { amount: { amount: 1299, currency: "EUR" }, effectiveFrom: "2026-01-15" },
    ]);
    expect(fixed.schedule.amount).toEqual({ amount: 1299, currency: "EUR" });
  });

  it("a correction that restores the previous price collapses the bogus change", () => {
    const existing = makeRecurringPaymentItem(input, { id: "item-1", now: now() });
    // A mistaken "change" to 19.99 got recorded…
    const mistaken = updateRecurringPaymentItem(
      existing,
      { ...input, amount: fromMajor(19.99, "EUR") },
      { now: now() },
    );
    // …then corrected back to the real price: history collapses to one entry.
    const healed = updateRecurringPaymentItem(
      mistaken,
      { ...input, amount: fromMajor(15.99, "EUR") },
      { now: now(), priceEdit: "correction" },
    );
    if (!isRecurringSchedule(healed.schedule)) throw new Error("expected recurring");
    expect(healed.schedule.priceHistory).toEqual([
      { amount: { amount: 1599, currency: "EUR" }, effectiveFrom: "2026-01-15" },
    ]);
  });

  it("removePriceChange erases a recorded change and reverts the price", () => {
    const existing = makeRecurringPaymentItem(input, { id: "item-1", now: now() });
    const repriced = updateRecurringPaymentItem(
      existing,
      { ...input, amount: fromMajor(19.99, "EUR") },
      { now: now() },
    );
    if (!isRecurringSchedule(repriced.schedule)) throw new Error("expected recurring");
    const effectiveFrom = repriced.schedule.priceHistory[1].effectiveFrom;

    const reverted = removePriceChange(repriced, { effectiveFrom, now: now() });
    if (!isRecurringSchedule(reverted.schedule)) throw new Error("expected recurring");
    expect(reverted.schedule.priceHistory).toHaveLength(1);
    expect(reverted.schedule.amount).toEqual({ amount: 1599, currency: "EUR" });

    // The signup entry is not a change: asking to remove it is a no-op.
    expect(
      removePriceChange(reverted, { effectiveFrom: calendarDate("2026-01-15"), now: now() }),
    ).toBe(reverted);
  });

  it("edits an installment plan, regenerating installments, keeping id + createdAt", () => {
    const ids = () => {
      let n = 0;
      return () => `inst-${++n}`;
    };
    const plan: NewInstallmentInput = {
      name: "Sofa",
      totalAmount: fromMajor(300, "EUR"),
      numberOfInstallments: 3,
      recurrence: RECURRENCE_PRESETS.MONTHLY,
      firstInstallmentDate: calendarDate("2026-01-10"),
      settlementMode: "manual",
    };
    const original = makeInstallmentPaymentItem(plan, { id: "plan-1", now: now(), makeId: ids() });

    const edited = updateInstallmentPaymentItem(
      original,
      { ...plan, numberOfInstallments: 4 },
      { now: now(), makeId: ids() },
    );

    expect(edited.id).toBe("plan-1");
    expect(edited.createdAt).toBe(original.createdAt);
    if (!isInstallmentSchedule(edited.schedule)) throw new Error("expected installment");
    expect(edited.schedule.installments).toHaveLength(4);
    expect(
      sumMoney(
        edited.schedule.installments.map((i) => i.amount),
        "EUR",
      ),
    ).toEqual(edited.schedule.totalAmount);
  });

  it("keeps paid installments (and ids) through a no-change save", () => {
    const ids = (prefix: string) => {
      let n = 0;
      return () => `${prefix}-${++n}`;
    };
    const plan: NewInstallmentInput = {
      name: "Sofa",
      totalAmount: fromMajor(300, "EUR"),
      numberOfInstallments: 3,
      recurrence: RECURRENCE_PRESETS.MONTHLY,
      firstInstallmentDate: calendarDate("2026-01-10"),
      settlementMode: "manual",
    };
    let item = makeInstallmentPaymentItem(plan, { id: "plan-1", now: now(), makeId: ids("a") });
    item = markNextInstallmentPaid(item, { paidDate: calendarDate("2026-01-10"), now: now() });

    const saved = updateInstallmentPaymentItem(item, plan, { now: now(), makeId: ids("b") });
    if (!isInstallmentSchedule(saved.schedule)) throw new Error("expected installment");
    if (!isInstallmentSchedule(item.schedule)) throw new Error("expected installment");
    expect(saved.schedule.installments).toEqual(item.schedule.installments);
  });

  it("keeps payments already made when the plan grows or shrinks", () => {
    const ids = (prefix: string) => {
      let n = 0;
      return () => `${prefix}-${++n}`;
    };
    const plan: NewInstallmentInput = {
      name: "Phone",
      totalAmount: fromMajor(400, "EUR"),
      numberOfInstallments: 4,
      recurrence: RECURRENCE_PRESETS.MONTHLY,
      firstInstallmentDate: calendarDate("2026-01-10"),
      settlementMode: "manual",
    };
    let item = makeInstallmentPaymentItem(plan, { id: "p1", now: now(), makeId: ids("a") });
    item = markNextInstallmentPaid(item, { paidDate: calendarDate("2026-01-10"), now: now() });
    item = markNextInstallmentPaid(item, { paidDate: calendarDate("2026-02-10"), now: now() });

    // Grow 4 → 6: the two payments made stay made.
    const grown = updateInstallmentPaymentItem(
      item,
      { ...plan, numberOfInstallments: 6 },
      { now: now(), makeId: ids("b") },
    );
    if (!isInstallmentSchedule(grown.schedule)) throw new Error("expected installment");
    expect(grown.schedule.installments.filter((i) => i.status === "paid")).toHaveLength(2);
    expect(grown.schedule.installments[0].paidDate).toBe("2026-01-10");

    // Shrink 4 → 2 with 2 already paid: the plan reads as complete.
    const shrunk = updateInstallmentPaymentItem(
      item,
      { ...plan, numberOfInstallments: 2 },
      { now: now(), makeId: ids("c") },
    );
    expect(isPaymentItemComplete(shrunk)).toBe(true);
  });
});

describe("completion lifecycle", () => {
  const ids = () => {
    let n = 0;
    return () => `i-${++n}`;
  };

  it("stays open past its end date until the last billing is settled", () => {
    // Manual, monthly on the 15th, ending 2026-03-15: a passed end date is
    // not completion while the March charge was never ticked (it must stay
    // overdue and markable), and it is complete the moment it is.
    let item = makeRecurringPaymentItem(
      { ...input, endDate: calendarDate("2026-03-15") },
      { id: "r1", now: now() },
    );
    expect(isPaymentItemComplete(item)).toBe(false);
    expect(canMarkPaid(item, calendarDate("2026-04-01"))).toBe(true);
    for (let n = 1; n <= 3; n++) {
      item = recordRecurringPayment(item, {
        id: `occ-${n}`,
        paidDate: calendarDate("2026-04-01"),
        now: now(),
      }).item;
    }
    expect(isPaymentItemComplete(item)).toBe(true);
  });

  it("never completes a recurring item without an end date", () => {
    const item = makeRecurringPaymentItem(input, { id: "r2", now: now() });
    expect(isPaymentItemComplete(item)).toBe(false);
  });

  it("completes once the last billing is paid, even before the end date arrives", () => {
    // Monthly on the 15th, ending 2026-03-15 → three billings: Jan, Feb, Mar.
    let item = makeRecurringPaymentItem(
      { ...input, endDate: calendarDate("2026-03-15") },
      { id: "r3", now: now() },
    );
    const pay = (n: number) =>
      recordRecurringPayment(item, {
        id: `occ-${n}`,
        paidDate: calendarDate("2026-01-20"),
        now: now(),
      }).item;

    item = pay(1);
    item = pay(2);
    expect(isPaymentItemComplete(item)).toBe(false);

    item = pay(3); // the March 15 billing — cursor moves past the end date
    if (!isRecurringSchedule(item.schedule)) throw new Error("expected recurring");
    expect(item.schedule.nextChargeDate).toBe("2026-04-15");
    expect(isPaymentItemComplete(item)).toBe(true);
  });

  it("marks the next installment paid and completes the plan after the last", () => {
    const plan: NewInstallmentInput = {
      name: "TV",
      totalAmount: fromMajor(300, "EUR"),
      numberOfInstallments: 3,
      recurrence: RECURRENCE_PRESETS.MONTHLY,
      firstInstallmentDate: calendarDate("2026-01-10"),
      settlementMode: "manual",
    };
    let item = makeInstallmentPaymentItem(plan, { id: "p1", now: now(), makeId: ids() });
    const today = calendarDate("2026-06-01");
    expect(isPaymentItemComplete(item)).toBe(false);

    item = markNextInstallmentPaid(item, { paidDate: today, now: now() });
    if (!isInstallmentSchedule(item.schedule)) throw new Error("expected installment");
    expect(item.schedule.installments.filter((i) => i.status === "paid")).toHaveLength(1);

    item = markNextInstallmentPaid(item, { paidDate: today, now: now() });
    item = markNextInstallmentPaid(item, { paidDate: today, now: now() });
    expect(isPaymentItemComplete(item)).toBe(true);

    // A further mark is a no-op once everything is covered.
    const same = markNextInstallmentPaid(item, { paidDate: today, now: now() });
    expect(same).toBe(item);
  });
});

describe("canMarkNextInstallmentPaid (current-cycle cap)", () => {
  const ids = () => {
    let n = 0;
    return () => `i-${++n}`;
  };
  const plan = {
    name: "TV",
    totalAmount: fromMajor(300, "EUR"),
    numberOfInstallments: 3,
    recurrence: RECURRENCE_PRESETS.MONTHLY,
    firstInstallmentDate: calendarDate("2026-06-10"),
    settlementMode: "manual" as const,
  };

  it("allows due, overdue and same-month payments — never a later month", () => {
    let item = makeInstallmentPaymentItem(plan, { id: "p1", now: now(), makeId: ids() });

    // Early in the month, the 10th is later this same month → markable.
    expect(canMarkNextInstallmentPaid(item, calendarDate("2026-06-01"))).toBe(true);
    // Overdue → still markable.
    expect(canMarkNextInstallmentPaid(item, calendarDate("2026-06-20"))).toBe(true);

    // Pay June: July's installment belongs to next month…
    item = markNextInstallmentPaid(item, { paidDate: calendarDate("2026-06-01"), now: now() });
    expect(canMarkNextInstallmentPaid(item, calendarDate("2026-06-01"))).toBe(false);
    expect(canMarkNextInstallmentPaid(item, calendarDate("2026-06-30"))).toBe(false);
    // …and unlocks once July starts.
    expect(canMarkNextInstallmentPaid(item, calendarDate("2026-07-01"))).toBe(true);
  });

  it("is false for complete plans, paused items and recurring items", () => {
    let item = makeInstallmentPaymentItem(
      { ...plan, numberOfInstallments: 1 },
      { id: "p2", now: now(), makeId: ids() },
    );
    item = markNextInstallmentPaid(item, { paidDate: calendarDate("2026-06-10"), now: now() });
    expect(canMarkNextInstallmentPaid(item, calendarDate("2026-06-10"))).toBe(false); // complete

    const paused = pausePaymentItem(
      makeInstallmentPaymentItem(plan, { id: "p3", now: now(), makeId: ids() }),
      { now: now() },
    );
    expect(canMarkNextInstallmentPaid(paused, calendarDate("2026-06-01"))).toBe(false);

    const sub = makeRecurringPaymentItem(input, { id: "r1", now: now() });
    expect(canMarkNextInstallmentPaid(sub, calendarDate("2026-06-01"))).toBe(false);
  });
});

describe("canMarkPaid (unified cycle cap)", () => {
  it("caps manual recurring subscriptions exactly like installments", () => {
    // Manual, monthly on the 15th.
    const item = makeRecurringPaymentItem(input, { id: "r1", now: now() });

    // Later this month, or overdue → markable.
    expect(canMarkPaid(item, calendarDate("2026-01-02"))).toBe(true);
    expect(canMarkPaid(item, calendarDate("2026-02-01"))).toBe(true);

    // Pay January: February's billing is a later month for the rest of January…
    const { item: paid } = recordRecurringPayment(item, {
      id: "occ-1",
      paidDate: calendarDate("2026-01-15"),
      now: now(),
    });
    expect(canMarkPaid(paid, calendarDate("2026-01-16"))).toBe(false);
    expect(canMarkPaid(paid, calendarDate("2026-01-31"))).toBe(false);
    // …and unlocks once February starts.
    expect(canMarkPaid(paid, calendarDate("2026-02-01"))).toBe(true);
  });

  it("never allows automatic, paused or ended items", () => {
    const auto = makeRecurringPaymentItem(
      { ...input, settlementMode: "automatic" },
      { id: "r2", now: now() },
    );
    expect(canMarkPaid(auto, calendarDate("2026-01-02"))).toBe(false);

    const paused = pausePaymentItem(makeRecurringPaymentItem(input, { id: "r3", now: now() }), {
      now: now(),
    });
    expect(canMarkPaid(paused, calendarDate("2026-01-02"))).toBe(false);

    // Ended on paper (last billing Feb 15) but never ticked: the two charges
    // are overdue and must stay markable; once both are, nothing is left.
    let ended = makeRecurringPaymentItem(
      { ...input, endDate: calendarDate("2026-02-15") },
      { id: "r4", now: now() },
    );
    expect(canMarkPaid(ended, calendarDate("2026-03-01"))).toBe(true);
    for (let n = 1; n <= 2; n++) {
      ended = recordRecurringPayment(ended, {
        id: `occ-end-${n}`,
        paidDate: calendarDate("2026-03-01"),
        now: now(),
      }).item;
    }
    expect(canMarkPaid(ended, calendarDate("2026-03-01"))).toBe(false);
  });
});

describe("automatic Pay-in-X", () => {
  const ids = () => {
    let n = 0;
    return () => `ai-${++n}`;
  };
  const autoPlan: NewInstallmentInput = {
    name: "Sofa (auto)",
    totalAmount: fromMajor(300, "EUR"),
    numberOfInstallments: 3,
    recurrence: RECURRENCE_PRESETS.MONTHLY,
    firstInstallmentDate: calendarDate("2026-01-10"),
    settlementMode: "automatic",
    accountId: "acc-1",
  };

  it("never offers a manual tick-off for an automatic plan", () => {
    const item = makeInstallmentPaymentItem(autoPlan, { id: "p1", now: now(), makeId: ids() });
    // Jan 10 is due, but it's automatic → not hand-tickable.
    expect(canMarkPaid(item, calendarDate("2026-01-10"))).toBe(false);
    // The same plan as manual IS tickable in that state.
    const manual = makeInstallmentPaymentItem(
      { ...autoPlan, settlementMode: "manual" },
      { id: "p2", now: now(), makeId: ids() },
    );
    expect(canMarkPaid(manual, calendarDate("2026-01-10"))).toBe(true);
  });

  it("auto-covers installments whose due date has arrived", () => {
    const item = makeInstallmentPaymentItem(autoPlan, { id: "p1", now: now(), makeId: ids() });
    // By Feb 15, Jan 10 and Feb 10 have come due; Mar 10 hasn't.
    const caught = accrueDueInstallments(item, calendarDate("2026-02-15"), { now: now() });
    if (!isInstallmentSchedule(caught.schedule)) throw new Error("expected installment");
    const plan = summarizeInstallmentPlan(caught.schedule);
    expect(plan.paidCount).toBe(2);
    expect(plan.nextDue?.dueDate).toBe("2026-03-10");
    // Paid installments are dated to their due date and drawn from the account.
    const first = caught.schedule.installments[0];
    expect(first.status).toBe("paid");
    expect(first.paidDate).toBe("2026-01-10");
    expect(first.paidFromAccountId).toBe("acc-1");
  });

  it("is a no-op once everything due is already covered", () => {
    const item = makeInstallmentPaymentItem(autoPlan, { id: "p1", now: now(), makeId: ids() });
    const once = accrueDueInstallments(item, calendarDate("2026-02-15"), { now: now() });
    const twice = accrueDueInstallments(once, calendarDate("2026-02-15"), { now: now() });
    expect(twice).toBe(once); // same reference — nothing changed
  });
});

describe("rewindRecurringPayment", () => {
  it("steps the cursor back to the undone due date, never forward", () => {
    const item = makeRecurringPaymentItem(input, { id: "r1", now: now() });
    const { item: paid } = recordRecurringPayment(item, {
      id: "occ-1",
      paidDate: calendarDate("2026-01-15"),
      now: now(),
    });

    const undone = rewindRecurringPayment(paid, {
      toDueDate: calendarDate("2026-01-15"),
      now: now(),
    });
    if (!isRecurringSchedule(undone.schedule)) throw new Error("expected recurring");
    expect(undone.schedule.nextChargeDate).toBe("2026-01-15");

    // Forward "rewinds" are refused.
    expect(
      rewindRecurringPayment(paid, { toDueDate: calendarDate("2026-06-15"), now: now() }),
    ).toBe(paid);
  });
});

describe("unmarkLastInstallmentPaid", () => {
  const ids = () => {
    let n = 0;
    return () => `i-${++n}`;
  };

  it("reverts the most recent payment, clearing its paid fields", () => {
    let item = makeInstallmentPaymentItem(
      {
        name: "TV",
        totalAmount: fromMajor(300, "EUR"),
        numberOfInstallments: 3,
        recurrence: RECURRENCE_PRESETS.MONTHLY,
        firstInstallmentDate: calendarDate("2026-06-10"),
        settlementMode: "manual",
      },
      { id: "p1", now: now(), makeId: ids() },
    );
    item = markNextInstallmentPaid(item, { paidDate: calendarDate("2026-06-10"), now: now() });
    item = markNextInstallmentPaid(item, { paidDate: calendarDate("2026-07-10"), now: now() });

    const undone = unmarkLastInstallmentPaid(item, { now: now() });
    if (!isInstallmentSchedule(undone.schedule)) throw new Error("expected installment");
    expect(undone.schedule.installments.map((i) => i.status)).toEqual([
      "paid",
      "upcoming",
      "upcoming",
    ]);
    expect(undone.schedule.installments[1].paidDate).toBeUndefined();

    // Nothing covered → no-op.
    const fresh = unmarkLastInstallmentPaid(unmarkLastInstallmentPaid(undone, { now: now() }), {
      now: now(),
    });
    expect(unmarkLastInstallmentPaid(fresh, { now: now() })).toBe(fresh);
  });
});

describe("pause / resume", () => {
  it("stays paused through an edit, so the paused months are never caught up as paid", () => {
    const paused = pausePaymentItem(makeRecurringPaymentItem(input, { id: "r1", now: now() }), {
      now: now(),
    });
    const edited = updateRecurringPaymentItem(
      paused,
      { ...input, name: "Renamed" },
      { now: now() },
    );
    expect(edited.status).toBe("paused");
    expect(edited.name).toBe("Renamed");
  });

  it("pauses an active item and resumes without back-charging the gap", () => {
    const item = makeRecurringPaymentItem(input, { id: "r1", now: now() });
    const paused = pausePaymentItem(item, { now: now() });
    expect(paused.status).toBe("paused");

    // Paused Jan→June; resuming must NOT owe Feb–June: the cursor jumps to
    // the next grid date after asOf (bills on the 15th → 2026-07-15).
    const resumed = resumePaymentItem(paused, { now: now(), asOf: calendarDate("2026-06-20") });
    expect(resumed.status).toBe("active");
    if (!isRecurringSchedule(resumed.schedule)) throw new Error("expected recurring");
    expect(resumed.schedule.nextChargeDate).toBe("2026-07-15");

    // A cursor already in the future stays put.
    const pausedEarly = pausePaymentItem(item, { now: now() });
    const resumedEarly = resumePaymentItem(pausedEarly, {
      now: now(),
      asOf: calendarDate("2026-01-01"),
    });
    if (!isRecurringSchedule(resumedEarly.schedule)) throw new Error("expected recurring");
    expect(resumedEarly.schedule.nextChargeDate).toBe("2026-01-15");

    // Guards: pause is a no-op on non-active, resume on non-paused.
    expect(pausePaymentItem(paused, { now: now() })).toBe(paused);
    expect(resumePaymentItem(item, { now: now(), asOf: calendarDate("2026-06-20") })).toBe(item);
  });
});

describe("backdatedHistory (a first date moved into the past)", () => {
  it("logs the cycles between the new first date and the old one as paid", () => {
    // Monthly on the 15th, first set to October, then moved back to July.
    const item = makeRecurringPaymentItem(
      { ...input, settlementMode: "manual", firstChargeDate: calendarDate("2026-07-15") },
      { id: "item-b", now: now() },
    );
    let n = 0;
    const history = backdatedHistory(item, calendarDate("2026-10-15"), {
      now: now(),
      makeId: () => `h-${++n}`,
    });
    expect(history.map((o) => o.dueDate)).toEqual(["2026-07-15", "2026-08-15", "2026-09-15"]);
    expect(history.every((o) => o.status === "charged")).toBe(true);
  });

  it("logs nothing when the date did not move earlier", () => {
    const item = makeRecurringPaymentItem(
      { ...input, firstChargeDate: calendarDate("2026-10-15") },
      { id: "item-c", now: now() },
    );
    expect(
      backdatedHistory(item, calendarDate("2026-07-15"), { now: now(), makeId: () => "x" }),
    ).toEqual([]);
  });
});

describe("settleImportedItem (an import lands)", () => {
  const ids = () => {
    let n = 0;
    return () => `occ-${++n}`;
  };

  it("settles earlier months for a manual item and leaves this month open", () => {
    // Monthly on the 15th since January, manual, imported on 2026-03-20:
    // January and February were paid outside the app; March is to tick.
    const item = makeRecurringPaymentItem(
      { ...input, settlementMode: "manual" },
      { id: "item-m", now: now() },
    );
    const { item: landed, occurrences } = settleImportedItem(item, calendarDate("2026-03-20"), {
      now: now(),
      makeId: ids(),
    });
    expect(occurrences.map((o) => o.dueDate)).toEqual(["2026-01-15", "2026-02-15"]);
    if (!isRecurringSchedule(landed.schedule)) throw new Error("expected recurring");
    expect(landed.schedule.nextChargeDate).toBe("2026-03-15");
  });

  it("settles this month too for an automatic item", () => {
    const item = makeRecurringPaymentItem(
      { ...input, settlementMode: "automatic" },
      { id: "item-a", now: now() },
    );
    const { occurrences } = settleImportedItem(item, calendarDate("2026-03-20"), {
      now: now(),
      makeId: ids(),
    });
    expect(occurrences.map((o) => o.dueDate)).toEqual(["2026-01-15", "2026-02-15", "2026-03-15"]);
  });

  it("does the same for a pay-in-X plan", () => {
    const plan = makeInstallmentPaymentItem(
      {
        name: "Sofa (Klarna 3x)",
        totalAmount: fromMajor(300, "EUR"),
        numberOfInstallments: 3,
        recurrence: RECURRENCE_PRESETS.MONTHLY,
        firstInstallmentDate: calendarDate("2026-01-10"),
        provider: "klarna",
        settlementMode: "manual",
      },
      { id: "plan-m", now: now(), makeId: ids() },
    );
    const { item: landed } = settleImportedItem(plan, calendarDate("2026-03-20"), {
      now: now(),
      makeId: ids(),
    });
    if (landed.schedule.kind !== "INSTALLMENT") throw new Error("expected installments");
    expect(landed.schedule.installments.map((i) => i.status)).toEqual(["paid", "paid", "upcoming"]);
  });
});

describe("pause / resume, knowing the day the pause began", () => {
  const nextOf = (item: ReturnType<typeof makeRecurringPaymentItem>) => {
    if (!isRecurringSchedule(item.schedule)) throw new Error("expected recurring");
    return item.schedule.nextChargeDate;
  };
  // Monthly on the 15th, nothing ticked: the January billing is the cursor.
  const item = makeRecurringPaymentItem(input, { id: "r1", now: now() });

  it("gives the item back as it was when nothing fell due during the pause", () => {
    // January 15 is overdue on the 20th; pause and resume that same day.
    const day = calendarDate("2026-01-20");
    const paused = pausePaymentItem(item, { now: now(), today: day });
    expect(paused.pausedOn).toBe("2026-01-20");
    const resumed = resumePaymentItem(paused, { now: now(), asOf: day });
    expect(nextOf(resumed)).toBe("2026-01-15");
    expect(resumed.pausedOn).toBeUndefined();
    expect(canMarkPaid(resumed, day)).toBe(true);
    // Still nothing due by February 14: the overdue payment stays owed.
    const later = resumePaymentItem(paused, { now: now(), asOf: calendarDate("2026-02-14") });
    expect(nextOf(later)).toBe("2026-01-15");
  });

  it("skips what fell due during the pause", () => {
    const paused = pausePaymentItem(item, { now: now(), today: calendarDate("2026-01-20") });
    // February 15 fell due while paused: the pause was real, the cursor moves on.
    const resumed = resumePaymentItem(paused, { now: now(), asOf: calendarDate("2026-02-15") });
    expect(nextOf(resumed)).toBe("2026-03-15");
    // Paused before the billing, resumed after it: that billing is skipped.
    const early = pausePaymentItem(item, { now: now(), today: calendarDate("2026-01-10") });
    expect(nextOf(resumePaymentItem(early, { now: now(), asOf: calendarDate("2026-01-16") }))).toBe(
      "2026-02-15",
    );
    // Paused on the billing day itself: not paying it is what the pause says.
    const sameDay = pausePaymentItem(item, { now: now(), today: calendarDate("2026-01-15") });
    expect(
      nextOf(resumePaymentItem(sameDay, { now: now(), asOf: calendarDate("2026-01-15") })),
    ).toBe("2026-02-15");
  });

  it("keeps the pause's day through an edit", () => {
    const paused = pausePaymentItem(item, { now: now(), today: calendarDate("2026-01-20") });
    const edited = updateRecurringPaymentItem(
      paused,
      { ...input, name: "Renamed" },
      { now: now() },
    );
    expect(edited.pausedOn).toBe("2026-01-20");
  });
});

describe("isCurrentCyclePaid", () => {
  const item = makeRecurringPaymentItem(input, { id: "r1", now: now() });
  const pay = (i: typeof item, id: string) =>
    recordRecurringPayment(i, { id, paidDate: calendarDate("2026-01-15"), now: now() });

  it("is true right after a tick, false before it and after its undo", () => {
    expect(isCurrentCyclePaid(item, [])).toBe(false);
    const paid = pay(item, "o1");
    expect(isCurrentCyclePaid(paid.item, [paid.occurrence])).toBe(true);
    const undone = rewindRecurringPayment(paid.item, {
      toDueDate: calendarDate("2026-01-15"),
      now: now(),
    });
    expect(isCurrentCyclePaid(undone, [])).toBe(false);
  });

  it("is false after a skipped cycle and after a pause moved the cursor", () => {
    const skipped = skipRecurringPayment(item, { id: "s1", now: now() });
    expect(isCurrentCyclePaid(skipped.item, [skipped.occurrence])).toBe(false);
    // Paid January, then paused over February and March: April is next, and
    // the last payment is not the cycle before it.
    const paid = pay(item, "o1");
    const paused = pausePaymentItem(paid.item, { now: now(), today: calendarDate("2026-01-20") });
    const resumed = resumePaymentItem(paused, { now: now(), asOf: calendarDate("2026-03-20") });
    expect(isCurrentCyclePaid(resumed, [paid.occurrence])).toBe(false);
  });

  it("only speaks for manual subscriptions", () => {
    const auto = makeRecurringPaymentItem(
      { ...input, settlementMode: "automatic" },
      { id: "a1", now: now() },
    );
    const paid = pay(auto, "o1");
    expect(isCurrentCyclePaid(paid.item, [paid.occurrence])).toBe(false);
  });
});
