import { currencyLabel } from "@keel/core";
import { useTranslation } from "react-i18next";
import { Pressable, Text, TextInput, View } from "react-native";

import { useTheme } from "../../theme";
import { FieldButton } from "../FieldButton";
import { InfoDot } from "../InfoDot";
import { SegmentedPills } from "../ui/SegmentedPills";
import { Card } from "../ui/Card";
import { Fold } from "../ui/Fold";
import { useFormStyles } from "./styles";
import type { AddForm, AmountMode } from "./useAddForm";

/** Amount + currency chip, plus the Pay-in-X total/per-payment toggle. */
export function AmountSection({ form }: { form: AddForm }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const styles = useFormStyles();

  const amountModeOptions: { value: AmountMode; label: string }[] = [
    { value: "total", label: t("add.total") },
    { value: "perPayment", label: t("add.perPayment") },
    { value: "byHand", label: t("add.byHand") },
  ];

  return (
    <>
      {/* During a trial this field is the TRIAL price (0 = free), so an empty
          value is valid — only the regular price is then required. */}
      <View
        style={[
          styles.amountCard,
          !form.showTrial && !(form.amountValue > 0) && styles.requiredMissing,
        ]}
      >
        <Pressable style={styles.currencyChip} onPress={() => form.setSheet("currency")}>
          <Text style={styles.currencyChipText}>{currencyLabel(form.effectiveCurrency)}</Text>
        </Pressable>
        <TextInput
          style={styles.amountInput}
          // By hand, the total is the sum of the payments typed below.
          value={form.byHand ? form.totalText : form.amountText}
          editable={!form.byHand}
          onChangeText={form.setAmountText}
          placeholder={form.showTrial ? t("add.trialPriceFree") : "0.00"}
          placeholderTextColor={colors.mutedText}
          keyboardType="decimal-pad"
        />
        <InfoDot title={t("add.infoAmountTitle")} body={t("add.infoAmountBody")} />
      </View>
      <Fold open={form.showTrial}>
        <Text style={styles.preview}>{t("add.trialPriceHint")}</Text>
      </Fold>

      <Card variant="list" style={styles.group}>
        {/* Where the money comes from, right next to how much it is — for both
            modes now: automatic debits the account, manual just associates it. */}
        <FieldButton
          first
          label={t("add.account")}
          info={{ title: t("add.infoAccountTitle"), body: t("add.infoAccountBody") }}
          value={
            form.selectedAccount?.name ??
            (form.pendingAccountName
              ? t("add.accountPending", { name: form.pendingAccountName })
              : form.accountId
                ? t("add.archivedAccount")
                : t("add.choose"))
          }
          hint={form.isAutomatic && !form.selectedAccount && !form.pendingAccountName}
          accessory={
            form.selectedAccount ? (
              <View style={[styles.dot, { backgroundColor: form.selectedAccount.color }]} />
            ) : undefined
          }
          onPress={() => form.setSheet("account")}
        />

        <Fold open={form.isInstallment}>
          <View style={styles.rowField}>
            <View style={styles.labelWithInfo}>
              <Text style={styles.label}>{t("add.amountIs")}</Text>
              <InfoDot title={t("add.infoAmountIsTitle")} body={t("add.infoAmountIsBody")} />
            </View>
            <View style={styles.rowControl}>
              <SegmentedPills
                options={amountModeOptions}
                value={form.amountMode}
                onChange={form.setAmountMode}
              />
            </View>
          </View>
          {/* The count lives with the amount: together they are what the
                per-payment preview below is computed from. */}
          <View style={styles.rowField}>
            <View style={styles.labelWithInfo}>
              <Text style={styles.label}>{t("add.numberOfPayments")}</Text>
              <InfoDot
                title={t("add.infoInstallmentsTitle")}
                body={t("add.infoInstallmentsBody")}
              />
            </View>
            <TextInput
              style={[styles.input, styles.intervalInput]}
              value={form.installmentsText}
              onChangeText={form.setInstallmentsText}
              keyboardType="number-pad"
            />
          </View>
        </Fold>
        {/* Its own fold, beside the one above and not inside it: each measures
            its own height. */}
        <Fold open={form.byHand}>
          {form.handAmounts.map((text, i) => (
            <View key={i} style={styles.rowField}>
              <Text style={styles.label}>{t("add.paymentN", { n: i + 1 })}</Text>
              <TextInput
                style={[styles.input, styles.intervalInput, styles.handAmountInput]}
                value={text}
                onChangeText={(value) => form.setHandAmount(i, value)}
                placeholder="0.00"
                placeholderTextColor={colors.mutedText}
                keyboardType="decimal-pad"
              />
            </View>
          ))}
        </Fold>
      </Card>
      <Fold open={form.isInstallment && Boolean(form.installmentPreview)}>
        <Text style={styles.preview}>{form.installmentPreview}</Text>
      </Fold>
    </>
  );
}
