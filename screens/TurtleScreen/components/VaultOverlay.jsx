import React, { useState, useMemo, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
  Alert,
} from 'react-native';
import { depth } from '../../../utils/surfaceDepth';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useServer } from '../../../context/ServerContext';
import { useTheme } from '../../../context/ThemeContext';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { tapHaptic, notifyHaptic } from '../../../utils/haptics';
import { useVault } from '../../PasswordsScreen/hooks/useVault';
import { SCROLL_INDICATOR } from '../../../utils/scrollIndicator';
import {
  SetupScreen,
  UnlockScreen,
  PasswordItem,
  NewEntryForm,
  SearchBar,
} from '../../PasswordsScreen/components';

/**
 * VaultOverlay - Embedded Password Vault for Turtle Chat
 * 
 * This component wraps the PasswordsScreen functionality to be rendered
 * as an overlay within the Turtle chat interface.
 * 
 * Props:
 * - initialPassword: string | null - Password from /vault command to auto-unlock
 * - onClose: () => void - Callback to close vault and return to chat
 */
export default function VaultOverlay({ initialPassword, onClose }) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { isConnected, getBaseUrl } = useServer();
  
  const {
    isSetup,
    isUnlocked,
    isLoading,
    isProcessing,
    entries,
    createVault,
    unlock,
    lock,
    saveEntry,
    deleteEntry,
    clearAll,
    checkSetup,
    // ── THE UNLOCK SCREEN'S OWN PROPS ──────────────────────────────────
    //
    // Mark, 2026-12-10: "it is the mobile vault master password screen that
    // does not give feedback on input."
    //
    // THIS is that screen — the one behind the "Password Vault" header on the
    // Turtle tab — and it was handing UnlockScreen the props it took BEFORE
    // the Face ID rewrite: `onUnlock`, `errorMessage`. The component has not
    // read either of those for a while; it reads the nine below. So
    // `tryPassword` arrived undefined, `tryPassword(password)` threw inside an
    // async handler with no catch, and the press did nothing at all — no
    // error line, no buzz, no unlock. Exactly "no feedback, didn't take my
    // password", and the reason the screenshot has no Face ID row on it
    // either: `bioAvailable` was undefined too.
    //
    // PasswordsScreen's copy of this list was updated at the time and this
    // one was not, which is the whole bug. They are one component; the next
    // person to change its props has two call sites, and `vaultUnlockProps`
    // in the scan next door counts them.
    tryPassword,
    finishUnlock,
    requestOtp,
    verifyOtp,
    biometricUnlock,
    bioAvailable,
    bioHasSaved,
    bioKind,
    autoBioArmed,
  } = useVault(getBaseUrl, isConnected);

  const [searchQuery, setSearchQuery] = useState('');
  const [showNewForm, setShowNewForm] = useState(false);

  // Reset local state when vault is locked or reset
  useEffect(() => {
    if (!isSetup || !isUnlocked) {
      setSearchQuery('');
      setShowNewForm(false);
    }
  }, [isSetup, isUnlocked]);

  // Auto-unlock with initialPassword if provided
  useEffect(() => {
    const attemptAutoUnlock = async () => {
      if (initialPassword && isSetup && !isUnlocked && !isLoading) {
        console.log('[VaultOverlay] Attempting auto-unlock with provided password');
        const success = await unlock(initialPassword);
        if (!success) {
          // `/vault <password>` with the wrong one. It used to set a state
          // that was handed to UnlockScreen as `errorMessage` — a prop that
          // component stopped reading, so this said nothing to anybody. The
          // unlock screen below is about what you type INTO it; this is about
          // what the command carried, so it says so on its own.
          notifyHaptic('error');
          Alert.alert('Vault', 'That password did not open the vault.');
        }
      }
    };
    
    attemptAutoUnlock();
  }, [initialPassword, isSetup, isUnlocked, isLoading, unlock]);

  const filteredEntries = useMemo(() => {
    if (!searchQuery.trim()) return entries;
    const query = searchQuery.toLowerCase();
    return entries.filter(
      (e) =>
        e.title?.toLowerCase().includes(query) ||
        e.lines?.some(line => line.toLowerCase().includes(query))
    );
  }, [entries, searchQuery]);

  const handleSave = async (entry) => {
    const success = await saveEntry(entry);
    if (success && !entry.id) {
      setShowNewForm(false);
    }
    return success;
  };

  const handleLock = useCallback(() => {
    lock();
    onClose();
  }, [lock, onClose]);

  const styles = createStyles(theme);

  if (isLoading) {
    return (
      <View style={[styles.overlayContainer, styles.centered]}>
        <ActivityIndicator size="large" color={theme.colors.textPrimary} />
      </View>
    );
  }

  // If not setup, show setup screen
  if (!isSetup) {
    return (
      <View style={[styles.overlayContainer, { paddingTop: insets.top }]}>
        <View style={styles.overlayHeader}>
          <TouchableOpacity onPress={onClose} style={styles.closeButton}>
            <Icon name="arrow-left" size={24} color={theme.colors.textPrimary} />
          </TouchableOpacity>
          <Text style={styles.overlayTitle}>Password Vault</Text>
          <View style={{ width: 40 }} />
        </View>
        <SetupScreen onSetup={createVault} isProcessing={isProcessing} />
      </View>
    );
  }

  // If not unlocked, show unlock screen (with auto-unlock error if applicable)
  if (!isUnlocked) {
    return (
      <View style={[styles.overlayContainer, { paddingTop: insets.top }]}>
        <View style={styles.overlayHeader}>
          <TouchableOpacity onPress={onClose} style={styles.closeButton}>
            <Icon name="arrow-left" size={24} color={theme.colors.textPrimary} />
          </TouchableOpacity>
          <Text style={styles.overlayTitle}>Password Vault</Text>
          <View style={{ width: 40 }} />
        </View>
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
      </View>
    );
  }

  // Vault is unlocked - show password list
  return (
    <View style={[styles.overlayContainer, { paddingTop: insets.top }]}>
      {/* Custom Header with Close Button */}
      <View style={styles.overlayHeader}>
        <TouchableOpacity onPressIn={() => tapHaptic()} onPress={handleLock} style={styles.closeButton}>
          <Icon name="lock" size={22} color={theme.colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.overlayTitle}>Password Vault</Text>
        <TouchableOpacity onPressIn={() => notifyHaptic('warning')} onPress={clearAll}>
          <Text style={styles.resetText}>Reset</Text>
        </TouchableOpacity>
      </View>

      <SearchBar
        value={searchQuery}
        onChangeText={setSearchQuery}
        onClear={() => setSearchQuery('')}
        onLock={handleLock}
      />

      {/* The FlatList IS the scroller. It used to sit (scrollEnabled=false)
          inside a ScrollView — the exact nesting RN warns about with
          "VirtualizedLists should never be nested inside plain ScrollViews",
          and it defeated virtualization: every password row rendered at
          once. The new-entry form rides along as the list header. */}
      <FlatList {...SCROLL_INDICATOR}
        data={filteredEntries}
        keyExtractor={(item) => item.id}
        style={styles.scrollView}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={showNewForm ? (
          <NewEntryForm
            onSave={handleSave}
            onCancel={() => setShowNewForm(false)}
            allEntries={entries}
          />
        ) : null}
        renderItem={({ item }) => (
          <PasswordItem
            item={item}
            onSave={handleSave}
            onDelete={deleteEntry}
            allEntries={entries}
          />
        )}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Icon name="shield-key" size={48} color={theme.colors.textMuted} />
            <Text style={styles.emptyText}>
              {searchQuery ? 'No matches found' : 'No entries saved'}
            </Text>
          </View>
        }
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
    </View>
  );
}

