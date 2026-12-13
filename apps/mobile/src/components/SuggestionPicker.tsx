// The brand-bank list, used by onboarding and the browse picker (checklist
// mode) and the Add flow (single-select mode). One big alphabetical list — predictable to scan — with
// a chip row to narrow to a category (the chips double as memory prompts:
// "Transport… right, my transit pass"). Search covers ALL regions and ignores
// the chip; the browsed list shows only region-free entries plus the device's
// own region.

import {
  DEFAULT_CATEGORIES,
  SUGGESTION_CATEGORY_ORDER,
  type SuggestedCommitment,
} from "@keel/core";
import { LinearGradient } from "expo-linear-gradient";
import { getLocales } from "expo-localization";
import { SymbolView } from "expo-symbols";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { dominantColor, useBrandTints } from "../lib/dominant-color";
import { suggestionMatches } from "../lib/suggestions";
import {
  contrastText,
  emphasis,
  radius,
  spacing,
  type ThemeColors,
  typography,
  useStyles,
  useTheme,
  withAlpha,
} from "../theme";
import { BrandBadge } from "./BrandBadge";
import { LogoConsentGate } from "./LogoConsentGate";
import { Button } from "./ui/Button";

interface Props {
  suggestions: readonly SuggestedCommitment[];
  /** Ids already tracked or pending — shown greyed with an "added" mark
   *  rather than hidden, so the bank never LOOKS incomplete. */
  addedIds?: ReadonlySet<string>;
  /** Checklist mode: fired with everything checked when the user confirms. */
  onAdd?: (selected: SuggestedCommitment[]) => void;
  /** Single-select mode (the Add flow): a row tap picks immediately —
   *  no checkmarks, no confirm button. Takes precedence over onAdd. */
  onPick?: (suggestion: SuggestedCommitment) => void;
  /** The way out of the bank when a service isn't in it: a persistent "New
   *  subscription" first row, and while searching a "Create ‹typed name›"
   *  row with the results — the answer appears exactly where the question
   *  ("mine isn't here?") comes up. */
  onCreate?: (name: string) => void;
}

const CATEGORY_NAMES = new Map(DEFAULT_CATEGORIES.map((c) => [c.id, c.name]));
const CATEGORY_ICONS = new Map(DEFAULT_CATEGORIES.map((c) => [c.id, c.icon]));

