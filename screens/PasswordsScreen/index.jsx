import React, { useState, useMemo, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  AppState,
  Alert,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useChromeRoom } from '../../utils/focusChromeShare';
import { useBottomTabBarHeight } from '@react-navigation/bottom-tabs';
import { useServer } from '../../context/ServerContext';
import { useTheme } from '../../context/ThemeContext';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useVault } from './hooks/useVault';
import { tapHaptic, notifyHaptic } from '../../utils/haptics';
import { readableOn } from '../../utils/accentColor';
import { SCROLL_INDICATOR } from '../../utils/scrollIndicator';
import {
  SetupScreen,
  UnlockScreen,
  PasswordItem,
  NewEntryForm,
  SearchBar,
  ChangeMasterPasswordModal,
} from './components';

/**
 * `onBack` — a way out, drawn as the FIRST KEY OF THE HEADER ROW.
 *
 * Optional because this screen has two hosts and only one of them needs it: as
 * the `Vault` tab it is a destination with nothing to go back to, while the
 * Profile opens it as an EdgeSwipePage that has to be closeable.
 *
 * It is a prop rather than something the host draws ON TOP of this screen,
 * which is what the Profile used to do — an absolutely-positioned chevron at
 * `left: 12` over a header whose title starts at `x: 16`. A floating key
 * reserves no room, so the title had no idea it was there and "Passwords" was
 * printed straight through the chevron. A key in the row is a key the title
 * lays out beside.
 */
