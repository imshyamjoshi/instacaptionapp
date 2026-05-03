import { useState, useEffect, useRef } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ScrollView,
  StyleSheet, Alert, StatusBar, Platform, useColorScheme,
  AppState, Modal, Animated, Dimensions, TouchableWithoutFeedback
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';
import * as DocumentPicker from 'expo-document-picker';
import * as Notifications from 'expo-notifications';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

const { height: SCREEN_HEIGHT } = Dimensions.get('window');

const LIGHT = {
  bg: '#FAF7F2', card: '#FFFFFF', border: '#E8E0D5',
  text: '#0D0D0D', muted: '#7A7060', hint: '#C4BAB0',
  accent: '#0D0D0D', accentText: '#FAF7F2',
  danger: '#C0392B', divider: '#E8E0D5',
  overlay: 'rgba(0,0,0,0.3)',
  sheet: '#FFFFFF',
};
const DARK = {
  bg: '#0A0A0A', card: '#111111', border: '#222222',
  text: '#F5F5F5', muted: '#666666', hint: '#333333',
  accent: '#F5F5F5', accentText: '#0A0A0A',
  danger: '#E74C3C', divider: '#1E1E1E',
  overlay: 'rgba(0,0,0,0.6)',
  sheet: '#161616',
};

function today() {
  const d = new Date();
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getFullYear()}`;
}

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function buildCaption(logNum, thought, hashtags) {
  let tags = hashtags.trim();
  if (tags && !tags.includes('#journalling')) tags = '#journalling ' + tags;
  else if (!tags) tags = '#journalling';
  return `Log entry : ${logNum}\n(${today()})\n\n-- ${thought}\n\n${tags}`;
}

async function requestNotifPermission() {
  const { status } = await Notifications.requestPermissionsAsync();
  if (status !== 'granted') {
    Alert.alert('Permission denied', 'Enable notifications in your phone settings.');
    return false;
  }
  return true;
}

async function scheduleReminder(hour, minute, mode) {
  await Notifications.cancelAllScheduledNotificationsAsync();
  await Notifications.scheduleNotificationAsync({
    content: { title: 'Journal 📓', body: 'did you post today?', sound: true },
    trigger: { hour, minute, repeats: true },
  });
  await AsyncStorage.multiSet([
    ['reminder_hour', String(hour)],
    ['reminder_minute', String(minute)],
    ['reminder_mode', mode],
  ]);
}

async function cancelAllReminders() {
  await Notifications.cancelAllScheduledNotificationsAsync();
  await AsyncStorage.multiRemove(['reminder_hour', 'reminder_minute', 'reminder_mode', 'reminder_opened_today']);
}

// Bottom sheet component
function BottomSheet({ visible, onClose, C, children, title }) {
  const translateY = useRef(new Animated.Value(SCREEN_HEIGHT)).current;
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (visible) {
      Animated.parallel([
        Animated.spring(translateY, { toValue: 0, useNativeDriver: true, damping: 20, stiffness: 200 }),
        Animated.timing(opacity, { toValue: 1, duration: 200, useNativeDriver: true }),
      ]).start();
    } else {
      Animated.parallel([
        Animated.timing(translateY, { toValue: SCREEN_HEIGHT, duration: 250, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0, duration: 200, useNativeDriver: true }),
      ]).start();
    }
  }, [visible]);

  return (
    <Modal transparent visible={visible} animationType="none" onRequestClose={onClose}>
      <TouchableWithoutFeedback onPress={onClose}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: C.overlay, opacity }]} />
      </TouchableWithoutFeedback>
      <Animated.View style={[sheetStyles.sheet, { backgroundColor: C.sheet, borderColor: C.border, transform: [{ translateY }] }]}>
        {/* Handle */}
        <View style={sheetStyles.handleRow}>
          <View style={[sheetStyles.handle, { backgroundColor: C.border }]} />
        </View>
        {/* Title row */}
        <View style={[sheetStyles.titleRow, { borderBottomColor: C.border }]}>
          <Text style={[sheetStyles.title, { color: C.muted }]}>{title}</Text>
          <TouchableOpacity onPress={onClose} style={sheetStyles.closeBtn}>
            <Text style={[sheetStyles.closeBtnText, { color: C.muted }]}>✕</Text>
          </TouchableOpacity>
        </View>
        <ScrollView contentContainerStyle={sheetStyles.content} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      </Animated.View>
    </Modal>
  );
}

const sheetStyles = StyleSheet.create({
  sheet: {
    position: 'absolute', bottom: 0, left: 0, right: 0,
    borderTopLeftRadius: 16, borderTopRightRadius: 16,
    borderWidth: 0.5, borderBottomWidth: 0,
    maxHeight: SCREEN_HEIGHT * 0.85,
  },
  handleRow: { alignItems: 'center', paddingTop: 12, paddingBottom: 4 },
  handle: { width: 36, height: 4, borderRadius: 2 },
  titleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 14, borderBottomWidth: 0.5 },
  title: { fontSize: 11, letterSpacing: 2 },
  closeBtn: { padding: 4 },
  closeBtnText: { fontSize: 16 },
  content: { paddingBottom: 40 },
});

export default function App() {
  const systemScheme = useColorScheme();
  const [scheme, setScheme] = useState(null);
  const [logNum, setLogNum] = useState(102);
  const [thought, setThought] = useState('');
  const [hashtags, setHashtags] = useState('');
  const [editingNum, setEditingNum] = useState(false);
  const [tempNum, setTempNum] = useState('');
  const [copied, setCopied] = useState(false);
  const [history, setHistory] = useState([]);
  const [showHistory, setShowHistory] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [reminderHour, setReminderHour] = useState(null);
  const [reminderMinute, setReminderMinute] = useState(null);
  const [reminderMode, setReminderMode] = useState(null);
  const [editingReminder, setEditingReminder] = useState(false);
  const [tempHour, setTempHour] = useState('21');
  const [tempMinute, setTempMinute] = useState('00');
  const [tempMode, setTempMode] = useState('daily');

  useEffect(() => {
    AsyncStorage.multiGet(['log_num', 'caption_history', 'theme', 'reminder_hour', 'reminder_minute', 'reminder_mode']).then((results) => {
      const [numVal, histVal, themeVal, rHour, rMin, rMode] = results.map(r => r[1]);
      if (numVal) setLogNum(parseInt(numVal));
      if (histVal) { try { setHistory(JSON.parse(histVal)); } catch (e) {} }
      if (rHour) setReminderHour(parseInt(rHour));
      if (rMin) setReminderMinute(parseInt(rMin));
      if (rMode) setReminderMode(rMode);
      setScheme(themeVal || systemScheme || 'dark');
    });
  }, []);

  useEffect(() => {
    if (scheme === null) return;
    AsyncStorage.getItem('theme_manual').then(manual => {
      if (!manual) setScheme(systemScheme || 'dark');
    });
  }, [systemScheme]);

  useEffect(() => {
    const handleAppStateChange = async (nextState) => {
      if (nextState !== 'active') return;
      const mode = await AsyncStorage.getItem('reminder_mode');
      if (mode !== 'until_opened') return;
      const openedToday = await AsyncStorage.getItem('reminder_opened_today');
      if (openedToday === todayKey()) return;
      await AsyncStorage.setItem('reminder_opened_today', todayKey());
      const h = await AsyncStorage.getItem('reminder_hour');
      const m = await AsyncStorage.getItem('reminder_minute');
      if (!h || !m) return;
      const now = new Date();
      const fireTime = new Date();
      fireTime.setHours(parseInt(h), parseInt(m), 0, 0);
      if (now < fireTime) {
        await Notifications.cancelAllScheduledNotificationsAsync();
        await Notifications.scheduleNotificationAsync({
          content: { title: 'Journal 📓', body: 'did you post today?', sound: true },
          trigger: { hour: parseInt(h), minute: parseInt(m), repeats: true },
        });
      }
    };
    const sub = AppState.addEventListener('change', handleAppStateChange);
    handleAppStateChange('active');
    return () => sub.remove();
  }, []);

  const C = scheme === 'dark' ? DARK : LIGHT;
  const s = makeStyles(C);

  const saveLogNum = (num) => { setLogNum(num); AsyncStorage.setItem('log_num', String(num)); };
  const saveHistory = (h) => { setHistory(h); AsyncStorage.setItem('caption_history', JSON.stringify(h)); };

  const toggleTheme = () => {
    const next = scheme === 'dark' ? 'light' : 'dark';
    setScheme(next);
    AsyncStorage.setItem('theme', next);
    AsyncStorage.setItem('theme_manual', '1');
  };

  const handleSaveReminder = async () => {
    const h = parseInt(tempHour);
    const m = parseInt(tempMinute);
    if (isNaN(h) || h < 0 || h > 23) { Alert.alert('Invalid hour', 'Enter 0–23.'); return; }
    if (isNaN(m) || m < 0 || m > 59) { Alert.alert('Invalid minute', 'Enter 0–59.'); return; }
    const ok = await requestNotifPermission();
    if (!ok) return;
    await scheduleReminder(h, m, tempMode);
    setReminderHour(h); setReminderMinute(m); setReminderMode(tempMode);
    setEditingReminder(false);
    Alert.alert('Reminder set', `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')} · ${tempMode === 'daily' ? 'daily' : 'until opened'}`);
  };

  const handleCancelReminder = async () => {
    await cancelAllReminders();
    setReminderHour(null); setReminderMinute(null); setReminderMode(null);
    Alert.alert('Reminder off');
  };

  const handleReset = () => {
    Alert.alert('Reset app', 'Clears all history and resets entry number. Cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Reset', style: 'destructive', onPress: async () => {
          await AsyncStorage.multiRemove(['log_num', 'caption_history']);
          setLogNum(1); setHistory([]); setThought(''); setHashtags('');
          setShowSettings(false);
          Alert.alert('Reset complete');
        }
      }
    ]);
  };

  const caption = thought.trim() ? buildCaption(logNum, thought.trim(), hashtags) : null;

  const handleCopy = async () => {
    if (!caption) return;
    await Clipboard.setStringAsync(caption);
    const entry = { entry: logNum, date: today(), timestamp: new Date().toISOString(), thought: thought.trim(), hashtags: hashtags.trim(), caption };
    saveHistory([entry, ...history]);
    saveLogNum(logNum + 1);
    setThought(''); setHashtags('');
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const handleSetNum = () => {
    const n = parseInt(tempNum);
    if (!n || n < 1) { Alert.alert('Invalid number'); return; }
    saveLogNum(n); setEditingNum(false); setTempNum('');
  };

  const handleExport = async () => {
    try {
      const data = { log_num: logNum, exported_at: new Date().toISOString(), captions: history };
      const path = FileSystem.documentDirectory + 'journal_backup.json';
      await FileSystem.writeAsStringAsync(path, JSON.stringify(data, null, 2), { encoding: FileSystem.EncodingType.UTF8 });
      const canShare = await Sharing.isAvailableAsync();
      if (canShare) await Sharing.shareAsync(path, { mimeType: 'application/json', dialogTitle: 'Save Journal Backup' });
      else Alert.alert('Sharing not available');
    } catch (e) { Alert.alert('Export failed', String(e.message)); }
  };

  const handleImport = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
      if (result.canceled) return;
      const content = await FileSystem.readAsStringAsync(result.assets[0].uri, { encoding: FileSystem.EncodingType.UTF8 });
      const data = JSON.parse(content);
      if (!data.captions || !Array.isArray(data.captions)) { Alert.alert('Invalid backup file'); return; }
      Alert.alert('Restore backup?', `Restore ${data.captions.length} captions and set log to ${data.log_num}?`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Restore', onPress: () => { saveHistory(data.captions); saveLogNum(data.log_num); Alert.alert('Restored!'); } }
      ]);
    } catch (e) { Alert.alert('Import failed', String(e.message)); }
  };

  const reminderLabel = reminderHour !== null
    ? `${String(reminderHour).padStart(2,'0')}:${String(reminderMinute).padStart(2,'0')} · ${reminderMode === 'daily' ? 'daily' : 'until opened'}`
    : null;

  if (!scheme) return null;

  return (
    <View style={s.root}>
      <StatusBar barStyle={scheme === 'dark' ? 'light-content' : 'dark-content'} backgroundColor={C.bg} />

      {/* Main scroll */}
      <ScrollView contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">

        {/* Header */}
        <View style={s.header}>
          <View>
            <Text style={s.brand}>JOURNAL</Text>
            <View style={s.entryRow}>
              <Text style={s.entryHash}>#</Text>
              <TouchableOpacity onPress={() => { setEditingNum(true); setTempNum(String(logNum)); }}>
                <Text style={s.entryNum}>{logNum}</Text>
              </TouchableOpacity>
            </View>
          </View>
          <View style={s.headerRight}>
            <Text style={s.dateText}>{today()}</Text>
            <View style={s.headerActions}>
              <TouchableOpacity onPress={() => setShowHistory(true)} style={s.iconBtn}>
                <Text style={s.iconBtnText}>≡</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setShowSettings(true)} style={s.iconBtn}>
                <Text style={s.iconBtnText}>⋯</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>

        {/* Edit entry number */}
        {editingNum && (
          <View style={s.editNumRow}>
            <TextInput style={s.editNumInput} value={tempNum} onChangeText={setTempNum} keyboardType="number-pad" placeholderTextColor={C.hint} autoFocus />
            <TouchableOpacity style={s.editNumSave} onPress={handleSetNum}><Text style={s.editNumSaveText}>Set</Text></TouchableOpacity>
            <TouchableOpacity style={s.editNumCancel} onPress={() => setEditingNum(false)}><Text style={s.editNumCancelText}>✕</Text></TouchableOpacity>
          </View>
        )}

        <View style={s.divider} />

        <Text style={s.fieldLabel}>— thought</Text>
        <TextInput style={s.thoughtInput} value={thought} onChangeText={setThought} placeholder="write something real..." placeholderTextColor={C.hint} multiline textAlignVertical="top" />

        <Text style={s.fieldLabel}>— tags</Text>
        <TextInput style={s.tagInput} value={hashtags} onChangeText={setHashtags} placeholder="#rain #chai #random" placeholderTextColor={C.hint} />
        <Text style={s.autoTag}>#journalling ↗ auto</Text>

        <View style={s.divider} />

        <Text style={s.fieldLabel}>— preview</Text>
        <View style={s.preview}>
          {caption
            ? <Text style={s.previewText}>{caption}</Text>
            : <Text style={s.previewEmpty}>starts when you write something...</Text>
          }
        </View>

        <TouchableOpacity style={[s.copyBtn, !caption && { opacity: 0.3 }]} onPress={handleCopy} disabled={!caption} activeOpacity={0.7}>
          <Text style={s.copyBtnText}>{copied ? `done — next is #${logNum}` : 'copy caption'}</Text>
        </TouchableOpacity>

        {(thought || hashtags) && (
          <TouchableOpacity style={s.clearBtn} onPress={() => { setThought(''); setHashtags(''); }}>
            <Text style={s.clearBtnText}>clear</Text>
          </TouchableOpacity>
        )}

      </ScrollView>

      {/* History sheet */}
      <BottomSheet visible={showHistory} onClose={() => setShowHistory(false)} C={C} title="HISTORY">
        {history.length === 0
          ? <Text style={[s.sheetEmpty]}>No entries yet.</Text>
          : history.map((item, i) => (
            <View key={i} style={[s.historyItem, { borderBottomColor: C.border }]}>
              <View style={s.historyHeader}>
                <Text style={[s.historyEntry, { color: C.muted }]}>#{item.entry}</Text>
                <Text style={[s.historyDate, { color: C.hint }]}>{item.date}</Text>
              </View>
              <Text style={[s.historyCaption, { color: C.muted }]}>{item.caption}</Text>
            </View>
          ))
        }
      </BottomSheet>

      {/* Settings sheet */}
      <BottomSheet visible={showSettings} onClose={() => { setShowSettings(false); setEditingReminder(false); }} C={C} title="SETTINGS">

        {/* Appearance */}
        <Text style={[s.sheetSectionLabel, { color: C.hint }]}>APPEARANCE</Text>
        <TouchableOpacity style={[s.sheetRow, { borderBottomColor: C.border }]} onPress={toggleTheme}>
          <Text style={[s.sheetRowText, { color: C.text }]}>{scheme === 'dark' ? 'Switch to light' : 'Switch to dark'}</Text>
          <Text style={[s.sheetRowArrow, { color: C.muted }]}>{scheme === 'dark' ? '○' : '●'}</Text>
        </TouchableOpacity>

        {/* Reminder */}
        <Text style={[s.sheetSectionLabel, { color: C.hint }]}>REMINDER</Text>
        {reminderLabel && !editingReminder && (
          <View style={[s.sheetRow, { borderBottomColor: C.border }]}>
            <Text style={[s.sheetRowText, { color: C.muted, fontSize: 13 }]}>Active: {reminderLabel}</Text>
          </View>
        )}
        {!editingReminder ? (
          <>
            <TouchableOpacity style={[s.sheetRow, { borderBottomColor: C.border }]} onPress={() => {
              setTempHour(reminderHour !== null ? String(reminderHour).padStart(2,'0') : '21');
              setTempMinute(reminderMinute !== null ? String(reminderMinute).padStart(2,'0') : '00');
              setTempMode(reminderMode || 'daily');
              setEditingReminder(true);
            }}>
              <Text style={[s.sheetRowText, { color: C.text }]}>{reminderLabel ? 'Edit reminder' : 'Set reminder'}</Text>
              <Text style={[s.sheetRowArrow, { color: C.muted }]}>→</Text>
            </TouchableOpacity>
            {reminderLabel && (
              <TouchableOpacity style={[s.sheetRow, { borderBottomColor: C.border }]} onPress={handleCancelReminder}>
                <Text style={[s.sheetRowText, { color: C.danger }]}>Turn off reminder</Text>
                <Text style={[s.sheetRowArrow, { color: C.danger }]}>→</Text>
              </TouchableOpacity>
            )}
          </>
        ) : (
          <View style={s.reminderEditor}>
            <Text style={[s.reminderEditorLabel, { color: C.hint }]}>TIME (24h)</Text>
            <View style={s.reminderTimeRow}>
              <TextInput style={[s.reminderTimeInput, { color: C.text, borderBottomColor: C.border }]} value={tempHour} onChangeText={setTempHour} keyboardType="number-pad" maxLength={2} placeholder="21" placeholderTextColor={C.hint} />
              <Text style={[s.reminderColon, { color: C.muted }]}>:</Text>
              <TextInput style={[s.reminderTimeInput, { color: C.text, borderBottomColor: C.border }]} value={tempMinute} onChangeText={setTempMinute} keyboardType="number-pad" maxLength={2} placeholder="00" placeholderTextColor={C.hint} />
            </View>
            <Text style={[s.reminderEditorLabel, { color: C.hint, marginTop: 20 }]}>FREQUENCY</Text>
            <View style={s.modeRow}>
              <TouchableOpacity style={[s.modeBtn, { borderColor: C.border }, tempMode === 'daily' && { backgroundColor: C.accent, borderColor: C.accent }]} onPress={() => setTempMode('daily')}>
                <Text style={[s.modeBtnText, { color: C.muted }, tempMode === 'daily' && { color: C.accentText, fontWeight: '700' }]}>Daily</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[s.modeBtn, { borderColor: C.border }, tempMode === 'until_opened' && { backgroundColor: C.accent, borderColor: C.accent }]} onPress={() => setTempMode('until_opened')}>
                <Text style={[s.modeBtnText, { color: C.muted }, tempMode === 'until_opened' && { color: C.accentText, fontWeight: '700' }]}>Until opened</Text>
              </TouchableOpacity>
            </View>
            <Text style={[s.reminderHint, { color: C.hint }]}>
              {tempMode === 'daily' ? 'Fires every day at this time.' : 'Fires daily until you open the app that day.'}
            </Text>
            <View style={s.reminderBtnRow}>
              <TouchableOpacity style={[s.reminderSaveBtn, { backgroundColor: C.accent }]} onPress={handleSaveReminder}>
                <Text style={[s.reminderSaveBtnText, { color: C.accentText }]}>Save</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[s.reminderCancelBtn, { borderColor: C.border }]} onPress={() => setEditingReminder(false)}>
                <Text style={[s.reminderCancelBtnText, { color: C.muted }]}>Cancel</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Backup */}
        <Text style={[s.sheetSectionLabel, { color: C.hint }]}>BACKUP</Text>
        <TouchableOpacity style={[s.sheetRow, { borderBottomColor: C.border }]} onPress={handleExport}>
          <Text style={[s.sheetRowText, { color: C.text }]}>Export backup</Text>
          <Text style={[s.sheetRowArrow, { color: C.muted }]}>→</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.sheetRow, { borderBottomColor: C.border }]} onPress={handleImport}>
          <Text style={[s.sheetRowText, { color: C.text }]}>Restore backup</Text>
          <Text style={[s.sheetRowArrow, { color: C.muted }]}>→</Text>
        </TouchableOpacity>

        {/* Danger */}
        <Text style={[s.sheetSectionLabel, { color: C.hint }]}>DANGER</Text>
        <TouchableOpacity style={[s.sheetRow, { borderBottomColor: C.border }]} onPress={handleReset}>
          <Text style={[s.sheetRowText, { color: C.danger }]}>Reset app</Text>
          <Text style={[s.sheetRowArrow, { color: C.danger }]}>→</Text>
        </TouchableOpacity>

      </BottomSheet>

    </View>
  );
}