const createStyles = (theme) =>
  StyleSheet.create({
    overlayContainer: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: theme.colors.background,
      // Sit above the TurtleScreen's floating top-bar icons (the settings
      // gear and friends button, both zIndex 101) and the safe-area tint
      // strip (zIndex 100) — otherwise those bleed through and overlap the
      // vault's own top header. elevation mirrors zIndex for Android, where
      // sibling stacking is driven by elevation rather than zIndex.
      zIndex: 200,
      elevation: 200,
    },
    centered: {
      justifyContent: 'center',
      alignItems: 'center',
    },
    overlayHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderBottomWidth: 1,
      borderBottomColor: theme.colors.border,
    },
    closeButton: {
      width: 40,
      height: 40,
      justifyContent: 'center',
      alignItems: 'center',
      borderRadius: 20,
      backgroundColor: theme.colors.surfaceElevated,
      ...depth(theme, 'control'),
    },
    overlayTitle: {
      fontSize: 18,
      fontWeight: '700',
      color: theme.colors.textPrimary,
    },
    resetText: {
      fontSize: 13,
      color: theme.colors.accentError,
    },
    scrollView: {
      flex: 1,
    },
    // Padding lives on the CONTENT (not the list container) so the scrollbar
    // hugs the edge and the last row clears the FAB.
    listContent: {
      padding: 16,
      paddingBottom: 100,
    },
    empty: {
      alignItems: 'center',
      paddingTop: 80,
    },
    emptyText: {
      marginTop: 16,
      fontSize: 15,
      color: theme.colors.textMuted,
    },
    fab: {
      position: 'absolute',
      right: 20,
      bottom: 20,
      width: 56,
      height: 56,
      borderRadius: 28,
      backgroundColor: theme.colors.surfaceElevated,
      justifyContent: 'center',
      alignItems: 'center',
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.3,
      shadowRadius: 4,
      elevation: 5,
    },
  });
