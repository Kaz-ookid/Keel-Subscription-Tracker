// The account filter row Upcoming, All and the calendar share: "All" first,
// then the accounts A to Z (the eye scans an alphabet, not creation order),
// "No account" last. Several chips can be on at once, like All's status
// chips; "All" is the empty selection. Press-and-hold an account chip to
// edit it right here, without the trip through Settings.

import { type Account } from "@keel/core";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, StyleSheet, View } from "react-native";

import { hapticHold } from "../../lib/haptics";
import { AccountEditSheet } from "../AccountSheet";
import { Chip } from "../ui/Chip";
import { spacing } from "../../theme";

import { useLockGuard } from "../../lib/lock-gate";
/** The account ids switched on; "none" stands for payments tied to no
 *  account. Empty means every payment. */
export type AccountSelection = ReadonlySet<string>;
export const ALL_ACCOUNTS: AccountSelection = new Set<string>();
const NO_ACCOUNT = "none";

/** Does a payment of this account pass the selection? */
export const inAccounts = (selected: AccountSelection, accountId?: string) =>
  selected.size === 0 || selected.has(accountId ?? NO_ACCOUNT);

interface Props {
  accounts: Account[];
  selected: AccountSelection;
  onSelect: (next: AccountSelection) => void;
}

export function AccountChipsRow({ accounts, selected, onSelect }: Props) {
  const { t } = useTranslation();
  const toggle = (id: string) => {
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    onSelect(next);
  };
  // A deleted account leaves the selection, or its payments (now tied to no
  // account) would stay hidden behind a chip that no longer exists.
  useEffect(() => {
    const known = new Set([NO_ACCOUNT, ...accounts.map((a) => a.id)]);
    if ([...selected].some((id) => !known.has(id)))
      onSelect(new Set([...selected].filter((id) => known.has(id))));
  }, [accounts, selected, onSelect]);
  const sorted = useMemo(
    () => [...accounts].sort((a, b) => a.name.localeCompare(b.name)),
    [accounts],
  );

  // The long-press editor, self-contained: same remount-on-open idiom as the
  // Accounts screen so the form always starts from the pressed account.
  const [editing, setEditing] = useState<Account | undefined>();
  // Editing an account is a write; filtering stays free.
  const guard = useLockGuard();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [session, setSession] = useState(0);
  const openEditor = (account: Account) => {
    hapticHold();
    setEditing(account);
    setSession((s) => s + 1);
    setSheetOpen(true);
  };

  if (accounts.length === 0) return null;

  return (
    <>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={styles.chipRow}>
          <Chip
            label={t("upcoming.chipAll")}
            selected={selected.size === 0}
            onPress={() => onSelect(ALL_ACCOUNTS)}
          />
          {sorted.map((account) => (
            <Chip
              key={account.id}
              label={account.name}
              dot={account.color}
              selected={selected.has(account.id)}
              onPress={() => toggle(account.id)}
              onLongPress={guard(() => openEditor(account))}
            />
          ))}
          <Chip
            label={t("upcoming.chipNoAccount")}
            selected={selected.has(NO_ACCOUNT)}
            onPress={() => toggle(NO_ACCOUNT)}
          />
        </View>
      </ScrollView>
      <AccountEditSheet
        key={session}
        visible={sheetOpen}
        onClose={() => setSheetOpen(false)}
        account={editing}
      />
    </>
  );
}

const styles = StyleSheet.create({
  chipRow: {
    flexDirection: "row",
    gap: spacing.sm,
  },
});
