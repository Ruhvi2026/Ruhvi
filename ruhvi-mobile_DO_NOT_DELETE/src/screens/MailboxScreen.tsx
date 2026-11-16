import React, { useEffect, useState, useCallback } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Modal,
  TextInput,
  RefreshControl,
  ScrollView,
  Alert,
  Platform,
  StatusBar,
  KeyboardAvoidingView,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getCurrentUserId, supabase } from '../lib/supabase';

const API_BASE_URL = 'https://ruhvi.in';

const getMailboxAuthHeaders = async (includeContentType = true): Promise<Record<string, string>> => {
  const token = await AsyncStorage.getItem('ruhvi_mobile_jwt');
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (includeContentType) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
};
const STATUSBAR_HEIGHT = Platform.OS === 'android' ? (StatusBar.currentHeight || 28) : 0;

interface EmailAddress {
  name?: string;
  email: string;
}

interface AttachedFile {
  filename: string;
  contentType: string;
  size: number;
  base64: string;
}

interface EmailMessage {
  id: string;
  from: EmailAddress;
  to: EmailAddress[];
  cc?: EmailAddress[];
  bcc?: EmailAddress[];
  subject: string;
  snippet: string;
  bodyText?: string;
  bodyHtml?: string;
  date: string;
  read: boolean;
  starred: boolean;
  direction?: 'inbound' | 'outbound';
  sentBy?: {
    staffUid?: string;
    staffName?: string;
    staffEmail?: string;
  };
}

interface MailboxAccount {
  id: string;
  local_part: string;
  display_name: string;
  domain: string;
  email: string;
  mailbox_type: string;
}

type MailboxFolder = 'inbox' | 'sent' | 'starred';

function formatBytes(bytes?: number): string {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

const AVATAR_COLORS = [
  '#075E54',
  '#128C7E',
  '#2563EB',
  '#7C3AED',
  '#D97706',
  '#DC2626',
  '#0D9488',
];

function getAvatarColor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h << 5) - h + seed.charCodeAt(i);
    h |= 0;
  }
  return AVATAR_COLORS[Math.abs(h) % AVATAR_COLORS.length];
}

function getInitials(name?: string, email?: string): string {
  if (name) {
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return parts[0].slice(0, 2).toUpperCase();
  }
  if (email) return email.slice(0, 2).toUpperCase();
  return '??';
}

function formatEmailDate(dateIso: string): string {
  try {
    const d = new Date(dateIso);
    const now = new Date();
    const isToday = d.toDateString() === now.toDateString();
    if (isToday) {
      return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
    }
    return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  } catch {
    return '';
  }
}

