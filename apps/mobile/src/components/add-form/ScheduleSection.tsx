import { BNPL_PROVIDERS, formatCalendarDate, type TimeUnit } from "@keel/core";
import { SymbolView } from "expo-symbols";
import { useTranslation } from "react-i18next";
import { Pressable, Text, TextInput, View } from "react-native";

import { useTheme } from "../../theme";
import { FieldButton } from "../FieldButton";
import { InfoDot } from "../InfoDot";
import { Segmented, type SegmentedOption } from "../Segmented";
import { SegmentedPills } from "../ui/SegmentedPills";
import { Card } from "../ui/Card";
import { Fold } from "../ui/Fold";
import { useFormStyles } from "./styles";
import type { AddForm } from "./useAddForm";

function useUnitOptions(): SegmentedOption<TimeUnit>[] {
  const { t } = useTranslation();
  return [
    { value: "day", label: t("add.unitDay") },
    { value: "week", label: t("add.unitWeek") },
    { value: "month", label: t("add.unitMonth") },
    { value: "year", label: t("add.unitYear") },
  ];
}

/** Niche but discoverable: monthly cycles can repeat by weekday instead of
 *  by date — two interpretations of the date already picked, nothing more. */
function RepeatsOnRow({ form }: { form: AddForm }) {
  const { t } = useTranslation();
  const styles = useFormStyles();
  return (
    <View style={styles.rowField}>
      <View style={styles.labelWithInfo}>
        <Text style={styles.label}>{t("add.repeatsOn")}</Text>
        <InfoDot title={t("add.infoRepeatsTitle")} body={t("add.infoRepeatsBody")} />
      </View>
      <View style={styles.rowControl}>
        <SegmentedPills
          options={[
            { value: "date", label: form.dayLabel },
            { value: "weekday", label: form.anchorLabel },
          ]}
          value={form.anchorMode ? "weekday" : "date"}
          onChange={(v) => form.setAnchorMode(v === "weekday")}
        />
      </View>
    </View>
  );
}

/** Some banks never debit on a weekend: the charge effectively moves to the
 *  Friday before or the Monday after. Off by default; the recurrence grid
 *  stays anchored, only the shown/charged dates shift. A field + value wheel
 *  (§9d; not a three-way segment: it wrapped to two ugly lines), with an
 *  (i) since "moves to Monday" deserves a sentence. */
function WeekendRow({ form }: { form: AddForm }) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useFormStyles();
  const valueKey =
    form.weekendShift === "before"
      ? "add.weekendBefore"
      : form.weekendShift === "after"
        ? "add.weekendAfter"
        : "add.weekendKeep";
  return (
    <View style={styles.rowField}>
      <View style={styles.labelWithInfo}>
        <Text style={styles.label}>{t("add.weekends")}</Text>
        <InfoDot title={t("add.infoWeekendsTitle")} body={t("add.infoWeekendsBody")} />
      </View>
      <Pressable style={styles.rowValueButton} onPress={() => form.setSheet("weekend")} hitSlop={8}>
        <Text style={styles.rowValueText}>{t(valueKey)}</Text>
        <SymbolView name="chevron.up.chevron.down" size={11} tintColor={colors.mutedText} />
      </Pressable>
    </View>
  );
}

/** Trial / price change: a recurring price that changes on a date. One
 *  mechanism, two readings — with a 0 amount it's a free trial (the first
 *  real charge IS the conversion date), with a paid amount it's a scheduled
 *  price change on a normal billing grid. The labels follow the same
 *  free-vs-paid split the item detail screen already uses. */
function TrialRow({ form, freeTrial }: { form: AddForm; freeTrial: boolean }) {
  const { t } = useTranslation();
  const styles = useFormStyles();
  return (
    <>
      <View style={styles.rowField}>
        <View style={styles.labelWithInfo}>
          <Text style={styles.label}>{t("add.freeTrial")}</Text>
          <InfoDot title={t("add.infoTrialTitle")} body={t("add.infoTrialBody")} />
        </View>
        <View style={styles.rowControl}>
          <SegmentedPills
            options={[
              { value: "off", label: t("common.no") },
              { value: "on", label: t("common.yes") },
            ]}
            value={form.isTrial ? "on" : "off"}
            onChange={(v) => form.setIsTrial(v === "on")}
          />
        </View>
      </View>

      <Fold open={form.showTrial}>
        <View style={styles.rowField}>
          <View style={styles.labelWithInfo}>
            <Text style={styles.label}>
              {freeTrial ? t("add.regularPrice") : t("item.newPrice")}
            </Text>
            <InfoDot title={t("add.infoNewPriceTitle")} body={t("add.infoNewPriceBody")} />
          </View>
          <View style={styles.rowControl}>
            <TextInput
              style={styles.input}
              value={form.trialRegularText}
              onChangeText={form.setTrialRegularText}
              placeholder="0.00"
              keyboardType="decimal-pad"
            />
          </View>
        </View>

        <FieldButton
          label={freeTrial ? t("add.trialEnds") : t("item.changesOn")}
          info={{ title: t("add.infoConvertsTitle"), body: t("add.infoConvertsBody") }}
          value={formatCalendarDate(form.convertsCal)}
          onPress={() => form.setSheet("convertsDate")}
        />
      </Fold>
    </>
  );
}

