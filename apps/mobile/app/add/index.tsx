// The Add chooser, its doors sized by how often each is used: type a
// subscription yourself (first, in the accent), hand a batch to the AI import
// (same card, neutral), queue picks for later (one quiet line), then the
// brand bank (pre-fills name, category, brand color, logo, cadence). Picking
// pushes /add/form — a real navigation, so the form's back button is the
// system's own.

import { SUGGESTED_COMMITMENTS } from "@keel/core";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { ModalClose } from "../../src/components/ModalClose";
import { SuggestionPicker } from "../../src/components/SuggestionPicker";
import { useCustomBank } from "../../src/lib/custom-bank";
import { prefillParams } from "../../src/lib/suggestions";
import { useAiHidden } from "../../src/lib/ai-visibility";
import { useAppData } from "../../src/state/app-state";
import {
  contrastText,
  radius,
  spacing,
  type ThemeColors,
  typography,
  useStyles,
  useTheme,
} from "../../src/theme";

import { useLockedRedirect } from "../../src/lib/lock-gate";
export default function AddChooserScreen() {
  // Write screen: a locked mount bounces to the locked sheet (deep links
  // and stale stacks included).
  const locked = useLockedRedirect();
  const router = useRouter();
  const { colors } = useTheme();
  const { t } = useTranslation();
  // Not a scroll view, so the transparent glass header needs manual clearance.
  const headerHeight = useHeaderHeight();
  const styles = useStyles(createStyles);
  const { items } = useAppData();
  const aiHidden = useAiHidden();
  // The bank plus the services the user created themselves (custom-bank).
  const customs = useCustomBank();
  const bank = useMemo(() => [...SUGGESTED_COMMITMENTS, ...customs], [customs]);

  // Tracked names show greyed rather than hidden — a missing Netflix reads
  // as a gap in the bank, a greyed one as "you already have it".
  const addedIds = useMemo(() => {
    const taken = new Set(items.map((i) => i.name.trim().toLowerCase()));
    return new Set(bank.filter((s) => taken.has(s.name.toLowerCase())).map((s) => s.id));
  }, [items, bank]);

  if (locked) return null;
  return (
    <View style={[styles.screen, { paddingTop: headerHeight }]}>
      <ModalClose />
      {/* The everyday door, and the only accent on the sheet. It sat inside
          the bank under "Or pick a known service", which it is not. */}
      <Pressable
        accessibilityRole="button"
        style={[styles.door, styles.doorFirst, styles.doorAccent]}
        onPress={() => router.push("/add/form")}
      >
        <View style={[styles.doorBadge, { backgroundColor: colors.accent }]}>
          <SymbolView name="plus" size={16} tintColor={contrastText(colors.accent)} />
        </View>
        <View style={styles.doorText}>
          <Text style={[styles.doorName, styles.doorNameAccent]}>
            {t("titles.newSubscription")}
          </Text>
          <Text style={styles.doorHint}>{t("add.scratchHint")}</Text>
        </View>
        <SymbolView name="chevron.right" size={13} tintColor={colors.mutedText} />
      </Pressable>
      {/* The just-in-time discovery of the AI import (§6.1) — Settings stays
          its deliberate home. Gone entirely under the AI lock. */}
      {!aiHidden && (
        <Pressable
          accessibilityRole="button"
          style={styles.door}
          onPress={() => router.push("/add/import")}
        >
          <View style={[styles.doorBadge, { backgroundColor: colors.accentSoft }]}>
            <SymbolView name="sparkles" size={16} tintColor={colors.accent} />
          </View>
          <View style={styles.doorText}>
            <Text style={styles.doorName}>{t("add.importAI")}</Text>
            <Text style={styles.doorHint}>{t("add.importAIHint")}</Text>
          </View>
          <SymbolView name="chevron.right" size={13} tintColor={colors.mutedText} />
        </Pressable>
      )}
      {/* The browse picker in queue mode (tap many services now, fill in the
          details whenever): a way to postpone, so one quiet line. */}
      <Pressable
        accessibilityRole="button"
        style={styles.quietDoor}
        hitSlop={8}
        onPress={() => router.push({ pathname: "/onboarding", params: { mode: "browse" } })}
      >
        <Text style={styles.quietHint}>
          <Text style={styles.quietName}>{t("add.todoDoor")}</Text>
          {", "}
          {t("add.todoDoorHint")}
        </Text>
        <SymbolView name="chevron.right" size={11} tintColor={colors.mutedText} />
      </Pressable>
      <Text style={styles.orPick}>{t("add.orPick")}</Text>
      {/* While searching, the bank offers "Create ‹typed name›" with the
          results: the answer to "mine isn't in the list?" where it is asked
          (the beta lesson). */}
      <SuggestionPicker
        suggestions={bank}
        addedIds={addedIds}
        onPick={(s) =>
          router.push({
            pathname: "/add/form",
            params: s.id.startsWith("custom-") ? prefillParams(s) : { pick: s.id },
          })
        }
        onCreate={(name) => router.push({ pathname: "/add/form", params: name ? { name } : {} })}
      />
    </View>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: "transparent" },
    // Same footprint as a row of the bank below: badge, name over hint, chevron.
    door: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.md,
      backgroundColor: colors.material,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.hairline,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      marginHorizontal: spacing.md,
      marginBottom: spacing.sm,
    },
    doorFirst: { marginTop: spacing.md },
    doorAccent: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
    doorBadge: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
    },
    doorText: { flex: 1, gap: 1 },
    doorName: { ...typography.body, color: colors.text },
    doorNameAccent: { fontWeight: "600" },
    doorHint: { ...typography.caption, color: colors.mutedText },
    quietDoor: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.xs,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      marginHorizontal: spacing.md,
    },
    quietHint: { ...typography.caption, color: colors.mutedText, flexShrink: 1 },
    quietName: { color: colors.accent, fontWeight: "600" },
    // Breathing room on both sides: it separates the doors above from the
    // bank's search field below instead of sticking to either.
    orPick: {
      ...typography.caption,
      fontWeight: "600",
      color: colors.mutedText,
      paddingHorizontal: spacing.md,
      paddingTop: spacing.sm,
      paddingBottom: spacing.md,
    },
  });
}
