// The Apple-Settings row grammar (§9d): a saturated icon chip, the label, an
// optional muted value, then either a custom right element (a Switch) or a
// chevron for rows that navigate. One component keeps every settings row
// aligned and lets the screen read as a declarative list.

import { SymbolView } from "expo-symbols";
import { type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { emphasis, spacing, type ThemeColors, typography, useStyles, useTheme } from "../../theme";

// The one implementation lives in ui/; re-exported for existing importers.
import { IconChip } from "../ui/IconChip";

export { IconChip };

interface Props {
  icon: string;
  chipColor: string;
  label: string;
  /** One sentence under the label, for a row whose name alone does not
   *  say what a tap does (the item screen's Pause and Cancel). */
  hint?: string;
  /** Muted trailing text (current value); renders before the chevron. */
  value?: string;
  /** Rows that navigate show the chevron; toggles don't. */
  chevron?: boolean;
  /** Hairline on top — every row but a card's first. */
  divider?: boolean;
  onPress?: () => void;
  /** Custom right element (a Switch); rendered after the value. */
  right?: ReactNode;
}

export function SettingsRow({
  icon,
  chipColor,
  label,
  hint,
  value,
  chevron,
  divider,
  onPress,
  right,
}: Props) {
  const { colors } = useTheme();
  const styles = useStyles(createStyles);
  const content = (
    <>
      <IconChip icon={icon} color={chipColor} />
      {hint === undefined ? (
        <Text style={styles.rowText}>{label}</Text>
      ) : (
        <View style={styles.rowTextBlock}>
          <Text style={styles.rowLabel}>{label}</Text>
          <Text style={styles.rowHint}>{hint}</Text>
        </View>
      )}
      {value !== undefined && <Text style={styles.rowValue}>{value}</Text>}
      {right}
      {chevron && <SymbolView name="chevron.right" size={13} tintColor={colors.mutedText} />}
    </>
  );
  return onPress ? (
    <Pressable
      style={({ pressed }) => [
        styles.row,
        divider && styles.rowDivider,
        pressed && { opacity: emphasis.pressed },
      ]}
      onPress={onPress}
    >
      {content}
    </Pressable>
  ) : (
    <View style={[styles.row, divider && styles.rowDivider]}>{content}</View>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.sm,
      paddingVertical: spacing.md,
    },
    rowText: {
      ...typography.body,
      color: colors.text,
      flex: 1,
    },
    rowTextBlock: { flex: 1, gap: 2 },
    rowLabel: { ...typography.body, color: colors.text },
    rowHint: { ...typography.caption, color: colors.mutedText },
    // A long value ("Off in iOS Settings") wraps on its own side; without
    // the cap it took the whole row and broke the label letter by letter.
    rowValue: {
      ...typography.body,
      color: colors.mutedText,
      flexShrink: 1,
      maxWidth: "55%",
      textAlign: "right",
    },
    rowDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
  });
}