/** The plan-type-specific rows: cycle/first/last billing for subscriptions,
 *  count/frequency/first payment/provider for Pay-in-X. (M3's Annual variant
 *  slots in here as a third branch.) */
export function ScheduleSection({ form }: { form: AddForm }) {
  const { t } = useTranslation();
  const styles = useFormStyles();
  const unitOptions = useUnitOptions();

  if (form.isInstallment) {
    return (
      <>
        <Card variant="list" style={styles.group}>
          {/* The payment count moved up next to Amount, where the per-payment
            preview explains it; here the plan starts at its rhythm. */}
          <View style={[styles.field, styles.fieldFirst]}>
            <View style={styles.labelWithInfo}>
              <Text style={styles.label}>{t("add.cycleEvery")}</Text>
              <InfoDot title={t("add.infoCycleTitle")} body={t("add.infoCycleBody")} />
            </View>
            <View style={styles.cycleRow}>
              <TextInput
                style={[styles.input, styles.intervalInput]}
                value={form.intervalText}
                onChangeText={form.setIntervalText}
                keyboardType="number-pad"
              />
              <Segmented options={unitOptions} value={form.unit} onChange={form.setUnit} />
            </View>
          </View>

          <FieldButton
            label={t("add.firstPayment")}
            info={{ title: t("add.infoFirstBillingTitle"), body: t("add.infoFirstBillingBody") }}
            value={formatCalendarDate(form.firstDateCal)}
            onPress={() => form.setSheet("date")}
          />

          <Fold open={form.unit === "month"}>
            <RepeatsOnRow form={form} />
          </Fold>

          {/* The dates the rhythm gives, each one changeable by hand: a
            provider that counts 30 days, or follows no rhythm at all. */}
          {form.installmentDates.slice(1).map((date, i) => (
            <FieldButton
              key={i}
              label={t("add.paymentN", { n: i + 2 })}
              value={formatCalendarDate(date)}
              onPress={() => form.openInstallmentDate(i + 1)}
            />
          ))}

          <WeekendRow form={form} />

          <FieldButton
            label={t("add.provider")}
            info={{ title: t("add.infoProviderTitle"), body: t("add.infoProviderBody") }}
            value={t(`providers.${form.provider}`, {
              defaultValue: BNPL_PROVIDERS[form.provider].label,
            })}
            onPress={() => form.setSheet("provider")}
          />
        </Card>
        <Fold open={form.installmentDates.length > 1}>
          <Text style={styles.preview}>{t("add.datesHint")}</Text>
        </Fold>
      </>
    );
  }

  // Only a FREE trial folds the billing rows away (its first real charge IS
  // the conversion date). A paid item with a scheduled price change keeps
  // billing on its own grid, so First/Last billing must stay visible and
  // editable — hiding them here was the beta bug "changing the date does
  // nothing": the date that moves the next payment was unreachable.
  const freeTrial = form.showTrial && !(form.amountValue > 0);

  return (
    <>
      <Card variant="list" style={styles.group}>
        <View style={[styles.field, styles.fieldFirst]}>
          <View style={styles.labelWithInfo}>
            <Text style={styles.label}>{t("add.cycleEvery")}</Text>
            <InfoDot title={t("add.infoCycleTitle")} body={t("add.infoCycleBody")} />
          </View>
          <View style={styles.cycleRow}>
            <TextInput
              style={[styles.input, styles.intervalInput]}
              value={form.intervalText}
              onChangeText={form.setIntervalText}
              keyboardType="number-pad"
            />
            <Segmented options={unitOptions} value={form.unit} onChange={form.setUnit} />
          </View>
        </View>

        <Fold open={!freeTrial}>
          <FieldButton
            label={t("add.firstBilling")}
            info={{ title: t("add.infoFirstBillingTitle"), body: t("add.infoFirstBillingBody") }}
            value={formatCalendarDate(form.firstDateCal)}
            onPress={() => form.setSheet("date")}
          />
        </Fold>

        <Fold open={form.unit === "month"}>
          <RepeatsOnRow form={form} />
        </Fold>

        <WeekendRow form={form} />

        <TrialRow form={form} freeTrial={freeTrial} />

        <Fold open={!freeTrial}>
          <FieldButton
            label={t("add.lastBilling")}
            info={{ title: t("add.infoEndsTitle"), body: t("add.infoEndsBody") }}
            value={form.endDateCal ? formatCalendarDate(form.endDateCal) : t("common.never")}
            onPress={() => form.setSheet("endDate")}
          />
        </Fold>
      </Card>
      <Fold open={Boolean(form.trialPreview)}>
        <Text style={styles.preview}>{form.trialPreview}</Text>
      </Fold>
    </>
  );
}
