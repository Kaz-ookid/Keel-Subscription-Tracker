import {
  addRecurrence,
  calendarDate,
  cancelPlansAhead,
  canMarkPaid,
  COVERED_INSTALLMENT_STATUSES,
  endOfMonth,
  formatCalendarDate,
  formatTotalsIn,
  isInstallmentSchedule,
  projectCharges,
  sumByCurrency,
  summarizeCommitments,
  today,
  type CalendarDate,
  type PaymentItem,
  type ProjectedCharge,
  formatMoney,
  priceChangesAhead,
} from "@keel/core";
import { useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { dayLabel, monthNameOf } from "../../i18n/dates";
import { hapticMarkPaid } from "../../lib/haptics";
import { useRatingPrompt } from "../../lib/rating";
import Animated from "react-native-reanimated";

import { foldIn, foldOut } from "../../lib/motion";
import { AccountChipsRow, ALL_ACCOUNTS, inAccounts } from "./AccountChipsRow";
import { EmptyState } from "../ui/EmptyState";
import { Fold } from "../ui/Fold";
import { SectionDivider } from "../ui/SectionDivider";
import { useAppActions, useAppData } from "../../state/app-state";
import { spacing, type ThemeColors, typography, useStyles, useTheme } from "../../theme";
import { HeroCard } from "../HeroCard";
import { BrandBadge } from "../BrandBadge";
import { UpcomingRow } from "../UpcomingRow";

/** How many changes ahead show before the rest folds away. */
const CHANGES_SHOWN = 3;

/** A timeline row: a projected charge, or a settled one kept for completeness. */
type Entry = ProjectedCharge & { paid?: boolean; skipped?: boolean; undoable?: boolean };

interface Section {
  key: string;
  title: string;
  overdue?: boolean;
  /** A banderole that expands/collapses the rows after it. */
  monthLabel?: string;
  toggle?: "paid" | "next";
  /** Rows revealed by a fold: they enter with the fold fade. */
  fold?: boolean;
  data: Entry[];
}

/** The cash-flow timeline: hero, account chips, charges day by day. */
export function UpcomingView({ resetSignal }: { resetSignal?: number }) {
  const router = useRouter();
  // The tab re-tap (§9i) scrolls the timeline back to the top.
  const scrollRef = useRef<ScrollView>(null);
  useEffect(() => {
    if (resetSignal) scrollRef.current?.scrollTo({ y: 0, animated: true });
  }, [resetSignal]);
  const { colors } = useTheme();
  const { t } = useTranslation();
  const styles = useStyles(createStyles);
  const { items, occurrences, accounts, displayCurrency, rates, loading } = useAppData();
  const { markPaid, markInstallmentPaid, undoPaid, undoInstallmentPaid } = useAppActions();
  const askRating = useRatingPrompt();
  // Big numbers merge into the display currency.
  const totals = (values: Parameters<typeof formatTotalsIn>[0]) =>
    formatTotalsIn(values, displayCurrency, rates);
  // "all" | "none" (no account) | an account id.
  const [accountsOn, setAccountsOn] = useState(ALL_ACCOUNTS);
  // Next month stays one tap away — the daily view is about THIS month.
  const [nextMonthOpen, setNextMonthOpen] = useState(false);
  // Symmetric: what's already settled this month folds away at the top.
  const [paidOpen, setPaidOpen] = useState(false);
  const [changesOpen, setChangesOpen] = useState(false);

  const asOf = today();
  const monthEnd = endOfMonth(asOf);
  const windowEnd = endOfMonth(addRecurrence(asOf, { unit: "month", interval: 1 }));

  // Memoized: with a real dataset the projection over two months is the
  // priciest thing on this screen, and it only changes with the data.
  // windowEnd is a render-derived but DAY-STABLE string, so the dep is sound;
  // the compiler rule just can't see that.
  // eslint-disable-next-line react-hooks/preserve-manual-memoization
  const allCharges = useMemo(() => projectCharges(items, windowEnd), [items, windowEnd]);

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  const filtered = allCharges.filter((c) => inAccounts(accountsOn, c.accountId));

  // The earliest projected charge per item — "Mark paid" only acts on that one
  // (recording a payment / marking the next installment always hits it).
  const earliest = new Map<string, ProjectedCharge>();
  for (const c of allCharges) {
    if (!earliest.has(c.paymentItemId)) earliest.set(c.paymentItemId, c);
  }
  const itemsById = new Map(items.map((i) => [i.id, i]));

  // One shared rule for both payment types (current month only), and only on
  // an item's earliest charge so the action always hits the right payment.
  const canMark = (charge: Entry): boolean => {
    if (charge.paid || charge.skipped) return false;
    if (earliest.get(charge.paymentItemId) !== charge) return false;
    const item = itemsById.get(charge.paymentItemId);
    return item !== undefined && canMarkPaid(item, asOf);
  };

  // Settled payments of the window stay in the timeline — quiet, complete.
  const monthStart = calendarDate(`${asOf.slice(0, 7)}-01`);
  const settled: Entry[] = [];
  for (const o of occurrences) {
    if (o.status !== "charged" && o.status !== "skipped") continue;
    if (o.dueDate < monthStart || o.dueDate > windowEnd) continue;
    const item = itemsById.get(o.paymentItemId);
    // Every commitment's settled payments stay visible — automatic ones too.
    if (!item || item.schedule.kind !== "RECURRING") continue;
    settled.push({
      paymentItemId: item.id,
      name: item.name,
      dueDate: o.dueDate,
      amount: o.amount,
      accountId: item.accountId,
      categoryId: item.categoryId,
      color: item.color,
      domain: item.domain,
      settlementMode: item.settlementMode,
      scheduleType: item.scheduleType,
      paid: o.status === "charged",
      skipped: o.status === "skipped",
    });
  }
  for (const item of items) {
    if (!isInstallmentSchedule(item.schedule)) continue;
    const insts = item.schedule.installments;
    for (const inst of insts) {
      if (!COVERED_INSTALLMENT_STATUSES.includes(inst.status)) continue;
      if (inst.dueDate < monthStart || inst.dueDate > windowEnd) continue;
      settled.push({
        paymentItemId: item.id,
        name: item.name,
        dueDate: inst.dueDate,
        amount: inst.amount,
        accountId: item.accountId,
        categoryId: item.categoryId,
        color: item.color,
        domain: item.domain,
        settlementMode: item.settlementMode,
        scheduleType: item.scheduleType,
        installmentIndex: inst.index,
        installmentCount: insts.length,
        paid: true,
      });
    }
  }
  // Undo only ever reverts a commitment's MOST RECENT settlement — offer it
  // there, and never on automatic charges (those really were debited).
  const latestSettled = new Map<string, Entry>();
  for (const e of settled) {
    const cur = latestSettled.get(e.paymentItemId);
    if (!cur || e.dueDate > cur.dueDate) latestSettled.set(e.paymentItemId, e);
  }
  latestSettled.forEach((e) => {
    if (e.scheduleType === "INSTALLMENT" || e.settlementMode === "manual") e.undoable = true;
  });
  const settledFiltered = settled.filter((c) => inAccounts(accountsOn, c.accountId));

  // One account on its own gets its name in the hero; several share a line.
  const selectedAccount =
    accountsOn.size === 1 ? accounts.find((a) => accountsOn.has(a.id)) : undefined;
  const dueThisMonth = sumByCurrency(
    filtered.filter((c) => c.dueDate <= monthEnd).map((c) => c.amount),
  );
  const dueNextMonth = sumByCurrency(
    filtered.filter((c) => c.dueDate > monthEnd).map((c) => c.amount),
  );

  // Sections, in temporal order: the settled-this-month fold, then Overdue,
  // then one section per due day, then the next-month fold.
  const sections: Section[] = [];
  const thisMonth = asOf.slice(0, 7);

  // This month's settled payments fold away at the top to clear the view —
  // mirror of the next-month fold at the bottom. Rows carry their own date.
  const settledThisMonth = settledFiltered
    .filter((e) => e.dueDate.slice(0, 7) === thisMonth)
    .sort((a, b) => (a.dueDate < b.dueDate ? -1 : 1));
  if (settledThisMonth.length > 0) {
    const paidTotal = totals(sumByCurrency(settledThisMonth.map((c) => c.amount)));
    sections.push({
      key: "paid-month",
      title: "",
      monthLabel: t("upcoming.paidThisMonth", { amount: paidTotal }),
      toggle: "paid",
      data: [],
    });
    if (paidOpen) {
      sections.push({ key: "paid-month-list", title: "", fold: true, data: settledThisMonth });
    }
  }

  const overdueCharges = filtered.filter((c) => c.dueDate < asOf);
  if (overdueCharges.length > 0) {
    sections.push({
      key: "overdue",
      title: t("upcoming.overdue"),
      overdue: true,
      data: overdueCharges,
    });
  }
  const byDay = new Map<CalendarDate, Entry[]>();
  const addToDay = (e: Entry) => {
    const bucket = byDay.get(e.dueDate);
    if (bucket) bucket.push(e);
    else byDay.set(e.dueDate, [e]);
  };
  for (const c of filtered) {
    if (c.dueDate < asOf) continue;
    addToDay(c);
  }
  // Next month's settled rows stay in their day inside that month's fold.
  for (const e of settledFiltered) {
    if (e.dueDate.slice(0, 7) !== thisMonth) addToDay(e);
  }

  const nextSections: Section[] = [];
  for (const date of Array.from(byDay.keys()).sort()) {
    const data = byDay.get(date)!;
    // Within a day, what still needs attention comes before what's settled.
    data.sort((a, b) => Number(!!(a.paid || a.skipped)) - Number(!!(b.paid || b.skipped)));
    const section: Section = { key: date, title: dayLabel(date, asOf), data };
    // (dayLabel localizes Today/Tomorrow/weekday via i18n.)
    if (date.slice(0, 7) === thisMonth) sections.push(section);
    else nextSections.push({ ...section, fold: true });
  }
  if (nextSections.length > 0) {
    const label = `${monthNameOf(windowEnd)} ${windowEnd.slice(0, 4)}`;
    const nextTotal = totals(
      sumByCurrency(nextSections.flatMap((s) => s.data.map((c) => c.amount))),
    );
    sections.push({
      key: "next-month",
      title: "",
      // Same text open or closed — the total doesn't vanish on expand.
      monthLabel: `${label} · ${nextTotal}`,
      toggle: "next",
      data: [],
    });
    if (nextMonthOpen) sections.push(...nextSections);
  }

  // Price moves and trial ends inside three months: the one thing the
  // timeline cannot show as a charge, so it gets its own block on top.
  const changes = priceChangesAhead(items, asOf);
  // What the user means to cancel, and what that frees each month.
  const cancels = cancelPlansAhead(items, asOf);
  const freed = summarizeCommitments(
    cancels.map((c) => c.item),
    asOf,
  ).monthly;
  // The two notice blocks share one row: a badge, a name, one line.
  const noticeRow = (item: PaymentItem, line: string, warn = false) => (
    <Pressable
      key={item.id}
      style={styles.changeRow}
      onPress={() => router.push({ pathname: "/item", params: { id: item.id } })}
    >
      <BrandBadge
        domain={item.domain}
        icon={item.icon}
        fallback={item.name.charAt(0).toUpperCase()}
        color={item.color ?? colors.accent}
        size={32}
      />
      <View style={styles.changeText}>
        <Text style={styles.changeName} numberOfLines={1}>
          {item.name}
        </Text>
        <Text style={[styles.changeLine, warn && { color: colors.tones.warning }]}>{line}</Text>
      </View>
      <SymbolView name="chevron.right" size={13} tintColor={colors.mutedText} />
    </Pressable>
  );

  const changeRow = (change: (typeof changes)[number]) =>
    noticeRow(
      change.item,
      t(change.kind === "trialEnd" ? "importAI.trialLine" : "importAI.changeLine", {
        amount: formatMoney(change.to),
        date: formatCalendarDate(change.on),
      }),
    );

  const heroLabel = selectedAccount
    ? t("upcoming.heroNeeds", { name: selectedAccount.name })
    : accountsOn.size > 1
      ? t("upcoming.heroSelection")
      : accountsOn.size === 1
        ? t("upcoming.heroNoAccount")
        : t("upcoming.heroDueThisMonth");
  const heroSub =
    selectedAccount || accountsOn.size > 1
      ? t("upcoming.heroBy", { date: formatCalendarDate(monthEnd) })
      : dueNextMonth.length > 0
        ? t("upcoming.heroThen", { amount: totals(dueNextMonth), month: monthNameOf(windowEnd) })
        : t("upcoming.heroNothingNext", { month: monthNameOf(windowEnd) });

  const header = (
    <View style={styles.header}>
      <HeroCard
        label={heroLabel}
        amount={dueThisMonth.length > 0 ? totals(dueThisMonth) : t("upcoming.nothingDue")}
        sub={heroSub}
      />

      <AccountChipsRow accounts={accounts} selected={accountsOn} onSelect={setAccountsOn} />
    </View>
  );

  // A plain ScrollView instead of a SectionList: the window is two months of
  // rows (a few dozen), and only a scroll view lets the folds run the same
  // reanimated accordion as every other screen (foldLayout on every block, so
  // opening a fold slides the whole timeline instead of popping it).
  return (
    <ScrollView
      ref={scrollRef}
      style={styles.list}
      contentContainerStyle={styles.listContent}
      contentInsetAdjustmentBehavior="automatic"
    >
      {header}
      {changes.length > 0 && (
        <View>
          {/* The soonest few show; the rest fold behind the header, so a
              long list of changes never pushes the payments off screen. */}
          <Pressable
            style={styles.sectionHeaderWrap}
            disabled={changes.length <= CHANGES_SHOWN}
            onPress={() => setChangesOpen((o) => !o)}
          >
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>{t("upcoming.changesAhead")}</Text>
              {changes.length > CHANGES_SHOWN && (
                <View style={styles.foldCue}>
                  {!changesOpen && (
                    <Text style={styles.sectionTotal}>
                      {t("harbor.more", { count: changes.length - CHANGES_SHOWN })}
                    </Text>
                  )}
                  <SymbolView
                    name={changesOpen ? "chevron.up" : "chevron.down"}
                    size={11}
                    tintColor={colors.mutedText}
                  />
                </View>
              )}
            </View>
          </Pressable>
          {changes.slice(0, CHANGES_SHOWN).map(changeRow)}
          <Fold open={changesOpen}>{changes.slice(CHANGES_SHOWN).map(changeRow)}</Fold>
        </View>
      )}
      {cancels.length > 0 && (
        <View>
          <View style={styles.sectionHeaderWrap}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>{t("cancel.sectionTitle")}</Text>
              <Text style={styles.sectionTotal}>
                {t("cancel.frees", { amount: totals(freed) })}
              </Text>
            </View>
          </View>
          {cancels.map((plan) =>
            noticeRow(
              plan.item,
              plan.passed
                ? t("cancel.rowPassed")
                : t("cancel.rowBy", { date: formatCalendarDate(plan.deadline) }),
              plan.passed,
            ),
          )}
        </View>
      )}
      {sections.length === 0 && (
        <EmptyState
          icon="calendar"
          title={t("upcoming.emptyTitle", { date: formatCalendarDate(windowEnd) })}
          hint={t("upcoming.emptyHint")}
          style={styles.empty}
          // A truly empty app (e.g. onboarding skipped): offer the way in.
          cta={
            items.length === 0
              ? {
                  label: t("common.getStarted"),
                  // Straight into the Add sheet (same door as the dock's +),
                  // not back into onboarding.
                  onPress: () => router.push("/add"),
                }
              : undefined
          }
        />
      )}
      {/* No layout transition on the sections (see LivingNumber): the rows
          still fade in and out, the fold itself now snaps. */}
      {sections.map((section) => (
        <Animated.View key={section.key}>
          {section.toggle ? (
            <Pressable
              style={[styles.sectionHeaderWrap, styles.monthBreak]}
              onPress={() => {
                const flip = section.toggle === "paid" ? setPaidOpen : setNextMonthOpen;
                flip((o) => !o);
              }}
            >
              <SectionDivider
                label={section.monthLabel ?? ""}
                trailing={
                  <SymbolView
                    name={
                      (section.toggle === "paid" ? paidOpen : nextMonthOpen)
                        ? "chevron.up"
                        : "chevron.down"
                    }
                    size={11}
                    tintColor={colors.mutedText}
                  />
                }
              />
            </Pressable>
          ) : section.title ? (
            <View style={styles.sectionHeaderWrap}>
              <View style={styles.sectionHeader}>
                <Text
                  style={[styles.sectionTitle, section.overdue && { color: colors.tones.warning }]}
                >
                  {section.title}
                </Text>
                <Text style={styles.sectionTotal}>
                  {totals(sumByCurrency(section.data.map((c) => c.amount)))}
                </Text>
              </View>
            </View>
          ) : null}
          {section.data.map((item) => (
            <Animated.View
              key={`${item.paymentItemId}-${item.dueDate}-${item.installmentIndex ?? 0}-${item.paid ? "p" : item.skipped ? "s" : "u"}`}
              // Fold-revealed rows fade in while the accordion grows around
              // them (no directional slide to fight the grow).
              entering={section.fold ? foldIn : undefined}
              exiting={section.fold ? foldOut : undefined}
              style={styles.rowGap}
            >
              <UpcomingRow
                charge={item}
                overdue={item.dueDate < asOf && !item.paid && !item.skipped}
                showMarkPaid={canMark(item)}
                paid={item.paid}
                skipped={item.skipped}
                dated={section.key === "paid-month-list"}
                onUndo={
                  item.undoable
                    ? () => {
                        // Same light note as the tick it reverts.
                        hapticMarkPaid();
                        if (item.scheduleType === "INSTALLMENT")
                          undoInstallmentPaid(item.paymentItemId);
                        else undoPaid(item.paymentItemId);
                      }
                    : undefined
                }
                onMarkPaid={() => {
                  hapticMarkPaid();
                  if (item.scheduleType === "INSTALLMENT") markInstallmentPaid(item.paymentItemId);
                  else markPaid(item.paymentItemId);
                  askRating();
                }}
              />
            </Animated.View>
          ))}
        </Animated.View>
      ))}
    </ScrollView>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    list: {
      flex: 1,
      backgroundColor: "transparent",
    },
    listContent: {
      padding: spacing.md,
      paddingBottom: spacing.xl,
    },
    center: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "transparent",
    },
    header: {
      gap: spacing.md,
      marginBottom: spacing.sm,
    },
    changeRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.sm,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
    },
    changeText: { flex: 1 },
    changeName: { ...typography.label, color: colors.text },
    changeLine: { ...typography.caption, color: colors.mutedText },
    sectionHeaderWrap: {
      backgroundColor: "transparent",
    },
    // Light but unmistakable month boundary: the SectionDivider between the
    // day sections, tappable to fold.
    monthBreak: {
      paddingTop: spacing.lg,
      paddingBottom: spacing.sm,
    },
    sectionHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingTop: spacing.md,
      paddingBottom: spacing.sm,
    },
    sectionTitle: {
      ...typography.label,
      color: colors.text,
    },
    sectionTotal: {
      ...typography.caption,
      color: colors.mutedText,
    },
    foldCue: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
    rowGap: {
      marginBottom: spacing.sm,
    },
    empty: {
      paddingVertical: spacing.xl,
    },
  });
}