export function SuggestionPicker({ suggestions, addedIds, onAdd, onPick, onCreate }: Props) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const styles = useStyles(createStyles);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  // Rows glow in the logo's OWN color once its tint is extracted (§9c:
  // pixel first); the hand-tuned entry color covers it until then, and
  // entries with neither stay plain — no accent noise.
  useBrandTints();
  const rowGlow = (s: SuggestedCommitment) =>
    (s.domain ? dominantColor(s.domain) : undefined) ?? s.color;

  const region = useMemo(() => getLocales()[0]?.regionCode ?? undefined, []);

  // What's browsable without searching: region-free + the device's region.
  const browsable = useMemo(
    () => suggestions.filter((s) => !s.regions || (region != null && s.regions.includes(region))),
    [suggestions, region],
  );

  // Chips for every category that actually has browsable entries, sorted by
  // their LOCALIZED label so the row reads alphabetically in any language.
  const chips = useMemo(() => {
    const present = new Set(browsable.map((s) => s.categoryId ?? "other"));
    const label = (id: string) =>
      t(`categories.${id}`, { defaultValue: CATEGORY_NAMES.get(id) ?? id });
    return SUGGESTION_CATEGORY_ORDER.filter((id) => present.has(id)).sort((a, b) =>
      label(a).localeCompare(label(b)),
    );
  }, [browsable, t]);

  const visible = useMemo(() => {
    const trimmed = query.trim();
    // Typing searches the whole bank (all regions, all categories) — when you
    // know the name, no filter should hide it.
    const base = trimmed
      ? suggestions.filter((s) => suggestionMatches(s, trimmed))
      : category
        ? browsable.filter((s) => (s.categoryId ?? "other") === category)
        : browsable;
    return [...base].sort((a, b) => a.name.localeCompare(b.name));
  }, [suggestions, browsable, query, category]);

  const toggle = (id: string) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const confirm = () => {
    const selected = suggestions.filter((s) => checked.has(s.id));
    if (selected.length === 0) return;
    onAdd?.(selected);
    // The selection is spent: first-launch onboarding keeps this list mounted
    // under the Add form, and coming back must not offer the same picks again.
    setChecked(new Set());
  };

  return (
    <View style={styles.container}>
      {/* First time a logo-bearing surface opens: ask before any logo loads. */}
      <LogoConsentGate />
      <View style={styles.searchWrap}>
        <SymbolView name="magnifyingglass" size={16} tintColor={colors.mutedText} />
        <TextInput
          style={styles.search}
          value={query}
          onChangeText={setQuery}
          placeholder={t("picker.searchPlaceholder")}
          placeholderTextColor={colors.mutedText}
          autoCorrect={false}
          autoCapitalize="none"
          clearButtonMode="while-editing"
        />
      </View>

      {/* Hidden while searching — search already spans everything. */}
      {!query.trim() && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.chipsRow}
          contentContainerStyle={styles.chipsContent}
        >
          <Pressable
            onPress={() => setCategory(null)}
            style={[styles.chip, category === null && styles.chipActive]}
          >
            <Text style={[styles.chipText, category === null && styles.chipTextActive]}>
              {t("picker.chipAll")}
            </Text>
          </Pressable>
          {chips.map((id) => {
            const active = category === id;
            return (
              <Pressable
                key={id}
                onPress={() => setCategory(active ? null : id)}
                style={[styles.chip, active && styles.chipActive]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                  {t(`categories.${id}`, { defaultValue: CATEGORY_NAMES.get(id) ?? id })}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}

      <FlatList
        style={styles.list}
        data={visible}
        keyExtractor={(s) => s.id}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          onCreate && !query.trim() ? (
            <Pressable style={[styles.row, styles.createRow]} onPress={() => onCreate("")}>
              <View style={styles.createBadge}>
                <SymbolView name="plus" size={16} tintColor={contrastText(colors.accent)} />
              </View>
              <View style={styles.middle}>
                <Text style={[styles.name, styles.createName]}>{t("titles.newSubscription")}</Text>
                <Text style={styles.caption}>{t("add.scratchHint")}</Text>
              </View>
              <SymbolView name="chevron.right" size={13} tintColor={colors.mutedText} />
            </Pressable>
          ) : null
        }
        ListFooterComponent={
          onCreate && query.trim() ? (
            <Pressable
              style={[styles.row, styles.createRow]}
              onPress={() => onCreate(query.trim())}
            >
              <View style={styles.createBadge}>
                <SymbolView name="plus" size={16} tintColor={contrastText(colors.accent)} />
              </View>
              <View style={styles.middle}>
                <Text style={[styles.name, styles.createName]} numberOfLines={1}>
                  {t("picker.createNamed", { name: query.trim() })}
                </Text>
                <Text style={styles.caption}>{t("add.scratchHint")}</Text>
              </View>
              <SymbolView name="chevron.right" size={13} tintColor={colors.mutedText} />
            </Pressable>
          ) : null
        }
        ListEmptyComponent={
          onCreate ? null : (
            <Text style={styles.empty}>{query.trim() ? t("picker.noMatch") : ""}</Text>
          )
        }
        renderItem={({ item }) => {
          const isChecked = checked.has(item.id);
          const added = addedIds?.has(item.id) ?? false;
          const glow = rowGlow(item);
          return (
            <Pressable
              style={[styles.row, added && styles.rowAdded]}
              // Pick mode keeps "already in your list" rows tappable — a
              // second Netflix (two profiles, two accounts) is legitimate;
              // the dim + check stay as information, not a lock. Checklist
              // mode still disables them: a duplicate PENDING row is noise.
              disabled={added && !onPick}
              onPress={() => (onPick ? onPick(item) : toggle(item.id))}
            >
              {/* The brand's color bleeds from the badge side (§9c) — the
                  bank reads as a wall of real brands, not grey rows. */}
              {glow ? (
                <LinearGradient
                  colors={[withAlpha(glow, 0.14), "transparent"]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 0.65, y: 0 }}
                  style={StyleSheet.absoluteFill}
                  pointerEvents="none"
                />
              ) : null}
              <BrandBadge
                domain={item.domain}
                icon={CATEGORY_ICONS.get(item.categoryId ?? "")}
                fallback={item.name.charAt(0).toUpperCase()}
                color={glow ?? colors.accent}
                size={36}
              />
              <View style={styles.middle}>
                <Text style={styles.name} numberOfLines={1}>
                  {t(`bank.${item.id}`, { defaultValue: item.name })}
                </Text>
                <Text style={styles.caption}>
                  {/* Without the section headers, each row says its category. */}
                  {t(`categories.${item.categoryId ?? "other"}`, {
                    defaultValue: CATEGORY_NAMES.get(item.categoryId ?? "") ?? "Other",
                  })}{" "}
                  ·{" "}
                  {added
                    ? t("picker.alreadyInList")
                    : item.unit === "month"
                      ? t("picker.usuallyMonthly")
                      : t("picker.usuallyYearly")}
                </Text>
              </View>
              {added ? (
                <SymbolView name="checkmark" size={14} tintColor={colors.mutedText} />
              ) : onPick ? (
                <SymbolView name="chevron.right" size={13} tintColor={colors.mutedText} />
              ) : (
                <SymbolView
                  name={isChecked ? "checkmark.circle.fill" : "circle"}
                  size={24}
                  tintColor={isChecked ? colors.accent : colors.border}
                />
              )}
            </Pressable>
          );
        }}
      />

      {!onPick && (
        <View style={styles.footer}>
          <Button
            label={
              checked.size === 0 ? t("picker.tapWhat") : t("picker.addN", { count: checked.size })
            }
            onPress={confirm}
            disabled={checked.size === 0}
          />
        </View>
      )}
    </View>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    container: {
      flex: 1,
    },
    searchWrap: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.sm,
      backgroundColor: colors.material,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: colors.hairline,
      paddingHorizontal: spacing.md,
      marginHorizontal: spacing.md,
      marginBottom: spacing.sm,
    },
    search: {
      flex: 1,
      paddingVertical: spacing.sm + 2,
      ...typography.body,
      color: colors.text,
    },
    chipsRow: {
      flexGrow: 0,
      marginBottom: spacing.sm,
    },
    chipsContent: {
      paddingHorizontal: spacing.md,
      gap: spacing.sm,
    },
    chip: {
      paddingVertical: spacing.xs + 2,
      paddingHorizontal: spacing.sm + 4,
      borderRadius: radius.lg,
      backgroundColor: colors.material,
      borderWidth: 1,
      borderColor: colors.hairline,
    },
    // Tinted, never a solid block (§9f).
    chipActive: {
      backgroundColor: withAlpha(colors.accent, 0.18),
      borderColor: withAlpha(colors.accent, 0.45),
    },
    chipText: {
      ...typography.caption,
      fontWeight: "600",
      color: colors.text,
    },
    chipTextActive: {
      color: colors.accent,
    },
    list: {
      flex: 1,
    },
    listContent: {
      paddingHorizontal: spacing.md,
      paddingBottom: spacing.md,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.sm,
      backgroundColor: colors.material,
      borderWidth: 1,
      borderColor: colors.hairline,
      borderRadius: radius.md,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      marginBottom: 4,
      overflow: "hidden",
    },
    rowAdded: {
      opacity: emphasis.dim,
    },
    // The create rows' badge: same footprint as a BrandBadge, clearly "new".
    // The way out of the bank wears the accent, so it stands out from the
    // brand rows (each glows in its own colour) without leaving the list.
    createRow: {
      backgroundColor: colors.accentSoft,
      borderColor: colors.accent,
    },
    createName: { fontWeight: "600" },
    createBadge: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: colors.accent,
      alignItems: "center",
      justifyContent: "center",
    },
    middle: {
      flex: 1,
      gap: 1,
    },
    name: {
      ...typography.body,
      color: colors.text,
    },
    caption: {
      ...typography.caption,
      color: colors.mutedText,
    },
    empty: {
      ...typography.body,
      color: colors.mutedText,
      textAlign: "center",
      paddingTop: spacing.xl,
    },
    footer: {
      paddingHorizontal: spacing.md,
      paddingTop: spacing.sm,
    },
  });
}