export default function MailboxScreen({ navigation }: any) {
  const [folder, setFolder] = useState<MailboxFolder>('inbox');
  const [messages, setMessages] = useState<EmailMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  // Dynamic user & mailbox state
  const [currentMailbox, setCurrentMailbox] = useState<string>('shreya.maity');
  const [mailboxes, setMailboxes] = useState<MailboxAccount[]>([
    {
      id: 'mbx_shreya',
      local_part: 'shreya.maity',
      display_name: 'Shreya Maity',
      domain: 'ruhvi.in',
      email: 'shreya.maity@ruhvi.in',
      mailbox_type: 'personal',
    },
  ]);
  const [isAccountPickerVisible, setIsAccountPickerVisible] = useState(false);
  const [userProfile, setUserProfile] = useState<{ id?: string; email?: string; role?: string; full_name?: string } | null>(null);

  // Email detail modal
  const [selectedMessage, setSelectedMessage] = useState<EmailMessage | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [aiSummary, setAiSummary] = useState<{
    summary: string;
    keyPoints: string[];
    actionItems: string[];
  } | null>(null);

  // Compose email modal
  const [isComposeVisible, setIsComposeVisible] = useState(false);
  const [composeFrom, setComposeFrom] = useState('shreya.maity@ruhvi.in');
  const [composeFromName, setComposeFromName] = useState('Shreya Maity');
  const [isFromPickerVisible, setIsFromPickerVisible] = useState(false);
  const [composeTo, setComposeTo] = useState('');
  const [composeCc, setComposeCc] = useState('');
  const [composeBcc, setComposeBcc] = useState('');
  const [showCcBcc, setShowCcBcc] = useState(false);
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [attachments, setAttachments] = useState<AttachedFile[]>([]);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [polishingDraft, setPolishingDraft] = useState(false);

  // Convert to task modal
  const [isTaskModalVisible, setIsTaskModalVisible] = useState(false);
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDescription, setTaskDescription] = useState('');
  const [creatingTask, setCreatingTask] = useState(false);

  // Detect logged-in staff and fetch assigned mailboxes
  useEffect(() => {
    const initStaffMailboxes = async () => {
      try {
        let uid = getCurrentUserId();
        if (!uid) {
          uid = await AsyncStorage.getItem('ruhvi_user_id');
        }

        if (uid) {
          const { data: user } = await supabase
            .from('users')
            .select('id, email, full_name, role, department')
            .eq('id', uid)
            .maybeSingle();

          if (user) {
            const userEmail = (user.email || '').toLowerCase().trim();
            const userRole = (user.role || 'staff').toLowerCase();
            const fullName = user.full_name || user.email?.split('@')[0] || 'Staff Member';
            setUserProfile({ id: user.id || uid, email: userEmail, role: userRole, full_name: fullName });

            // Assign permitted mailboxes based on staff identity
            if (userRole === 'super_admin' || userEmail === 'ruhvi.main@gmail.com') {
              setCurrentMailbox('admin');
              setComposeFrom('admin@ruhvi.in');
              setComposeFromName('Super Admin');
              setMailboxes([
                { id: 'mbx_admin', local_part: 'admin', display_name: 'Super Admin', domain: 'ruhvi.in', email: 'admin@ruhvi.in', mailbox_type: 'personal' },
                { id: 'mbx_all', local_part: 'all', display_name: 'All Ruhvi Inboxes', domain: 'ruhvi.in', email: 'all@ruhvi.in', mailbox_type: 'shared' },
                { id: 'mbx_notifications', local_part: 'notifications', display_name: 'Notifications', domain: 'ruhvi.in', email: 'notifications@ruhvi.in', mailbox_type: 'shared' },
                { id: 'mbx_subhas', local_part: 'subhas.das', display_name: 'Subhas Das', domain: 'ruhvi.in', email: 'subhas.das@ruhvi.in', mailbox_type: 'personal' },
                { id: 'mbx_shreya', local_part: 'shreya.maity', display_name: 'Shreya Maity', domain: 'ruhvi.in', email: 'shreya.maity@ruhvi.in', mailbox_type: 'personal' },
                { id: 'mbx_support', local_part: 'support', display_name: 'Support Team', domain: 'ruhvi.in', email: 'support@ruhvi.in', mailbox_type: 'shared' },
                { id: 'mbx_orders', local_part: 'orders', display_name: 'Orders & Fulfillment', domain: 'ruhvi.in', email: 'orders@ruhvi.in', mailbox_type: 'shared' },
                { id: 'mbx_sales', local_part: 'sales', display_name: 'Sales Team', domain: 'ruhvi.in', email: 'sales@ruhvi.in', mailbox_type: 'shared' },
              ]);
            } else if (userEmail === 'subhasdas1996@gmail.com' || userRole === 'manager') {
              setCurrentMailbox('subhas.das');
              setComposeFrom('subhas.das@ruhvi.in');
              setComposeFromName('Subhas Das');
              setMailboxes([
                { id: 'mbx_subhas', local_part: 'subhas.das', display_name: 'Subhas Das', domain: 'ruhvi.in', email: 'subhas.das@ruhvi.in', mailbox_type: 'personal' },
                { id: 'mbx_all', local_part: 'all', display_name: 'All Ruhvi Inboxes', domain: 'ruhvi.in', email: 'all@ruhvi.in', mailbox_type: 'shared' },
                { id: 'mbx_notifications', local_part: 'notifications', display_name: 'Notifications', domain: 'ruhvi.in', email: 'notifications@ruhvi.in', mailbox_type: 'shared' },
                { id: 'mbx_support', local_part: 'support', display_name: 'Support Team', domain: 'ruhvi.in', email: 'support@ruhvi.in', mailbox_type: 'shared' },
                { id: 'mbx_orders', local_part: 'orders', display_name: 'Orders & Fulfillment', domain: 'ruhvi.in', email: 'orders@ruhvi.in', mailbox_type: 'shared' },
                { id: 'mbx_sales', local_part: 'sales', display_name: 'Sales Team', domain: 'ruhvi.in', email: 'sales@ruhvi.in', mailbox_type: 'shared' },
              ]);
            } else if (userEmail === 'shreyamaity26@gmail.com') {
              setCurrentMailbox('shreya.maity');
              setComposeFrom('shreya.maity@ruhvi.in');
              setComposeFromName('Shreya Maity');
              setMailboxes([
                { id: 'mbx_shreya', local_part: 'shreya.maity', display_name: 'Shreya Maity', domain: 'ruhvi.in', email: 'shreya.maity@ruhvi.in', mailbox_type: 'personal' },
                { id: 'mbx_all', local_part: 'all', display_name: 'All Ruhvi Inboxes', domain: 'ruhvi.in', email: 'all@ruhvi.in', mailbox_type: 'shared' },
                { id: 'mbx_notifications', local_part: 'notifications', display_name: 'Notifications', domain: 'ruhvi.in', email: 'notifications@ruhvi.in', mailbox_type: 'shared' },
                { id: 'mbx_orders', local_part: 'orders', display_name: 'Orders & Fulfillment', domain: 'ruhvi.in', email: 'orders@ruhvi.in', mailbox_type: 'shared' },
                { id: 'mbx_support', local_part: 'support', display_name: 'Support Team', domain: 'ruhvi.in', email: 'support@ruhvi.in', mailbox_type: 'shared' },
              ]);
            }
          }
        }
      } catch (e) {
        console.warn('[Mailbox] Staff init error:', e);
      }
    };

    initStaffMailboxes();
  }, []);

  const fetchMessages = useCallback(async (targetFolder: MailboxFolder, mailboxLocalPart: string = currentMailbox) => {
    try {
      setLoading(true);
      const headers = await getMailboxAuthHeaders(false);
      const res = await fetch(
        `${API_BASE_URL}/api/mailbox/messages?folder=${targetFolder}&mailbox=${mailboxLocalPart}`,
        { headers }
      );
      if (res.ok) {
        const data = await res.json();
        setMessages(data.messages || []);
        if (typeof data.unreadCount === 'number') {
          setUnreadCount(data.unreadCount);
        }
      } else {
        setMessages([]);
      }
    } catch (e) {
      console.warn('[Mailbox] Fetch messages error:', e);
      setMessages([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [currentMailbox]);

  useEffect(() => {
    fetchMessages(folder, currentMailbox);
  }, [folder, currentMailbox, fetchMessages]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchMessages(folder, currentMailbox);
  };

  const handleSelectMessage = async (msg: EmailMessage) => {
    setSelectedMessage(msg);
    setAiSummary(null);

    if (!msg.read) {
      setMessages(prev => prev.map(m => (m.id === msg.id ? { ...m, read: true } : m)));
      setUnreadCount(prev => Math.max(0, prev - 1));
      try {
        const headers = await getMailboxAuthHeaders(true);
        await fetch(`${API_BASE_URL}/api/mailbox/messages/${msg.id}`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ read: true }),
        });
      } catch (_) {}
    }
  };

  const handleToggleStar = async (msg: EmailMessage) => {
    const newStarred = !msg.starred;
    setMessages(prev => prev.map(m => (m.id === msg.id ? { ...m, starred: newStarred } : m)));
    if (selectedMessage?.id === msg.id) {
      setSelectedMessage(prev => (prev ? { ...prev, starred: newStarred } : null));
    }

    try {
      const headers = await getMailboxAuthHeaders(true);
      await fetch(`${API_BASE_URL}/api/mailbox/messages/${msg.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ starred: newStarred }),
      });
    } catch (_) {}
  };

  const handleAISummarize = async () => {
    if (!selectedMessage) return;
    setLoadingSummary(true);
    try {
      const headers = await getMailboxAuthHeaders(true);
      const res = await fetch(`${API_BASE_URL}/api/mailbox/ai/summary`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          subject: selectedMessage.subject,
          body: selectedMessage.bodyText || selectedMessage.snippet,
          from: selectedMessage.from.name || selectedMessage.from.email,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setAiSummary({
          summary: data.summary,
          keyPoints: data.keyPoints || [],
          actionItems: data.actionItems || [],
        });
      } else {
        Alert.alert('AI Summary', 'Could not generate summary.');
      }
    } catch (e) {
      Alert.alert('Error', 'Failed to reach AI service.');
    } finally {
      setLoadingSummary(false);
    }
  };

  const handle1ClickReply = async (tone: 'professional' | 'quick' | 'clarify') => {
    if (!selectedMessage) return;
    try {
      const headers = await getMailboxAuthHeaders(true);
      const res = await fetch(`${API_BASE_URL}/api/mailbox/ai/suggest-reply`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          subject: selectedMessage.subject,
          body: selectedMessage.bodyText || selectedMessage.snippet,
          from: selectedMessage.from.name || selectedMessage.from.email,
          tone,
        }),
      });
      const data = await res.json();
      const replyBody = data?.suggestion?.body || '';
      const replySub = selectedMessage.subject.startsWith('Re:')
        ? selectedMessage.subject
        : `Re: ${selectedMessage.subject}`;

      const defaultSender =
        mailboxes.find(m => m.local_part !== 'all' && m.local_part !== 'notifications' && m.local_part === currentMailbox) ||
        mailboxes.find(m => m.local_part !== 'all' && m.local_part !== 'notifications') ||
        mailboxes[0];

      setSelectedMessage(null);
      setComposeFrom(defaultSender?.email || 'support@ruhvi.in');
      setComposeFromName(defaultSender?.display_name || 'Ruhvi Support');
      setComposeTo(selectedMessage.from.email);
      setComposeCc('');
      setComposeBcc('');
      setShowCcBcc(false);
      setAttachments([]);
      setComposeSubject(replySub);
      setComposeBody(replyBody);
      setIsComposeVisible(true);
    } catch (_) {
      const defaultSender =
        mailboxes.find(m => m.local_part !== 'all' && m.local_part !== 'notifications' && m.local_part === currentMailbox) ||
        mailboxes.find(m => m.local_part !== 'all' && m.local_part !== 'notifications') ||
        mailboxes[0];

      setSelectedMessage(null);
      setComposeFrom(defaultSender?.email || 'support@ruhvi.in');
      setComposeFromName(defaultSender?.display_name || 'Ruhvi Support');
      setComposeTo(selectedMessage.from.email);
      setComposeCc('');
      setComposeBcc('');
      setShowCcBcc(false);
      setAttachments([]);
      setComposeSubject(`Re: ${selectedMessage.subject}`);
      setIsComposeVisible(true);
    }
  };

  const handlePickDocument = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        copyToCacheDirectory: true,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        const asset = result.assets[0];
        let base64 = '';
        try {
          base64 = await FileSystem.readAsStringAsync(asset.uri, {
            encoding: FileSystem.EncodingType.Base64,
          });
        } catch {
          const resp = await fetch(asset.uri);
          const blob = await resp.blob();
          base64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => {
              const res = reader.result as string;
              const b64 = res.split(',')[1] || res;
              resolve(b64);
            };
            reader.onerror = reject;
            reader.readAsDataURL(blob);
          });
        }

        setAttachments(prev => [
          ...prev,
          {
            filename: asset.name || `attachment_${Date.now()}`,
            contentType: asset.mimeType || 'application/octet-stream',
            size: asset.size || 0,
            base64,
          },
        ]);
      }
    } catch (err) {
      console.warn('[Mailbox] Attachment pick error:', err);
      Alert.alert('Attachment', 'Could not load the selected file.');
    }
  };

  const handleRemoveAttachment = (idx: number) => {
    setAttachments(prev => prev.filter((_, i) => i !== idx));
  };

  const handleOpenTaskModal = (msg: EmailMessage) => {
    setTaskTitle(`[Email] ${msg.subject || 'Inquiry from ' + (msg.from.name || msg.from.email)}`);
    setTaskDescription(
      `From: ${msg.from.name ? `${msg.from.name} <${msg.from.email}>` : msg.from.email}\nDate: ${new Date(msg.date).toLocaleString('en-IN')}\nSubject: ${msg.subject}\n\nSnippet:\n${msg.bodyText || msg.snippet}`
    );
    setIsTaskModalVisible(true);
  };

  const handleCreateTask = async () => {
    if (!taskTitle.trim()) {
      Alert.alert('Validation', 'Task title is required.');
      return;
    }
    setCreatingTask(true);
    try {
      const res = await fetch(`${API_BASE_URL}/api/task-manager/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: taskTitle.trim(),
          description: taskDescription.trim(),
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setIsTaskModalVisible(false);
        Alert.alert('Success', `Task ${data.task?.task_id_text || 'created'} successfully!`);
      } else {
        Alert.alert('Error', data.error || 'Failed to create task');
      }
    } catch (e) {
      Alert.alert('Error', 'Network error creating task');
    } finally {
      setCreatingTask(false);
    }
  };

  const handleAIPolishDraft = async () => {
    if (!composeBody.trim()) {
      Alert.alert('Notice', 'Type a quick draft first, then AI will polish it.');
      return;
    }
    setPolishingDraft(true);
    try {
      const headers = await getMailboxAuthHeaders(true);
      const res = await fetch(`${API_BASE_URL}/api/mailbox/ai/suggest-reply`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          subject: composeSubject,
          body: composeBody,
          tone: 'professional',
        }),
      });
      const data = await res.json();
      if (data?.suggestion?.body) {
        setComposeBody(data.suggestion.body);
      }
    } catch (_) {
      Alert.alert('Notice', 'AI polish service is busy.');
    } finally {
      setPolishingDraft(false);
    }
  };

  const activeMailboxAccount = mailboxes.find(m => m.local_part === currentMailbox) || mailboxes[0] || {
    id: 'mbx_default',
    local_part: currentMailbox,
    display_name: currentMailbox,
    email: `${currentMailbox}@ruhvi.in`,
    mailbox_type: 'personal',
  };

  const handleSendEmail = async () => {
    if (!composeTo.trim() || !composeSubject.trim() || !composeBody.trim()) {
      Alert.alert('Validation', 'Please fill in To, Subject, and Body.');
      return;
    }
    setSendingEmail(true);
    try {
      const headers = await getMailboxAuthHeaders(true);
      const res = await fetch(`${API_BASE_URL}/api/mailbox/send`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          from: composeFrom,
          fromName: composeFromName,
          to: composeTo.trim(),
          cc: composeCc.trim() || undefined,
          bcc: composeBcc.trim() || undefined,
          subject: composeSubject.trim(),
          body: composeBody.trim(),
          attachments: attachments.map(a => ({
            filename: a.filename,
            contentType: a.contentType,
            size: a.size,
            base64: a.base64,
          })),
          sentBy: {
            staffUid: userProfile?.id,
            staffName: userProfile?.full_name || 'Staff Member',
            staffEmail: userProfile?.email || 'staff@ruhvi.in',
          },
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setIsComposeVisible(false);
        setComposeTo('');
        setComposeCc('');
        setComposeBcc('');
        setShowCcBcc(false);
        setComposeSubject('');
        setComposeBody('');
        setAttachments([]);
        Alert.alert('Sent', 'Email dispatched successfully & logged in audit trail!');
        fetchMessages(folder, currentMailbox);
      } else {
        Alert.alert('Send Error', data.error || 'Failed to dispatch email');
      }
    } catch (e) {
      Alert.alert('Error', 'Network error dispatching email');
    } finally {
      setSendingEmail(false);
    }
  };

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#075E54" />
      {/* Account Info Strip & Switcher */}
      <TouchableOpacity
        style={styles.accountBar}
        onPress={() => mailboxes.length > 1 && setIsAccountPickerVisible(true)}
        activeOpacity={mailboxes.length > 1 ? 0.7 : 1}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
          <MaterialIcons name="account-circle" size={18} color="#075E54" />
          <Text style={styles.accountText}>{activeMailboxAccount.email}</Text>
          {mailboxes.length > 1 && (
            <MaterialIcons name="arrow-drop-down" size={20} color="#075E54" />
          )}
        </View>
        <Text style={styles.accountRole}>
          {activeMailboxAccount.mailbox_type === 'shared' ? 'Shared Inbox' : 'Staff Mailbox'}
        </Text>
      </TouchableOpacity>

      {/* Account Picker Modal */}
      <Modal
        visible={isAccountPickerVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setIsAccountPickerVisible(false)}
      >
        <TouchableOpacity
          style={styles.taskModalOverlay}
          activeOpacity={1}
          onPress={() => setIsAccountPickerVisible(false)}
        >
          <View style={styles.pickerModalContent}>
            <Text style={styles.pickerModalTitle}>Select Assigned Mailbox</Text>
            {mailboxes.map(mb => {
              const isSelected = mb.local_part === currentMailbox;
              return (
                <TouchableOpacity
                  key={mb.id}
                  style={[styles.pickerItem, isSelected && styles.pickerItemActive]}
                  onPress={() => {
                    setCurrentMailbox(mb.local_part);
                    setIsAccountPickerVisible(false);
                    fetchMessages(folder, mb.local_part);
                  }}
                >
                  <MaterialIcons
                    name={mb.mailbox_type === 'shared' ? 'group' : 'mail'}
                    size={20}
                    color={isSelected ? '#075E54' : '#64748B'}
                  />
                  <View style={{ flex: 1, marginLeft: 10 }}>
                    <Text style={[styles.pickerItemName, isSelected && styles.pickerItemNameActive]}>
                      {mb.display_name}
                    </Text>
                    <Text style={styles.pickerItemEmail}>{mb.email}</Text>
                  </View>
                  {isSelected && <MaterialIcons name="check" size={20} color="#075E54" />}
                </TouchableOpacity>
              );
            })}
          </View>
        </TouchableOpacity>
      </Modal>

      {/* Folder Tabs */}
      <View style={styles.folderTabs}>
        {[
          { id: 'inbox' as const, label: '📥 Inbox', badge: unreadCount },
          { id: 'sent' as const, label: '📤 Sent' },
          { id: 'starred' as const, label: '⭐ Starred' },
        ].map(tab => {
          const isActive = folder === tab.id;
          return (
            <TouchableOpacity
              key={tab.id}
              style={[styles.folderTab, isActive && styles.folderTabActive]}
              onPress={() => setFolder(tab.id)}
            >
              <Text style={[styles.folderTabText, isActive && styles.folderTabTextActive]}>
                {tab.label}
              </Text>
              {tab.id === 'inbox' && (tab.badge || 0) > 0 && (
                <View style={styles.unreadBadge}>
                  <Text style={styles.unreadBadgeText}>
                    {(tab.badge || 0) > 9 ? '9+' : tab.badge}
                  </Text>
                </View>
              )}
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Message List */}
      {loading && !refreshing ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#075E54" />
          <Text style={styles.loadingText}>Loading emails...</Text>
        </View>
      ) : messages.length === 0 ? (
        <View style={styles.centerContainer}>
          <MaterialIcons name="mail-outline" size={48} color="#CBD5E1" />
          <Text style={styles.emptyTitle}>No messages in {folder}</Text>
          <Text style={styles.emptySubtitle}>
            Emails received for {activeMailboxAccount.email} will appear here.
          </Text>
        </View>
      ) : (
        <FlatList
          data={messages}
          keyExtractor={item => item.id}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#075E54']} />
          }
          renderItem={({ item }) => {
            const isUnread = !item.read;
            const senderName = item.from.name || item.from.email || 'Sender';
            const avatarColor = getAvatarColor(item.from.email || item.id);

            return (
              <TouchableOpacity
                style={[styles.messageCard, isUnread && styles.messageCardUnread]}
                onPress={() => handleSelectMessage(item)}
                activeOpacity={0.7}
              >
                {/* Avatar */}
                <View style={[styles.avatar, { backgroundColor: avatarColor }]}>
                  <Text style={styles.avatarText}>
                    {getInitials(item.from.name, item.from.email)}
                  </Text>
                </View>

                {/* Content */}
                <View style={styles.messageContent}>
                  <View style={styles.messageHeader}>
                    <Text style={[styles.senderName, isUnread && styles.senderNameUnread]} numberOfLines={1}>
                      {senderName}
                    </Text>
                    <Text style={styles.dateText}>{formatEmailDate(item.date)}</Text>
                  </View>

                  <Text style={[styles.subjectText, isUnread && styles.subjectTextUnread]} numberOfLines={1}>
                    {item.subject || '(No Subject)'}
                  </Text>

                  <Text style={styles.snippetText} numberOfLines={2}>
                    {item.snippet || 'No text preview available'}
                  </Text>
                </View>

                {/* Star Toggle */}
                <TouchableOpacity
                  onPress={() => handleToggleStar(item)}
                  style={styles.starButton}
                >
                  <MaterialIcons
                    name={item.starred ? 'star' : 'star-outline'}
                    size={20}
                    color={item.starred ? '#D97706' : '#94A3B8'}
                  />
                </TouchableOpacity>
              </TouchableOpacity>
            );
          }}
        />
      )}

      {/* Compose FAB */}
      <TouchableOpacity
        style={styles.composeFab}
        onPress={() => {
          const defaultSender =
            mailboxes.find(m => m.local_part !== 'all' && m.local_part !== 'notifications' && m.local_part === currentMailbox) ||
            mailboxes.find(m => m.local_part !== 'all' && m.local_part !== 'notifications') ||
            mailboxes[0];
          setComposeFrom(defaultSender?.email || 'support@ruhvi.in');
          setComposeFromName(defaultSender?.display_name || 'Ruhvi Support');
          setComposeTo('');
          setComposeCc('');
          setComposeBcc('');
          setShowCcBcc(false);
          setComposeSubject('');
          setComposeBody('');
          setAttachments([]);
          setIsComposeVisible(true);
        }}
        activeOpacity={0.8}
        accessibilityLabel="Compose Email"
      >
        <MaterialIcons name="edit" size={24} color="#fff" />
      </TouchableOpacity>

      {/* Email Reader Modal */}
      <Modal
        visible={Boolean(selectedMessage)}
        animationType="slide"
        onRequestClose={() => setSelectedMessage(null)}
      >
        <StatusBar barStyle="light-content" backgroundColor="#075E54" translucent={true} />
        {selectedMessage && (
          <View style={styles.modalContainer}>
            {/* Modal Header */}
            <View style={styles.modalHeader}>
              <TouchableOpacity
                onPress={() => setSelectedMessage(null)}
                style={styles.modalCloseBtn}
                hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              >
                <MaterialIcons name="arrow-back" size={24} color="#fff" />
              </TouchableOpacity>
              <Text style={styles.modalHeaderTitle} numberOfLines={1}>
                {selectedMessage.subject || '(No Subject)'}
              </Text>
              <TouchableOpacity
                onPress={() => handleToggleStar(selectedMessage)}
                style={{ padding: 4 }}
                hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              >
                <MaterialIcons
                  name={selectedMessage.starred ? 'star' : 'star-outline'}
                  size={24}
                  color={selectedMessage.starred ? '#FBBF24' : '#fff'}
                />
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.readerScroll}>
              {/* Meta Card */}
              <View style={styles.readerMetaCard}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View style={[styles.avatarSmall, { backgroundColor: getAvatarColor(selectedMessage.from.email) }]}>
                    <Text style={styles.avatarTextSmall}>
                      {getInitials(selectedMessage.from.name, selectedMessage.from.email)}
                    </Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.readerSenderName}>
                      {selectedMessage.from.name || selectedMessage.from.email}
                    </Text>
                    <Text style={styles.readerSenderEmail}>&lt;{selectedMessage.from.email}&gt;</Text>
                  </View>
                </View>

                {/* Audit: Sent By Info */}
                {selectedMessage.sentBy && (
                  <View style={styles.sentByAuditBanner}>
                    <MaterialIcons name="verified-user" size={15} color="#075E54" />
                    <Text style={styles.sentByAuditText}>
                      Sent by <Text style={{ fontWeight: '700' }}>{selectedMessage.sentBy.staffName || selectedMessage.sentBy.staffEmail}</Text> ({selectedMessage.sentBy.staffEmail})
                    </Text>
                  </View>
                )}

                <View style={{ marginTop: 8, flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Text style={styles.readerDate}>
                    {new Date(selectedMessage.date).toLocaleString('en-IN')}
                  </Text>
                  <Text style={styles.readerTo}>
                    To: {selectedMessage.to.map(t => t.email).join(', ') || 'undisclosed'}
                  </Text>
                </View>

                {selectedMessage.cc && selectedMessage.cc.length > 0 && (
                  <View style={{ marginTop: 4 }}>
                    <Text style={styles.readerCc}>
                      Cc: {selectedMessage.cc.map(t => t.name ? `${t.name} <${t.email}>` : t.email).join(', ')}
                    </Text>
                  </View>
                )}
              </View>

              {/* Action Bar (AI Summary & Convert to Task) */}
              <View style={styles.readerActionRow}>
                <TouchableOpacity
                  style={styles.actionBtnAi}
                  onPress={handleAISummarize}
                  disabled={loadingSummary}
                >
                  {loadingSummary ? (
                    <ActivityIndicator size="small" color="#7C3AED" />
                  ) : (
                    <>
                      <MaterialIcons name="auto-awesome" size={16} color="#7C3AED" />
                      <Text style={styles.actionBtnAiText}>✨ AI Summary</Text>
                    </>
                  )}
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.actionBtnTask}
                  onPress={() => handleOpenTaskModal(selectedMessage)}
                >
                  <MaterialIcons name="assignment" size={16} color="#075E54" />
                  <Text style={styles.actionBtnTaskText}>📌 Convert to Task</Text>
                </TouchableOpacity>
              </View>

              {/* AI Summary View */}
              {aiSummary && (
                <View style={styles.aiSummaryCard}>
                  <Text style={styles.aiSummaryTitle}>📌 Executive Summary</Text>
                  <Text style={styles.aiSummaryText}>{aiSummary.summary}</Text>

                  {aiSummary.keyPoints.length > 0 && (
                    <View style={{ marginTop: 6 }}>
                      <Text style={styles.aiSummarySub}>Key Takeaways:</Text>
                      {aiSummary.keyPoints.map((pt, i) => (
                        <Text key={i} style={styles.aiSummaryBullet}>• {pt}</Text>
                      ))}
                    </View>
                  )}

                  {aiSummary.actionItems.length > 0 && (
                    <View style={styles.aiActionBox}>
                      <Text style={styles.aiActionText}>⚠️ Action: {aiSummary.actionItems.join(' | ')}</Text>
                    </View>
                  )}
                </View>
              )}

              {/* Body Content */}
              <View style={styles.readerBodyCard}>
                <Text style={styles.readerBodyText}>
                  {selectedMessage.bodyText || selectedMessage.snippet || '(No message body)'}
                </Text>
              </View>

              {/* 1-Click AI Reply Section */}
              <View style={styles.oneClickReplySection}>
                <Text style={styles.oneClickReplyLabel}>⚡ 1-Click AI Reply:</Text>
                <View style={styles.oneClickButtonsRow}>
                  <TouchableOpacity
                    style={styles.oneClickBtn}
                    onPress={() => handle1ClickReply('professional')}
                  >
                    <Text style={styles.oneClickBtnText}>🤝 Professional</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.oneClickBtn}
                    onPress={() => handle1ClickReply('quick')}
                  >
                    <Text style={styles.oneClickBtnText}>⚡ Quick Ack</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.oneClickBtn}
                    onPress={() => handle1ClickReply('clarify')}
                  >
                    <Text style={styles.oneClickBtnText}>❓ Request Info</Text>
                  </TouchableOpacity>
                </View>
              </View>

              <View style={{ height: 40 }} />
            </ScrollView>
          </View>
        )}
      </Modal>

      {/* Compose Email Modal */}
      <Modal
        visible={isComposeVisible}
        animationType="slide"
        onRequestClose={() => setIsComposeVisible(false)}
      >
        <StatusBar barStyle="light-content" backgroundColor="#075E54" translucent={true} />
        <KeyboardAvoidingView
          style={styles.modalContainer}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.modalHeader}>
            <TouchableOpacity
              onPress={() => setIsComposeVisible(false)}
              style={styles.modalCloseBtn}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            >
              <MaterialIcons name="close" size={24} color="#fff" />
            </TouchableOpacity>
            <Text style={styles.modalHeaderTitle}>Compose Email</Text>
            <TouchableOpacity
              onPress={handleSendEmail}
              disabled={sendingEmail}
              style={{ padding: 4 }}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            >
              {sendingEmail ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <MaterialIcons name="send" size={22} color="#fff" />
              )}
            </TouchableOpacity>
          </View>

          <ScrollView style={styles.composeForm} keyboardShouldPersistTaps="handled">
            {/* From Row with Selector */}
            <View style={styles.inputRow}>
              <Text style={styles.inputLabel}>From:</Text>
              <TouchableOpacity
                style={styles.fromPickerSelector}
                onPress={() => setIsFromPickerVisible(true)}
                activeOpacity={0.7}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.fromPickerSelectedName}>{composeFromName}</Text>
                  <Text style={styles.fromPickerSelectedEmail}>{composeFrom}</Text>
                </View>
                <MaterialIcons name="arrow-drop-down" size={24} color="#075E54" />
              </TouchableOpacity>
            </View>

            {/* To Row with CC/BCC Toggle Button */}
            <View style={styles.inputRow}>
              <Text style={styles.inputLabel}>To:</Text>
              <TextInput
                style={[styles.inputField, { flex: 1 }]}
                value={composeTo}
                onChangeText={setComposeTo}
                placeholder="recipient@example.com"
                keyboardType="email-address"
                autoCapitalize="none"
              />
              <TouchableOpacity
                style={[styles.ccBccToggleBtn, showCcBcc && styles.ccBccToggleBtnActive]}
                onPress={() => setShowCcBcc(!showCcBcc)}
              >
                <Text style={[styles.ccBccToggleText, showCcBcc && styles.ccBccToggleTextActive]}>
                  Cc/Bcc
                </Text>
              </TouchableOpacity>
            </View>

            {/* Expandable CC & BCC Fields */}
            {showCcBcc && (
              <>
                <View style={styles.inputRow}>
                  <Text style={styles.inputLabel}>Cc:</Text>
                  <TextInput
                    style={styles.inputField}
                    value={composeCc}
                    onChangeText={setComposeCc}
                    placeholder="cc@example.com, team@example.com"
                    keyboardType="email-address"
                    autoCapitalize="none"
                  />
                </View>
                <View style={styles.inputRow}>
                  <Text style={styles.inputLabel}>Bcc:</Text>
                  <TextInput
                    style={styles.inputField}
                    value={composeBcc}
                    onChangeText={setComposeBcc}
                    placeholder="bcc@example.com"
                    keyboardType="email-address"
                    autoCapitalize="none"
                  />
                </View>
              </>
            )}

            {/* Subject */}
            <View style={styles.inputRow}>
              <Text style={styles.inputLabel}>Subject:</Text>
              <TextInput
                style={styles.inputField}
                value={composeSubject}
                onChangeText={setComposeSubject}
                placeholder="Email subject"
              />
            </View>

            {/* Attachments Section */}
            <View style={styles.attachmentSection}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={styles.inputLabel}>Files ({attachments.length}):</Text>
                <TouchableOpacity style={styles.attachBtn} onPress={handlePickDocument} activeOpacity={0.7}>
                  <MaterialIcons name="attach-file" size={16} color="#075E54" />
                  <Text style={styles.attachBtnText}>Attach File</Text>
                </TouchableOpacity>
              </View>

              {attachments.length > 0 && (
                <View style={styles.attachmentList}>
                  {attachments.map((file, idx) => (
                    <View key={idx} style={styles.attachmentChip}>
                      <MaterialIcons name="insert-drive-file" size={16} color="#475569" />
                      <Text style={styles.attachmentChipText} numberOfLines={1}>
                        {file.filename} ({formatBytes(file.size)})
                      </Text>
                      <TouchableOpacity onPress={() => handleRemoveAttachment(idx)} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}>
                        <MaterialIcons name="close" size={16} color="#DC2626" />
                      </TouchableOpacity>
                    </View>
                  ))}
                </View>
              )}
            </View>

            <View style={{ marginTop: 12 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <Text style={styles.inputLabel}>Message:</Text>
                <TouchableOpacity
                  style={styles.aiPolishBtn}
                  onPress={handleAIPolishDraft}
                  disabled={polishingDraft}
                >
                  {polishingDraft ? (
                    <ActivityIndicator size="small" color="#7C3AED" />
                  ) : (
                    <>
                      <MaterialIcons name="auto-awesome" size={14} color="#7C3AED" />
                      <Text style={styles.aiPolishText}>✨ AI Polish</Text>
                    </>
                  )}
                </TouchableOpacity>
              </View>

              <TextInput
                style={styles.bodyInput}
                value={composeBody}
                onChangeText={setComposeBody}
                placeholder="Write your email here..."
                multiline
                numberOfLines={10}
                textAlignVertical="top"
              />
            </View>
            <View style={{ height: 20 }} />
          </ScrollView>

          {/* Bottom Send Button Action Bar */}
          <View style={styles.composeBottomBar}>
            <TouchableOpacity
              style={[styles.bottomSendBtn, sendingEmail && styles.bottomSendBtnDisabled]}
              onPress={handleSendEmail}
              disabled={sendingEmail}
              activeOpacity={0.8}
            >
              {sendingEmail ? (
                <>
                  <ActivityIndicator size="small" color="#fff" />
                  <Text style={styles.bottomSendBtnText}>Sending Email...</Text>
                </>
              ) : (
                <>
                  <MaterialIcons name="send" size={20} color="#fff" />
                  <Text style={styles.bottomSendBtnText}>Send Email</Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* From Sender Picker Modal */}
      <Modal
        visible={isFromPickerVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setIsFromPickerVisible(false)}
      >
        <TouchableOpacity
          style={styles.taskModalOverlay}
          activeOpacity={1}
          onPress={() => setIsFromPickerVisible(false)}
        >
          <View style={styles.fromPickerCard}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <Text style={styles.fromPickerTitle}>Select Sender Email</Text>
              <TouchableOpacity onPress={() => setIsFromPickerVisible(false)}>
                <MaterialIcons name="close" size={20} color="#64748B" />
              </TouchableOpacity>
            </View>
            <ScrollView style={{ maxHeight: 300 }}>
              {mailboxes
                .filter(m => m.local_part !== 'all' && m.local_part !== 'notifications')
                .map(mbx => {
                  const isSelected = composeFrom === mbx.email;
                  return (
                    <TouchableOpacity
                      key={mbx.id}
                      style={[styles.fromPickerItem, isSelected && styles.fromPickerItemSelected]}
                      onPress={() => {
                        setComposeFrom(mbx.email);
                        setComposeFromName(mbx.display_name);
                        setIsFromPickerVisible(false);
                      }}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.fromPickerItemName, isSelected && { color: '#075E54', fontWeight: 'bold' }]}>
                          {mbx.display_name}
                        </Text>
                        <Text style={styles.fromPickerItemEmail}>{mbx.email}</Text>
                      </View>
                      {isSelected && <MaterialIcons name="check-circle" size={20} color="#075E54" />}
                    </TouchableOpacity>
                  );
                })}
            </ScrollView>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* Convert to Task Modal */}
      <Modal
        visible={isTaskModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setIsTaskModalVisible(false)}
      >
        <View style={styles.taskModalOverlay}>
          <View style={styles.taskModalCard}>
            <View style={styles.taskModalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <MaterialIcons name="assignment" size={20} color="#075E54" />
                <Text style={styles.taskModalTitle}>Create Task</Text>
              </View>
              <TouchableOpacity onPress={() => setIsTaskModalVisible(false)}>
                <MaterialIcons name="close" size={20} color="#666" />
              </TouchableOpacity>
            </View>

            <View style={{ padding: 14 }}>
              <Text style={styles.taskFieldLabel}>Title *</Text>
              <TextInput
                style={styles.taskInputField}
                value={taskTitle}
                onChangeText={setTaskTitle}
                placeholder="Task title"
              />

              <Text style={[styles.taskFieldLabel, { marginTop: 10 }]}>Notes / Context</Text>
              <TextInput
                style={[styles.taskInputField, { height: 90 }]}
                value={taskDescription}
                onChangeText={setTaskDescription}
                multiline
                numberOfLines={4}
                textAlignVertical="top"
              />

              <View style={styles.taskModalActions}>
                <TouchableOpacity
                  style={styles.taskCancelBtn}
                  onPress={() => setIsTaskModalVisible(false)}
                >
                  <Text style={styles.taskCancelText}>Cancel</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.taskSubmitBtn}
                  onPress={handleCreateTask}
                  disabled={creatingTask}
                >
                  {creatingTask ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <Text style={styles.taskSubmitText}>Save Task</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  accountBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#E6F4EA',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#CEEAD6',
  },
  accountText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#075E54',
  },
  accountRole: {
    fontSize: 10,
    fontWeight: '600',
    color: '#137333',
    backgroundColor: '#CEEAD6',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 8,
  },
  folderTabs: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    gap: 8,
  },
  folderTab: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
    gap: 6,
  },
  folderTabActive: {
    backgroundColor: '#075E54',
  },
  folderTabText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748B',
  },
  folderTabTextActive: {
    color: '#fff',
  },
  unreadBadge: {
    backgroundColor: '#25D366',
    borderRadius: 10,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  unreadBadgeText: {
    fontSize: 9,
    fontWeight: '700',
    color: '#075E54',
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  loadingText: {
    marginTop: 10,
    fontSize: 13,
    color: '#64748B',
  },
  emptyTitle: {
    marginTop: 12,
    fontSize: 15,
    fontWeight: '700',
    color: '#475569',
    textTransform: 'capitalize',
  },
  emptySubtitle: {
    marginTop: 4,
    fontSize: 12,
    color: '#94A3B8',
    textAlign: 'center',
  },
  messageCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#fff',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  messageCardUnread: {
    backgroundColor: '#F0FDF4',
  },
  avatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  avatarText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#fff',
  },
  messageContent: {
    flex: 1,
  },
  messageHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 2,
  },
  senderName: {
    fontSize: 13,
    fontWeight: '500',
    color: '#334155',
    flex: 1,
  },
  senderNameUnread: {
    fontWeight: '700',
    color: '#0F172A',
  },
  dateText: {
    fontSize: 11,
    color: '#94A3B8',
    marginLeft: 6,
  },
  subjectText: {
    fontSize: 13,
    color: '#64748B',
    marginBottom: 2,
  },
  subjectTextUnread: {
    fontWeight: '700',
    color: '#0F172A',
  },
  snippetText: {
    fontSize: 12,
    color: '#94A3B8',
    lineHeight: 16,
  },
  starButton: {
    padding: 4,
    marginLeft: 6,
  },
  composeFab: {
    position: 'absolute',
    right: 20,
    bottom: 24,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#075E54',
    justifyContent: 'center',
    alignItems: 'center',
    elevation: 6,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowOffset: { width: 0, height: 3 },
    shadowRadius: 5,
  },
  modalContainer: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#075E54',
    paddingHorizontal: 16,
    paddingTop: STATUSBAR_HEIGHT + 12,
    paddingBottom: 14,
    elevation: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 3,
  },
  composeBottomBar: {
    backgroundColor: '#fff',
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 24 : 16,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -2 },
    shadowOpacity: 0.06,
    shadowRadius: 4,
    elevation: 8,
  },
  bottomSendBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#075E54',
    paddingVertical: 14,
    borderRadius: 12,
    elevation: 3,
    shadowColor: '#075E54',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
  },
  bottomSendBtnDisabled: {
    backgroundColor: '#94A3B8',
  },
  bottomSendBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#fff',
    letterSpacing: 0.3,
  },
  modalCloseBtn: {
    padding: 4,
  },
  modalHeaderTitle: {
    flex: 1,
    fontSize: 16,
    fontWeight: '700',
    color: '#fff',
    marginHorizontal: 12,
  },
  readerScroll: {
    flex: 1,
    padding: 16,
  },
  readerMetaCard: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 12,
  },
  avatarSmall: {
    width: 34,
    height: 34,
    borderRadius: 17,
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatarTextSmall: {
    fontSize: 12,
    fontWeight: '700',
    color: '#fff',
  },
  readerSenderName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  readerSenderEmail: {
    fontSize: 11,
    color: '#64748B',
  },
  readerDate: {
    fontSize: 11,
    color: '#94A3B8',
  },
  readerTo: {
    fontSize: 11,
    color: '#94A3B8',
  },
  readerActionRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 12,
  },
  actionBtnAi: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#F3E8FF',
    borderWidth: 1,
    borderColor: '#E9D5FF',
    paddingVertical: 10,
    borderRadius: 10,
  },
  actionBtnAiText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#7C3AED',
  },
  actionBtnTask: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#E6F4EA',
    borderWidth: 1,
    borderColor: '#CEEAD6',
    paddingVertical: 10,
    borderRadius: 10,
  },
  actionBtnTaskText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#075E54',
  },
  aiSummaryCard: {
    backgroundColor: '#FAF5FF',
    borderWidth: 1,
    borderColor: '#E9D5FF',
    borderRadius: 12,
    padding: 14,
    marginBottom: 12,
  },
  aiSummaryTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#6B21A8',
    marginBottom: 4,
  },
  aiSummaryText: {
    fontSize: 12,
    color: '#3B0764',
    lineHeight: 18,
  },
  aiSummarySub: {
    fontSize: 11,
    fontWeight: '700',
    color: '#7E22CE',
    marginTop: 4,
    marginBottom: 2,
  },
  aiSummaryBullet: {
    fontSize: 11,
    color: '#4A044E',
    lineHeight: 16,
  },
  aiActionBox: {
    marginTop: 8,
    backgroundColor: '#FEF3C7',
    padding: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  aiActionText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#92400E',
  },
  readerBodyCard: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    minHeight: 150,
    marginBottom: 16,
  },
  readerBodyText: {
    fontSize: 13,
    color: '#1E293B',
    lineHeight: 20,
  },
  oneClickReplySection: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  oneClickReplyLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#475569',
    marginBottom: 8,
  },
  oneClickButtonsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  oneClickBtn: {
    flex: 1,
    paddingVertical: 8,
    backgroundColor: '#F1F5F9',
    borderRadius: 8,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  oneClickBtnText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#334155',
  },
  composeForm: {
    flex: 1,
    padding: 16,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    paddingVertical: 10,
  },
  inputLabel: {
    width: 60,
    fontSize: 13,
    fontWeight: '600',
    color: '#64748B',
  },
  fromBadge: {
    fontSize: 13,
    fontWeight: '700',
    color: '#075E54',
  },
  fromPickerSelector: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F0FDF4',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  fromPickerSelectedName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#075E54',
  },
  fromPickerSelectedEmail: {
    fontSize: 11,
    color: '#166534',
    marginTop: 1,
  },
  ccBccToggleBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    backgroundColor: '#F1F5F9',
    marginLeft: 6,
  },
  ccBccToggleBtnActive: {
    backgroundColor: '#E6F4EA',
  },
  ccBccToggleText: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '600',
  },
  ccBccToggleTextActive: {
    color: '#075E54',
    fontWeight: '700',
  },
  attachmentSection: {
    marginTop: 10,
    marginBottom: 4,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  attachBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    backgroundColor: '#E6F4EA',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CEEAD6',
  },
  attachBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#075E54',
  },
  attachmentList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 8,
  },
  attachmentChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    maxWidth: '90%',
  },
  attachmentChipText: {
    fontSize: 11,
    color: '#334155',
    fontWeight: '500',
    maxWidth: 200,
  },
  fromPickerCard: {
    width: '88%',
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 18,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 10,
    elevation: 8,
  },
  fromPickerTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
  },
  fromPickerItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  fromPickerItemSelected: {
    backgroundColor: '#E6F4EA',
  },
  fromPickerItemName: {
    fontSize: 13,
    fontWeight: '600',
    color: '#1E293B',
  },
  fromPickerItemEmail: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  sentByAuditBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    marginTop: 8,
  },
  sentByAuditText: {
    fontSize: 11,
    color: '#065F46',
  },
  readerCc: {
    fontSize: 11,
    color: '#64748B',
  },
  inputField: {
    flex: 1,
    fontSize: 13,
    color: '#0F172A',
    paddingVertical: 2,
  },
  aiPolishBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#F3E8FF',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E9D5FF',
  },
  aiPolishText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#7C3AED',
  },
  bodyInput: {
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    padding: 12,
    fontSize: 13,
    color: '#0F172A',
    minHeight: 180,
  },
  taskModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  taskModalCard: {
    width: '100%',
    backgroundColor: '#fff',
    borderRadius: 16,
    overflow: 'hidden',
  },
  taskModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
  },
  taskModalTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  taskFieldLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
    marginBottom: 4,
  },
  taskInputField: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 12,
    color: '#0F172A',
    backgroundColor: '#F8FAFC',
  },
  taskModalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 14,
  },
  taskCancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  taskCancelText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748B',
  },
  taskSubmitBtn: {
    backgroundColor: '#075E54',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
  },
  taskSubmitText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#fff',
  },
  pickerModalContent: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 16,
    width: '85%',
    maxWidth: 340,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
    elevation: 8,
  },
  pickerModalTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 12,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  pickerItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 8,
    marginBottom: 4,
  },
  pickerItemActive: {
    backgroundColor: '#F0FDF4',
  },
  pickerItemName: {
    fontSize: 13,
    fontWeight: '600',
    color: '#1E293B',
  },
  pickerItemNameActive: {
    color: '#075E54',
  },
  pickerItemEmail: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 1,
  },
});