export default function PasswordsScreen({ onBack }) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  // The tab bar floats over the page now, so lists clear it themselves.
  const tabBarHeight = useBottomTabBarHeight() + useChromeRoom().below;
  const { isConnected, getBaseUrl } = useServer();
  
  const {
    isSetup,
    isUnlocked,
    isLoading,
    isProcessing,
    isLoadingEntries,
    entries,
    createVault,
    tryPassword,
    finishUnlock,
    requestOtp,
    verifyOtp,
    biometricUnlock,
    enableBiometric,
    disableBiometric,
    bioAvailable,
    bioHasSaved,
    bioKind,
    autoBioArmed,
    lock,
    saveEntry,
    deleteEntry,
    clearAll,
    changeMasterPassword,
    checkSetup,
  } = useVault(getBaseUrl, isConnected);

  const [searchQuery, setSearchQuery] = useState('');
  const [showNewForm, setShowNewForm] = useState(false);
  const [showChangePw, setShowChangePw] = useState(false);

  /**
   * The accent, walked until it clears the header it is drawn on. Memoised per
   * theme because `readableOn` tries the whole lightness scale.
   */
  const bioOnInk = useMemo(
    () => readableOn(theme.colors.accent, theme.colors.background),
    [theme.colors.accent, theme.colors.background],
  );

  /** What this phone calls its biometric — see useVault.bioKind. */
  const bioLabel = bioKind === 'face' ? 'Face ID'
    : bioKind === 'fingerprint' ? 'Touch ID'
      : 'biometric unlock';

  /**
   * The switch for it, and the reason there is one.
   *
   * A successful unlock now enrols the biometric by itself (useVault's
   * finishUnlock) rather than asking a one-time question nobody can find
   * again. Something that turns itself on has to be visibly turnable off, so
   * it is a key in this header beside the one that changes the master
   * password — not a row buried in Settings, which is where a vault setting
   * would be the hardest to look for.
   */
  const toggleBiometric = useCallback(() => {
    if (!bioAvailable) return;
    if (bioHasSaved) {
      Alert.alert(
        `Turn off ${bioLabel}?`,
        'Your master password will be the only way to open the vault on this phone, with an SMS code.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Turn off', style: 'destructive', onPress: () => { void disableBiometric(true); } },
        ],
      );
      return;
    }
    // Back on: the vault is open, so the hook already holds the master
    // password and nobody has to type it again to re-enrol.
    void enableBiometric();
  }, [bioAvailable, bioHasSaved, bioLabel, disableBiometric, enableBiometric]);

  // Reset local state when vault is locked or reset
  useEffect(() => {
    if (!isSetup || !isUnlocked) {
      setSearchQuery('');
      setShowNewForm(false);
    }
  }, [isSetup, isUnlocked]);

  // Recheck vault status when app comes to foreground
  useEffect(() => {
    const subscription = AppState.addEventListener('change', nextAppState => {
      if (nextAppState === 'active') {
        console.log('App active, rechecking vault status...');
        checkSetup();
      }
    });
    return () => subscription?.remove();
  }, [checkSetup]);

  const filteredEntries = useMemo(() => {
    if (!searchQuery.trim()) return entries;
    const query = searchQuery.toLowerCase();
    return entries.filter(
      (e) =>
        e.title?.toLowerCase().includes(query) ||
        e.lines?.some(line => line.toLowerCase().includes(query))
    );
  }, [entries, searchQuery]);

  // Stable so the memoized PasswordItem rows aren't invalidated every render.
  const handleSave = useCallback(async (entry) => {
    const success = await saveEntry(entry);
    if (success && !entry.id) {
      setShowNewForm(false);
    }
    return success;
  }, [saveEntry]);

  const styles = createStyles(theme);

  if (isLoading) {
    return (
      <View style={[styles.container, styles.centered]}>
        <ActivityIndicator size="large" color={theme.colors.textPrimary} />
      </View>
    );
  }

  if (!isSetup) {
    return <SetupScreen onSetup={createVault} isProcessing={isProcessing} />;
  }

  if (!isUnlocked) {
    return (
      <UnlockScreen
        tryPassword={tryPassword}
        finishUnlock={finishUnlock}
        requestOtp={requestOtp}
        verifyOtp={verifyOtp}
        biometricUnlock={biometricUnlock}
        bioAvailable={bioAvailable}
        bioHasSaved={bioHasSaved}
        bioKind={bioKind}
        autoBioArmed={autoBioArmed}
        isProcessing={isProcessing}
      />
    );
  }

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          {!!onBack && (
            <TouchableOpacity
              onPressIn={() => tapHaptic()}
              onPress={onBack}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              style={styles.backKey}
              accessibilityRole="button"
              accessibilityLabel="Close the vault"
              testID="passwords-back"
            >
              <Icon name="chevron-left" size={28} color={theme.colors.textPrimary} />
            </TouchableOpacity>
          )}
          <Text style={styles.headerTitle} numberOfLines={1}>Passwords</Text>
        </View>
        <View style={styles.headerActions}>
          {bioAvailable && (
            <TouchableOpacity
              onPressIn={() => tapHaptic()}
              onPress={toggleBiometric}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="switch"
              accessibilityState={{ checked: bioHasSaved }}
              accessibilityLabel={bioHasSaved ? `Turn off ${bioLabel}` : `Turn on ${bioLabel}`}
              testID="vault-bio-toggle"
            >
              <Icon
                name={bioKind === 'face' ? 'face-recognition' : 'fingerprint'}
                size={20}
                // ON takes the account's highlight; off is the same muted ink
                // as its neighbours, so the key says which way it is set
                // without being pressed. Through `readableOn` and not the raw
                // accent: a glyph is ink, and a pale highlight drawn straight
                // onto this page is a key nobody can see (STYLE-RULES, and
                // utils/__tests__/accentInk.scan.test.js).
                color={bioHasSaved ? bioOnInk : theme.colors.textMuted}
              />
            </TouchableOpacity>
          )}
          <TouchableOpacity
            onPressIn={() => tapHaptic()}
            onPress={() => setShowChangePw(true)}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityLabel="Change master password"
          >
            <Icon name="key-change" size={20} color={theme.colors.textSecondary} />
          </TouchableOpacity>
          <TouchableOpacity onPressIn={() => notifyHaptic('warning')} onPress={clearAll}>
            <Text style={styles.resetText}>Reset</Text>
          </TouchableOpacity>
        </View>
      </View>

      <SearchBar
        value={searchQuery}
        onChangeText={setSearchQuery}
        onClear={() => setSearchQuery('')}
        onLock={lock}
      />

      {/* Single FlatList — the form is the list header and the bottom
          spacer is the footer, so the list is the only scroller. This was
          previously a FlatList nested inside a ScrollView, which RN warns
          about ("VirtualizedLists should never be nested…") and disables
          windowing for. */}
      <FlatList {...SCROLL_INDICATOR}
        style={styles.list}
        // The search field above and the forms inside it: a drag lowers the
        // keyboard, and a press on a row is a press the first time.
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        // Clears the floating tab bar, which no longer reserves space.
        contentContainerStyle={[styles.listContent, { paddingBottom: tabBarHeight + 24 }]}
        data={filteredEntries}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={
          showNewForm ? (
            <NewEntryForm
              onSave={handleSave}
              onCancel={() => setShowNewForm(false)}
              allEntries={entries}
            />
          ) : null
        }
        renderItem={({ item }) => (
          <PasswordItem
            item={item}
            onSave={handleSave}
            onDelete={deleteEntry}
            allEntries={entries}
          />
        )}
        ListEmptyComponent={
          isLoadingEntries ? (
            // Still fetching from the server — show a loader rather than
            // flashing "No entries saved" before the vault has loaded.
            <View style={styles.empty}>
              <ActivityIndicator size="large" color={theme.colors.textPrimary} />
              <Text style={styles.emptyText}>Fetching vaults…</Text>
            </View>
          ) : (
            <View style={styles.empty}>
              <Icon name="shield-key" size={48} color={theme.colors.textMuted} />
              <Text style={styles.emptyText}>
                {searchQuery ? 'No matches found' : 'No entries saved'}
              </Text>
            </View>
          )
        }
        ListFooterComponent={<View style={{ height: 100 }} />}
      />

      {!showNewForm && (
        <TouchableOpacity
          style={styles.fab}
          onPressIn={() => tapHaptic()}
          onPress={() => setShowNewForm(true)}
        >
          <Icon name="plus" size={28} color={theme.colors.textPrimary} />
        </TouchableOpacity>
      )}

      <ChangeMasterPasswordModal
        visible={showChangePw}
        onClose={() => setShowChangePw(false)}
        onChangePassword={changeMasterPassword}
        isProcessing={isProcessing}
      />
    </View>
  );
}