function makeStyles(C) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: C.bg },
    scroll: { padding: 24, paddingTop: Platform.OS === 'android' ? 52 : 64, paddingBottom: 60 },
    header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 28 },
    brand: { fontSize: 10, letterSpacing: 4, color: C.muted, marginBottom: 4 },
    entryRow: { flexDirection: 'row', alignItems: 'flex-end' },
    entryHash: { fontSize: 28, fontWeight: '300', color: C.muted, marginBottom: 4, marginRight: 2 },
    entryNum: { fontSize: 56, fontWeight: '800', color: C.text, lineHeight: 60 },
    headerRight: { alignItems: 'flex-end', gap: 8 },
    dateText: { fontSize: 12, color: C.muted, letterSpacing: 0.5 },
    headerActions: { flexDirection: 'row', gap: 16 },
    iconBtn: { padding: 4 },
    iconBtnText: { fontSize: 20, color: C.muted },
    editNumRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 20 },
    editNumInput: { flex: 1, fontSize: 24, fontWeight: '700', color: C.text, borderBottomWidth: 1, borderBottomColor: C.accent, paddingVertical: 6 },
    editNumSave: { backgroundColor: C.accent, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 4 },
    editNumSaveText: { color: C.accentText, fontSize: 13, fontWeight: '600' },
    editNumCancel: { padding: 8 },
    editNumCancelText: { color: C.muted, fontSize: 16 },
    divider: { height: 0.5, backgroundColor: C.divider, marginVertical: 20 },
    fieldLabel: { fontSize: 11, color: C.muted, letterSpacing: 2, marginBottom: 10 },
    thoughtInput: { fontSize: 20, color: C.text, lineHeight: 30, minHeight: 100, marginBottom: 24, fontWeight: '300' },
    tagInput: { fontSize: 15, color: C.text, marginBottom: 6 },
    autoTag: { fontSize: 11, color: C.hint, marginBottom: 8, letterSpacing: 0.5 },
    preview: { minHeight: 80, marginBottom: 20 },
    previewText: { fontSize: 15, color: C.text, lineHeight: 26, fontWeight: '300' },
    previewEmpty: { fontSize: 14, color: C.hint, fontStyle: 'italic' },
    copyBtn: { backgroundColor: C.accent, padding: 18, alignItems: 'center', marginBottom: 12 },
    copyBtnText: { color: C.accentText, fontSize: 13, fontWeight: '700', letterSpacing: 2 },
    clearBtn: { padding: 12, alignItems: 'center' },
    clearBtnText: { color: C.muted, fontSize: 12, letterSpacing: 1 },
    // Sheet content styles
    sheetEmpty: { padding: 20, color: C.muted, fontSize: 14 },
    sheetSectionLabel: { fontSize: 10, letterSpacing: 2, paddingHorizontal: 20, paddingTop: 20, paddingBottom: 6 },
    sheetRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 16, borderBottomWidth: 0.5 },
    sheetRowText: { fontSize: 14 },
    sheetRowArrow: { fontSize: 14 },
    historyItem: { paddingHorizontal: 20, paddingVertical: 16, borderBottomWidth: 0.5 },
    historyHeader: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 },
    historyEntry: { fontSize: 12, fontWeight: '700', letterSpacing: 1 },
    historyDate: { fontSize: 11 },
    historyCaption: { fontSize: 13, lineHeight: 22, fontWeight: '300' },
    reminderEditor: { paddingHorizontal: 20, paddingVertical: 16 },
    reminderEditorLabel: { fontSize: 10, letterSpacing: 2, marginBottom: 10 },
    reminderTimeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
    reminderTimeInput: { fontSize: 32, fontWeight: '700', borderBottomWidth: 1, paddingVertical: 4, width: 70, textAlign: 'center' },
    reminderColon: { fontSize: 32, fontWeight: '300' },
    modeRow: { flexDirection: 'row', gap: 8, marginBottom: 10 },
    modeBtn: { flex: 1, padding: 12, borderWidth: 0.5, borderRadius: 4, alignItems: 'center' },
    modeBtnText: { fontSize: 13 },
    reminderHint: { fontSize: 11, marginBottom: 16, letterSpacing: 0.3 },
    reminderBtnRow: { flexDirection: 'row', gap: 8 },
    reminderSaveBtn: { flex: 1, padding: 14, alignItems: 'center', borderRadius: 4 },
    reminderSaveBtnText: { fontSize: 13, fontWeight: '700' },
    reminderCancelBtn: { flex: 1, borderWidth: 0.5, padding: 14, alignItems: 'center', borderRadius: 4 },
    reminderCancelBtnText: { fontSize: 13 },
  });
}