const createStyles = (theme) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    centered: {
      justifyContent: 'center',
      alignItems: 'center',
    },
    header: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderBottomWidth: 1,
      borderBottomColor: theme.colors.border,
    },
    // The title and its back key are ONE group, so the row's space-between puts
    // the gap between them and the actions rather than between the key and the
    // title. Shrinks, so a long title gives way to the keys instead of pushing
    // them off the right edge (STYLE-RULES §2).
    headerLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 2,
      flexShrink: 1,
    },
    // Pulled back toward the gutter: a chevron glyph carries its own side
    // bearing, so a key boxed flush at 16pt reads as indented next to the
    // title's flat stem.
    backKey: {
      width: 30,
      height: 36,
      marginLeft: -8,
      alignItems: 'center',
      justifyContent: 'center',
    },
    headerTitle: {
      fontSize: 18,
      fontWeight: '700',
      color: theme.colors.textPrimary,
      flexShrink: 1,
    },
    headerActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 18,
    },
    resetText: {
      fontSize: 13,
      color: theme.colors.accentError,
    },
    list: {
      flex: 1,
    },
    listContent: {
      flexGrow: 1,
      padding: 16,
    },
    empty: {
      alignItems: 'center',
      paddingTop: 80,
    },
    emptyText: {
      marginTop: 16,
      fontSize: 16,
      color: theme.colors.textSecondary,
      fontWeight: '600',
    },
    fab: {
      position: 'absolute',
      right: 16,
      bottom: 16,
      width: 56,
      height: 56,
      borderRadius: 28,
      backgroundColor: theme.colors.surfaceElevated,
      justifyContent: 'center',
      alignItems: 'center',
      elevation: 4,
      borderWidth: 1,
      borderColor: theme.colors.border,
    },
  });
