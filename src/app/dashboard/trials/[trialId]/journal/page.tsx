'use client';

import { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { getSupabaseBrowser } from '@/lib/supabaseBrowser';
import { fetchAllPages } from '@/lib/supabasePagination';
import { isWaitlistedSelection, isWithdrawnSelection } from '@/lib/selectionStatus';
import { exportJournalExcel, exportJournalPdf } from '@/lib/journalExport';
import { hasCompleteEntrySnapshot, journalPaymentDate } from '@/lib/journalDetailRules';
import { dedupeSelectionDeletionAudits } from '@/lib/journalActivityDedup';
import {
  ArrowLeft,
  Calendar,
  DollarSign,
  FileEdit,
  UserPlus,
  RefreshCw,
  Trash2,
  AlertCircle,
  Filter,
  Download,
  Settings,
  X,
} from 'lucide-react';

interface JournalEntry {
  id: string;
  timestamp: string;
  type:
    | 'entry_created'
    | 'entry_deleted'
    | 'entry_modified'
    | 'payment_received'
    | 'refund_processed'
    | 'entry_withdrawn'
    | 'fees_waived'
    | 'fees_unwaived'
    | 'selection_modified'
    | 'dog_substituted'
    | 'waitlist_promoted'
    | 'capacity_changed'
    | 'round_configuration_changed'
    | 'entry_status_changed'
    | 'entry_type_changed'
    | 'entry_confirmed'
    | 'entry_waitlisted'
    | 'live_event_entry_added'
    | 'live_event_selection_added'
    | 'selection_waitlisted'
    | 'entry_edited'
    | 'running_order_changed'
    | 'score_recorded'
    | 'score_corrected';
  handler_name: string;
  dog_call_name: string;
  cwags_number: string;
  description: string;
  amount?: number;
  payment_method?: string;
  payment_received_by?: string;
  recorded_by?: string;
  notes?: string;
  changed_fields?: string[];
  entry_id?: string;
  snapshot?: any; // Store the snapshot data for modal display
}

export default function TrialJournalPage() {
  const params = useParams();
  const router = useRouter();
  const trialId = params.trialId as string;
  const supabase = getSupabaseBrowser();

  const [trial, setTrial] = useState<any>(null);
  const [journalEntries, setJournalEntries] = useState<JournalEntry[]>([]);
  const [filteredEntries, setFilteredEntries] = useState<JournalEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<'pdf' | 'xlsx' | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  // Filter states
  const [searchTerm, setSearchTerm] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [dateRange, setDateRange] = useState<'all' | 'today' | 'week' | 'month'>('all');

  // Details modal state
  const [selectedEntry, setSelectedEntry] = useState<JournalEntry | null>(null);
  const [entryDetails, setEntryDetails] = useState<any>(null);
  const [loadingDetails, setLoadingDetails] = useState(false);

  useEffect(() => {
    loadJournalData();
  }, [trialId]);

  useEffect(() => {
    filterJournalEntries();
  }, [journalEntries, searchTerm, typeFilter, dateRange]);

  // Add this helper function near the top with other functions (after imports, around line 30)
  const formatDateWithDay = (dateString: string) => {
    if (!dateString) return '';

    // Parse date manually to avoid timezone issues
    const [year, month, day] = dateString.split('-').map(Number);
    const date = new Date(year, month - 1, day, 12, 0, 0); // Noon to avoid timezone shift

    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  };

  const loadJournalData = async () => {
    try {
      setLoading(true);
      setError(null);

      // Load trial info
      const { data: trialData, error: trialError } = await supabase
        .from('trials')
        .select('*')
        .eq('id', trialId)
        .single();

      if (trialError) throw trialError;
      setTrial(trialData);

      const entries: JournalEntry[] = [];

      // ✅ PART 1: Load entry submissions and modifications from trial_activity_log
      const activityData = await fetchAllPages<any>((from, to) =>
        supabase
          .from('trial_activity_log')
          .select('*')
          .eq('trial_id', trialId)
          .in('activity_type', [
            'entry_submitted',
            'entry_deleted',
            'entry_modified',
            'fees_waived',
            'fees_unwaived',
            'dog_substituted',
            'waitlist_promoted',
            'capacity_changed',
            'round_configuration_changed',
            'entry_status_changed',
            'entry_type_changed',
            'entry_confirmed',
            'entry_waitlisted',
            'live_event_entry_added',
            'live_event_selection_added',
            'selection_waitlisted',
            'entry_edited',
            'running_order_changed',
            'score_corrected',
            'payment_received',
            'refund_processed',
          ])
          .order('created_at', { ascending: false })
          .range(from, to)
      );

      // Process activity log entries with snapshots
      dedupeSelectionDeletionAudits(activityData || []).forEach((activity: any) => {
        const snapshot = activity.snapshot_data || {};

        if (activity.activity_type === 'entry_submitted') {
          const submittedRounds = (snapshot.classes || [])
            .map((selection: any) => {
              const day = selection.day_number ? `, Day ${selection.day_number}` : '';
              const type = String(selection.entry_type || 'regular').toUpperCase();
              return `${selection.name || 'Unknown class'} (Round ${selection.round || 1}${day}, ${type})`;
            })
            .join('; ');
          entries.push({
            id: activity.id,
            timestamp: activity.created_at,
            type: 'entry_created',
            handler_name: snapshot.handler_name || activity.user_name || 'Unknown',
            dog_call_name: snapshot.dog_call_name || 'Unknown',
            cwags_number: snapshot.cwags_number || 'Unknown',
            description: `Entry submitted for ${snapshot.dog_call_name} with ${snapshot.class_count || 0} class${(snapshot.class_count || 0) !== 1 ? 'es' : ''}${submittedRounds ? `\nRounds: ${submittedRounds}` : ''}`,
            amount: snapshot.total_fee || 0,
            entry_id: activity.entry_id,
            snapshot: snapshot, // Store snapshot for modal
          });
        } else if (activity.activity_type === 'entry_deleted') {
          const deletedEntries = Array.isArray(snapshot.entries) ? snapshot.entries : [];
          const deletedEntry = deletedEntries[0] || {};
          const deletedCount = Number(snapshot.entry_count || deletedEntries.length || 1);
          const totalFee = deletedEntries.reduce(
            (sum: number, item: any) => sum + Number(item.total_fee || 0),
            0
          );

          entries.push({
            id: activity.id,
            timestamp: activity.created_at,
            type: 'entry_deleted',
            handler_name: deletedEntry.handler_name || 'Unknown',
            dog_call_name: deletedEntry.dog_call_name || 'Unknown',
            cwags_number: deletedEntry.cwags_number || 'Unknown',
            description: `${deletedEntry.dog_call_name || 'Entry'} was permanently deleted by ${activity.user_name || 'Unknown user'}${deletedCount > 1 ? ` (${deletedCount} linked entry records)` : ''}`,
            amount: totalFee,
            snapshot: {
              ...deletedEntry,
              classes: snapshot.selections || [],
              deletion_snapshot: snapshot,
              deleted_by: activity.user_name || 'Unknown user',
              deleted_entry_count: deletedCount,
            },
          });
        } else if (activity.activity_type === 'entry_modified') {
          const snapshot = activity.snapshot_data || {};

          // Calculate added/removed classes from before/after arrays
          // This works even if change.added_classes/removed_classes are missing
          const beforeClasses = snapshot.before?.classes || [];
          const afterClasses = snapshot.after?.classes || [];

          // Create unique keys for comparison
          const makeClassKey = (c: any) => {
            const name = c.name || 'Unknown';
            const round = c.round || 1;
            const day = c.day_number || 'TBD';
            return `${name}-R${round}-D${day}`;
          };

          const beforeKeys = new Set(beforeClasses.map(makeClassKey));
          const afterKeys = new Set(afterClasses.map(makeClassKey));

          // Calculate added classes with day info
          const addedClasses = afterClasses
            .filter((c: any) => !beforeKeys.has(makeClassKey(c)))
            .map((c: any) => {
              const dayInfo = c.day_number ? `, Day ${c.day_number}` : '';
              return `${c.name} (Round ${c.round}${dayInfo})`;
            });

          // Calculate removed classes with day info
          const removedClasses = beforeClasses
            .filter((c: any) => !afterKeys.has(makeClassKey(c)))
            .map((c: any) => {
              const dayInfo = c.day_number ? `, Day ${c.day_number}` : '';
              return `${c.name} (Round ${c.round}${dayInfo})`;
            });

          // Build description
          const changes: string[] = [];

          if (addedClasses.length > 0) {
            changes.push(`➕ Added: ${addedClasses.join(', ')}`);
          }

          if (removedClasses.length > 0) {
            changes.push(`➖ Removed: ${removedClasses.join(', ')}`);
          }

          const classCountBefore = snapshot.before?.class_count || 0;
          const classCountAfter = snapshot.after?.class_count || 0;
          const feeBefore = snapshot.before?.total_fee || 0;
          const feeAfter = snapshot.after?.total_fee || 0;

          entries.push({
            id: activity.id,
            timestamp: activity.created_at,
            type: 'entry_modified',
            handler_name: snapshot.handler_name || activity.user_name || 'Unknown',
            dog_call_name: snapshot.dog_call_name || 'Unknown',
            cwags_number: snapshot.cwags_number || 'Unknown',
            description: `Modified entry for ${snapshot.dog_call_name}\n${changes.join('\n')}\nClasses: ${classCountBefore} → ${classCountAfter}\nFee: $${feeBefore} → $${feeAfter}`,
            amount: feeAfter,
            entry_id: activity.entry_id,
            snapshot: snapshot,
          });
        } else if (
          activity.activity_type === 'payment_received' ||
          activity.activity_type === 'refund_processed'
        ) {
          const isRefund = activity.activity_type === 'refund_processed';
          entries.push({
            id: activity.id,
            timestamp: activity.created_at,
            type: isRefund ? 'refund_processed' : 'payment_received',
            handler_name: snapshot.handler_name || 'Unknown',
            dog_call_name: snapshot.dog_call_name || 'Unknown',
            cwags_number: snapshot.cwags_number || 'Unknown',
            description: isRefund
              ? `Refund issued: ${formatCurrency(Math.abs(Number(snapshot.amount || 0)))}`
              : `Payment received: ${formatCurrency(Number(snapshot.amount || 0))}`,
            amount: Number(snapshot.amount || 0),
            payment_method: snapshot.payment_method,
            payment_received_by: snapshot.payment_received_by,
            recorded_by: activity.user_name || 'Administrator',
            notes: snapshot.notes,
            entry_id: activity.entry_id,
            snapshot,
          });
        } else if (activity.activity_type === 'entry_status_changed') {
          entries.push({
            id: activity.id,
            timestamp: activity.created_at,
            type: 'entry_status_changed',
            handler_name: snapshot.handler_name || activity.user_name || 'Unknown',
            dog_call_name: snapshot.dog_call_name || 'Unknown',
            cwags_number: snapshot.cwags_number || 'Unknown',
            description: `Entry status changed from ${snapshot.previous_status || 'unknown'} to ${snapshot.resulting_status || snapshot.requested_status}`,
            amount: snapshot.total_fee || 0,
            entry_id: activity.entry_id,
            snapshot,
          });
        } else if (activity.activity_type === 'entry_type_changed') {
          const before = String(snapshot.before || 'regular').toUpperCase();
          const after = String(snapshot.after || 'regular').toUpperCase();
          const fee = Number(snapshot.fee || 0);
          entries.push({
            id: activity.id,
            timestamp: activity.created_at,
            type: 'entry_type_changed',
            handler_name: snapshot.handler_name || activity.user_name || 'Unknown',
            dog_call_name: snapshot.dog_call_name || 'Unknown',
            cwags_number: snapshot.cwags_number || '',
            description: `Entry type changed from ${before} to ${after}${fee ? `; new run fee: ${formatCurrency(fee)}` : ''} by ${activity.user_name || 'Unknown user'}`,
            amount: fee,
            entry_id: activity.entry_id,
            snapshot,
          });
        } else if (activity.activity_type === 'waitlist_promoted') {
          const capacityNote = snapshot.capacity_increased
            ? `; capacity increased ${snapshot.capacity_before} → ${snapshot.capacity_after}`
            : '';
          entries.push({
            id: activity.id,
            timestamp: activity.created_at,
            type: 'waitlist_promoted',
            handler_name: snapshot.handler_name || activity.user_name || 'Unknown',
            dog_call_name: snapshot.dog_call_name || 'Unknown',
            cwags_number: snapshot.cwags_number || 'Unknown',
            description: `Promoted ${snapshot.dog_call_name || 'selection'} into ${snapshot.class_name || 'class'}, Round ${snapshot.round || 1}, Position ${snapshot.running_position}${capacityNote}`,
            amount: snapshot.fee_added || 0,
            entry_id: activity.entry_id,
            snapshot,
          });
        } else if (activity.activity_type === 'capacity_changed') {
          entries.push({
            id: activity.id,
            timestamp: activity.created_at,
            type: 'capacity_changed',
            handler_name: activity.user_name || 'Administrator',
            dog_call_name: snapshot.class_name || 'Round capacity',
            cwags_number: `Round ${snapshot.round_number || 1}`,
            description: `Capacity changed for ${snapshot.class_name || 'class'}, Round ${snapshot.round_number || 1}: ${snapshot.capacity_before} → ${snapshot.capacity_after}. Active: ${snapshot.active_entries}; waitlisted: ${snapshot.waitlisted_entries}.`,
            snapshot,
          });
        } else if (activity.activity_type === 'round_configuration_changed') {
          const beforeRounds = (snapshot.before || []).map((round: any) =>
            `${round.is_reset ? 'Reset ' : ''}${round.round_number} (${round.judge_name || 'TBA'})`
          ).join(', ') || 'none';
          const afterRounds = (snapshot.after || []).map((round: any) =>
            `${round.is_reset ? 'Reset ' : ''}${round.round_number} (${round.judge_name || 'TBA'})`
          ).join(', ') || 'none';
          entries.push({
            id: activity.id,
            timestamp: activity.created_at,
            type: 'round_configuration_changed',
            handler_name: activity.user_name || 'Trial secretary',
            dog_call_name: snapshot.class_name || 'Class rounds',
            cwags_number: snapshot.day_number ? `Day ${snapshot.day_number}` : '',
            description: `Round setup changed for ${snapshot.class_name || 'class'}${snapshot.day_number ? `, Day ${snapshot.day_number}` : ''}: ${beforeRounds} → ${afterRounds}`,
            snapshot,
          });
        } else if (activity.activity_type === 'selection_waitlisted') {
          entries.push({
            id: activity.id,
            timestamp: activity.created_at,
            type: 'selection_waitlisted',
            handler_name: snapshot.handler_name || 'Unknown',
            dog_call_name: snapshot.dog_call_name || 'Unknown',
            cwags_number: snapshot.cwags_number || 'Unknown',
            description: `${snapshot.dog_call_name || 'Selection'} waitlisted for ${snapshot.class_name || 'class'}, Round ${snapshot.round_number || 1} by ${activity.user_name || 'Unknown user'}`,
            notes: snapshot.reason || undefined,
            entry_id: activity.entry_id,
            snapshot,
          });
        } else if (activity.activity_type === 'entry_edited') {
          entries.push({
            id: activity.id,
            timestamp: activity.created_at,
            type: 'entry_edited',
            handler_name: snapshot.handler_name || 'Unknown',
            dog_call_name: snapshot.dog_call_name || 'Unknown',
            cwags_number: snapshot.cwags_number || 'Unknown',
            description: `Entry details edited for ${snapshot.dog_call_name || 'entry'} by ${activity.user_name || 'Unknown user'}`,
            notes: snapshot.reason || undefined,
            entry_id: activity.entry_id,
            snapshot,
          });
        } else if (activity.activity_type === 'running_order_changed') {
          entries.push({
            id: activity.id,
            timestamp: activity.created_at,
            type: 'running_order_changed',
            handler_name: snapshot.handler_name || 'Unknown',
            dog_call_name: snapshot.dog_call_name || 'Unknown',
            cwags_number: snapshot.cwags_number || 'Unknown',
            description: `Running order changed for ${snapshot.dog_call_name || 'selection'} in ${snapshot.class_name || 'class'}, Round ${snapshot.round_number || 1}: ${snapshot.before?.running_position ?? 'none'} → ${snapshot.after?.running_position ?? 'none'} by ${activity.user_name || 'Unknown user'}`,
            notes: snapshot.reason || undefined,
            entry_id: activity.entry_id,
            snapshot,
          });
        } else if (activity.activity_type === 'score_corrected') {
          const isInitialScore = snapshot.operation === 'insert' || !snapshot.before;
          entries.push({
            id: activity.id,
            timestamp: activity.created_at,
            type: isInitialScore ? 'score_recorded' : 'score_corrected',
            handler_name: snapshot.handler_name || 'Unknown',
            dog_call_name: snapshot.dog_call_name || 'Unknown',
            cwags_number: snapshot.cwags_number || 'Unknown',
            description: `${isInitialScore ? 'Score recorded' : 'Score corrected'} for ${snapshot.dog_call_name || 'selection'} by ${activity.user_name || 'Unknown user'}`,
            notes: snapshot.reason || undefined,
            entry_id: activity.entry_id,
            snapshot,
          });
        } else if (activity.activity_type === 'dog_substituted') {
          const original = snapshot.original || {};
          const substitute = snapshot.substitute || {};
          const classDetails = snapshot.class_details || {};

          // Build position and class info (shared by both cards)
          let classInfo = `${classDetails.class_name || 'Unknown'}, Round ${classDetails.round || 1}, Position ${classDetails.running_position || 'Unknown'}`;
          if (classDetails.day_number) {
            classInfo += `, Day ${classDetails.day_number}`;
          }

          // CARD 1: Dog Added (the new dog - substitute)
          entries.push({
            id: `${activity.id}-add`,
            timestamp: activity.created_at,
            type: 'dog_substituted',
            handler_name: substitute.handler_name || activity.user_name || 'Unknown',
            dog_call_name: substitute.dog_call_name || 'Unknown',
            cwags_number: substitute.cwags_number || 'Unknown',
            description: `✅ Added ${substitute.dog_call_name} (${substitute.cwags_number}) to ${classInfo}`,
            entry_id: activity.entry_id,
            snapshot: snapshot,
          });

          // CARD 2: Dog Removed (the original dog)
          entries.push({
            id: `${activity.id}-remove`,
            timestamp: activity.created_at,
            type: 'dog_substituted',
            handler_name: original.handler_name || activity.user_name || 'Unknown',
            dog_call_name: original.dog_call_name || 'Unknown',
            cwags_number: original.cwags_number || 'Unknown',
            description: `❌ Removed ${original.dog_call_name} (${original.cwags_number}) from ${classInfo}`,
            entry_id: activity.entry_id,
            snapshot: snapshot,
          });
        } else if (['entry_confirmed', 'entry_waitlisted'].includes(activity.activity_type)) {
          const labels: Record<string, string> = {
            entry_confirmed: 'Entry confirmed',
            entry_waitlisted: 'Entry moved to waitlist',
          };
          entries.push({
            id: activity.id,
            timestamp: activity.created_at,
            type: activity.activity_type,
            handler_name: snapshot.handler_name || 'Unknown',
            dog_call_name: snapshot.dog_call_name || 'Unknown',
            cwags_number: snapshot.cwags_number || 'Unknown',
            description: `${labels[activity.activity_type]} for ${snapshot.dog_call_name || 'Unknown'} by ${activity.user_name || 'Unknown user'}`,
            notes: snapshot.reason || undefined,
            entry_id: activity.entry_id,
            snapshot,
          });
        } else if (
          ['live_event_entry_added', 'live_event_selection_added'].includes(activity.activity_type)
        ) {
          const isNewEntry = activity.activity_type === 'live_event_entry_added';
          entries.push({
            id: activity.id,
            timestamp: activity.created_at,
            type: activity.activity_type,
            handler_name: snapshot.handler_name || 'Unknown',
            dog_call_name: snapshot.dog_call_name || 'Unknown',
            cwags_number: snapshot.cwags_number || '',
            description: `${isNewEntry ? 'Live Event entry added' : 'Live Event class selection added'} for ${snapshot.dog_call_name || 'Unknown'} — ${snapshot.class_name || 'Unknown class'}, Round ${snapshot.round_number || 1} by ${activity.user_name || 'Unknown user'}`,
            amount: Number(snapshot.fee || 0),
            entry_id: activity.entry_id,
            snapshot,
          });
        } else if (activity.activity_type === 'fees_unwaived') {
          entries.push({
            id: activity.id,
            timestamp: activity.created_at,
            type: 'fees_unwaived',
            handler_name: snapshot.handler_name || activity.user_name || 'Unknown',
            dog_call_name: snapshot.dog_call_name || 'Unknown',
            cwags_number: snapshot.cwags_number || 'Unknown',
            description: `Fee waiver removed for ${snapshot.dog_call_name || 'entry'}`,
            amount: snapshot.gross_billable_fee || 0,
            entry_id: activity.entry_id,
            snapshot,
          });
        } else if (activity.activity_type === 'fees_waived') {
          entries.push({
            id: activity.id,
            timestamp: activity.created_at,
            type: 'fees_waived',
            handler_name: snapshot.handler_name || activity.user_name || 'Unknown',
            dog_call_name: snapshot.dog_call_name || 'Unknown',
            cwags_number: snapshot.cwags_number || 'Unknown',
            description: `Fees waived for ${snapshot.dog_call_name}`,
            notes: snapshot.reason || 'No reason provided',
            amount: snapshot.amount_waived || 0,
            entry_id: activity.entry_id,
            snapshot: snapshot, // Store snapshot for modal
          });
        }
      });

      // ✅ PART 2: Load ALL payments from entry_payment_transactions (source of truth)
      // First get all entries for this trial to map payments to handlers
      const { data: entriesData, error: entriesError } = await supabase
        .from('entries')
        .select('id, handler_name, dog_call_name, cwags_number')
        .eq('trial_id', trialId);

      if (entriesError) throw entriesError;

      const entryIds = (entriesData || []).map((e) => e.id);

      // Payment audit snapshots intentionally contain financial facts, while
      // the entry table remains the source for the registration number.
      entries.forEach((journalEntry) => {
        if (!['payment_received', 'refund_processed'].includes(journalEntry.type)) return;
        const matchingEntry = entriesData?.find((entry) => entry.id === journalEntry.entry_id);
        if (matchingEntry) {
          journalEntry.handler_name = matchingEntry.handler_name || journalEntry.handler_name;
          journalEntry.dog_call_name = matchingEntry.dog_call_name || journalEntry.dog_call_name;
          journalEntry.cwags_number = matchingEntry.cwags_number || journalEntry.cwags_number;
        }
      });

      if (entryIds.length > 0) {
        const { data: paymentsData, error: paymentsError } = await supabase
          .from('entry_payment_transactions')
          .select('*')
          .in('entry_id', entryIds)
          .order('payment_date', { ascending: false });

        if (paymentsError) throw paymentsError;

        const auditedTransactionIds = new Set(
          entries
            .filter((entry) => ['payment_received', 'refund_processed'].includes(entry.type))
            .map((entry) => entry.snapshot?.transaction_id)
            .filter(Boolean),
        );

        // Add legacy payments that predate atomic activity records. Use the
        // transaction creation time for journal chronology; payment_date is a
        // date-of-payment field, not the time the secretary recorded it.
        (paymentsData || []).forEach((payment: any) => {
          if (auditedTransactionIds.has(payment.id)) return;
          const entry = entriesData?.find((e) => e.id === payment.entry_id);

          const isRefund = Number(payment.amount || 0) < 0;
          entries.push({
            id: `payment-${payment.id}`,
            timestamp: payment.created_at || payment.payment_date,
            type: isRefund ? 'refund_processed' : 'payment_received',
            handler_name: entry?.handler_name || 'Unknown',
            dog_call_name: entry?.dog_call_name || 'Unknown',
            cwags_number: entry?.cwags_number || 'Unknown',
            description: isRefund
              ? `Refund issued: ${formatCurrency(Math.abs(Number(payment.amount || 0)))}`
              : `Payment received: ${formatCurrency(Number(payment.amount || 0))}`,
            amount: payment.amount || 0,
            payment_method: payment.payment_method,
            payment_received_by: payment.payment_received_by,
            recorded_by: 'Legacy record',
            notes: payment.notes,
            entry_id: payment.entry_id,
            snapshot: { amount: payment.amount, payment_date: payment.payment_date },
          });
        });
      }

      // Sort by timestamp (merge entries and payments chronologically)
      entries.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

      setJournalEntries(entries);
    } catch (err: any) {
      console.error('Error loading journal data:', err);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const filterJournalEntries = () => {
    let filtered = [...journalEntries];

    // Apply search filter
    if (searchTerm) {
      const search = searchTerm.toLowerCase();
      filtered = filtered.filter(
        (entry) =>
          entry.handler_name.toLowerCase().includes(search) ||
          entry.dog_call_name.toLowerCase().includes(search) ||
          entry.cwags_number.toLowerCase().includes(search) ||
          entry.description.toLowerCase().includes(search)
      );
    }

    // Apply type filter
    if (typeFilter !== 'all') {
      filtered = filtered.filter((entry) => entry.type === typeFilter);
    }

    // Apply date range filter
    if (dateRange !== 'all') {
      const now = new Date();
      const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const startOfWeek = new Date(startOfToday);
      startOfWeek.setDate(startOfToday.getDate() - 7);
      const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

      filtered = filtered.filter((entry) => {
        const entryDate = new Date(entry.timestamp);
        if (dateRange === 'today') return entryDate >= startOfToday;
        if (dateRange === 'week') return entryDate >= startOfWeek;
        if (dateRange === 'month') return entryDate >= startOfMonth;
        return true;
      });
    }

    setFilteredEntries(filtered);
  };

  const openDetailsModal = async (entry: JournalEntry) => {
    setSelectedEntry(entry);
    setEntryDetails(null);
    setLoadingDetails(true);

    try {
      // Score audit snapshots contain score fields, not a complete entry and
      // class-selection snapshot. Display them in their own comparison view.
      if (['score_recorded', 'score_corrected'].includes(entry.type) && entry.snapshot) {
        setEntryDetails({ audit: entry.snapshot });
        return;
      }

      if (!hasCompleteEntrySnapshot(entry.type, entry.snapshot)) {
        setEntryDetails({ event: entry.snapshot || {} });
        return;
      }

      // Only a complete entry snapshot can show historical rounds and fees.
      if (entry.snapshot) {
        const snapshot = entry.snapshot;

        // For entry_modified, use the 'after' state
        const displayState =
          entry.type === 'entry_modified' && snapshot.after ? snapshot.after : snapshot;

        // Build selections from snapshot classes
        const selections = (displayState.classes || []).map((classData: any, index: number) => ({
          id: `snapshot-${index}`,
          fee: classData.fee || 0,
          division: classData.division,
          entry_type: classData.entry_type || 'regular',
          jump_height: classData.jump_height,
          running_position: null,
          entry_status: classData.entry_status || 'active',
          created_at: classData.created_at || entry.timestamp,
          day_number: classData.day_number,
          trial_date: classData.trial_date,
          trial_rounds: {
            round_number: classData.round || 1,
            trial_classes: {
              class_name: classData.name || 'Unknown Class',
              class_order: index,
            },
          },
        }));

        setEntryDetails({
          entry: {
            handler_name: snapshot.handler_name || displayState.handler_name,
            dog_call_name: snapshot.dog_call_name || displayState.dog_call_name,
            cwags_number: snapshot.cwags_number || displayState.cwags_number || entry.cwags_number,
            handler_email: snapshot.handler_email,
            handler_phone: snapshot.handler_phone,
            total_fee: displayState.total_fee ?? snapshot.total_fee,
            entry_status: displayState.entry_status || (entry.type === 'entry_created' ? 'submitted' : 'Not recorded'),
            fees_waived: displayState.fees_waived ?? snapshot.fees_waived ?? false,
            from_snapshot: true, // Flag to show this is historical data
            snapshot_timestamp: entry.timestamp,
          },
          selections: selections,
          payments: [],
          audit: entry.type === 'entry_modified' ? snapshot : null,
        });
      }
    } catch (err) {
      console.error('Error loading entry details:', err);
    } finally {
      setLoadingDetails(false);
    }
  };

  const closeDetailsModal = () => {
    setSelectedEntry(null);
    setEntryDetails(null);
  };

  const getTypeIcon = (type: string) => {
    switch (type) {
      case 'entry_created':
        return <UserPlus className="h-5 w-5 text-blue-600" />;
      case 'entry_deleted':
        return <Trash2 className="h-5 w-5 text-red-700" />;
      case 'entry_modified':
      case 'entry_edited':
        return <FileEdit className="h-5 w-5 text-orange-600" />;
      case 'payment_received':
        return <DollarSign className="h-5 w-5 text-green-600" />;
      case 'refund_processed':
        return <RefreshCw className="h-5 w-5 text-orange-700" />;
      case 'fees_waived':
        return <AlertCircle className="h-5 w-5 text-purple-600" />;
      case 'fees_unwaived':
        return <RefreshCw className="h-5 w-5 text-purple-600" />;
      case 'entry_withdrawn':
        return <Trash2 className="h-5 w-5 text-red-600" />;
      case 'dog_substituted':
        return <RefreshCw className="h-5 w-5 text-cyan-600" />;
      case 'waitlist_promoted':
        return <RefreshCw className="h-5 w-5 text-blue-600" />;
      case 'capacity_changed':
      case 'round_configuration_changed':
        return <Settings className="h-5 w-5 text-blue-700" />;
      case 'selection_waitlisted':
        return <AlertCircle className="h-5 w-5 text-yellow-700" />;
      case 'running_order_changed':
        return <RefreshCw className="h-5 w-5 text-cyan-700" />;
      case 'score_corrected':
        return <FileEdit className="h-5 w-5 text-red-700" />;
      case 'score_recorded':
        return <FileEdit className="h-5 w-5 text-green-700" />;
      case 'entry_status_changed':
        return <FileEdit className="h-5 w-5 text-amber-600" />;
      case 'entry_type_changed':
        return <RefreshCw className="h-5 w-5 text-purple-700" />;
      default:
        return <FileEdit className="h-5 w-5 text-gray-600" />;
    }
  };

  const getTypeBadgeColor = (type: string) => {
    switch (type) {
      case 'entry_created':
        return 'bg-blue-100 text-blue-800';
      case 'entry_deleted':
        return 'bg-red-100 text-red-900';
      case 'entry_modified':
      case 'entry_edited':
        return 'bg-orange-100 text-orange-800';
      case 'payment_received':
        return 'bg-green-100 text-green-800';
      case 'refund_processed':
        return 'bg-orange-100 text-orange-800';
      case 'fees_waived':
        return 'bg-purple-100 text-purple-800';
      case 'fees_unwaived':
        return 'bg-purple-100 text-purple-800';
      case 'entry_withdrawn':
        return 'bg-red-100 text-red-800';
      case 'waitlist_promoted':
        return 'bg-blue-100 text-blue-800';
      case 'capacity_changed':
      case 'round_configuration_changed':
        return 'bg-blue-100 text-blue-900';
      case 'selection_waitlisted':
        return 'bg-yellow-100 text-yellow-900';
      case 'running_order_changed':
        return 'bg-cyan-100 text-cyan-900';
      case 'score_corrected':
        return 'bg-red-100 text-red-900';
      case 'score_recorded':
        return 'bg-green-100 text-green-900';
      case 'entry_status_changed':
        return 'bg-amber-100 text-amber-800';
      case 'entry_type_changed':
        return 'bg-purple-100 text-purple-800';
      default:
        return 'bg-gray-100 text-gray-800';
    }
  };

  const formatTimestamp = (timestamp: string) => {
    const date = new Date(timestamp);
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);

    const isToday = date.toDateString() === today.toDateString();
    const isYesterday = date.toDateString() === yesterday.toDateString();

    const timeStr = date.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });

    if (isToday) {
      return `Today at ${timeStr}`;
    } else if (isYesterday) {
      return `Yesterday at ${timeStr}`;
    } else {
      return (
        date.toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: date.getFullYear() !== today.getFullYear() ? 'numeric' : undefined,
        }) + ` at ${timeStr}`
      );
    }
  };

  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
    }).format(amount);
  };

  const exportDisplayedJournal = async (format: 'pdf' | 'xlsx') => {
    setExporting(format);
    setExportError(null);
    try {
      const name = trial?.trial_name || 'Trial';
      const timezone = trial?.trial_timezone || 'America/Edmonton';
      if (format === 'pdf') await exportJournalPdf(filteredEntries, name, timezone);
      else await exportJournalExcel(filteredEntries, name, timezone);
    } catch (cause) {
      console.error('Journal export failed:', cause);
      setExportError(cause instanceof Error ? cause.message : 'Could not create journal export');
    } finally {
      setExporting(null);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-amber-50 flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto"></div>
          <p className="mt-4 text-gray-600">Loading journal...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-amber-50 flex items-center justify-center">
        <div className="text-center">
          <AlertCircle className="h-12 w-12 text-red-600 mx-auto" />
          <p className="mt-4 text-red-600 font-semibold">Error loading journal</p>
          <p className="text-gray-600">{error}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-amber-50 pb-12">
      {/* Header */}
      <div className="bg-yellow-100 border-b border-amber-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <button
            onClick={() => router.push(`/dashboard/trials/${trialId}`)}
            className="flex items-center gap-2 text-gray-600 hover:text-gray-900 mb-4"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Trial
          </button>

          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-3xl font-bold text-gray-900">Activity Journal</h1>
              {trial && (
                <p className="text-gray-600 mt-1">
                  {trial.trial_name} •{' '}
                  {(() => {
                    if (!trial.start_date) return '';
                    const [year, month, day] = trial.start_date.split('-').map(Number);
                    const date = new Date(year, month - 1, day, 12, 0, 0); // Noon to avoid timezone shift
                    return date.toLocaleDateString('en-US', {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    });
                  })()}
                </p>
              )}
            </div>
            <div className="flex items-center gap-3 flex-wrap justify-end">
              <span className="text-sm text-gray-600">
                {filteredEntries.length} {filteredEntries.length === 1 ? 'event' : 'events'} displayed
              </span>
              <button onClick={() => exportDisplayedJournal('pdf')} disabled={Boolean(exporting)}
                className="flex items-center gap-2 px-3 py-2 rounded-md border border-amber-400 bg-white text-gray-900 hover:bg-amber-50 disabled:opacity-50">
                <Download className="h-4 w-4" /> {exporting === 'pdf' ? 'Creating PDF...' : 'Export PDF'}
              </button>
              <button onClick={() => exportDisplayedJournal('xlsx')} disabled={Boolean(exporting)}
                className="flex items-center gap-2 px-3 py-2 rounded-md border border-amber-400 bg-white text-gray-900 hover:bg-amber-50 disabled:opacity-50">
                <Download className="h-4 w-4" /> {exporting === 'xlsx' ? 'Creating Excel...' : 'Export Excel'}
              </button>
            </div>
          </div>
          <p className="mt-2 text-xs text-gray-600">Exports include the events currently displayed after filtering.</p>
          {exportError && <p role="alert" className="mt-2 text-sm text-red-700">Export failed: {exportError}</p>}
        </div>
      </div>

      {/* Filters */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="bg-yellow-50 rounded-lg border border-amber-200 p-4">
          <div className="flex items-center gap-4 flex-wrap">
            <div className="flex items-center gap-2">
              <Filter className="h-4 w-4 text-gray-400" />
              <span className="text-sm font-medium text-gray-700">Filters:</span>
            </div>

            {/* Search */}
            <input
              type="text"
              placeholder="Search handler, dog, or CWAGS #..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="flex-1 min-w-[200px] px-3 py-1.5 border border-amber-300 rounded-md text-sm"
            />

            {/* Type Filter */}
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="px-3 py-1.5 border border-amber-300 rounded-md text-sm"
            >
              <option value="all">All Types</option>
              <option value="entry_created">Entries Created</option>
              <option value="entry_deleted">Entries Deleted</option>
              <option value="entry_modified">Entries Modified</option>
              <option value="entry_edited">Entry Detail Edits</option>
              <option value="dog_substituted">Dog Substitutions</option>
              <option value="payment_received">Payments</option>
              <option value="refund_processed">Refunds</option>
              <option value="fees_waived">Fees Waived</option>
              <option value="fees_unwaived">Fee Waivers Removed</option>
              <option value="waitlist_promoted">Waitlist Promotions</option>
              <option value="capacity_changed">Capacity Changes</option>
              <option value="round_configuration_changed">Round Setup Changes</option>
              <option value="entry_status_changed">Status Changes</option>
              <option value="entry_type_changed">Regular / FEO Changes</option>
              <option value="selection_waitlisted">Waitlisted Selections</option>
              <option value="running_order_changed">Running Order Changes</option>
              <option value="score_recorded">Scores Recorded</option>
              <option value="score_corrected">Score Corrections</option>
            </select>

            {/* Date Range */}
            <select
              value={dateRange}
              onChange={(e) => setDateRange(e.target.value as any)}
              className="px-3 py-1.5 border border-amber-300 rounded-md text-sm"
            >
              <option value="all">All Time</option>
              <option value="today">Today</option>
              <option value="week">Last 7 Days</option>
              <option value="month">This Month</option>
            </select>

            {/* Clear Filters */}
            {(searchTerm || typeFilter !== 'all' || dateRange !== 'all') && (
              <button
                onClick={() => {
                  setSearchTerm('');
                  setTypeFilter('all');
                  setDateRange('all');
                }}
                className="flex items-center gap-1 text-sm text-gray-600 hover:text-gray-900"
              >
                <X className="h-4 w-4" />
                Clear
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Journal Entries */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {filteredEntries.length === 0 ? (
          <div className="bg-yellow-50 rounded-lg border border-amber-200 p-12 text-center">
            <Calendar className="h-12 w-12 text-gray-400 mx-auto mb-4" />
            <p className="text-gray-600">
              {searchTerm || typeFilter !== 'all' || dateRange !== 'all'
                ? 'No entries match your filters'
                : 'No activity recorded yet'}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {filteredEntries.map((entry) => (
              <div
                key={entry.id}
                className="bg-yellow-50 rounded-lg border border-amber-200 p-6 hover:shadow-md transition-shadow cursor-pointer"
                onClick={() => openDetailsModal(entry)}
              >
                <div className="flex items-start gap-4">
                  <div className="flex-shrink-0 mt-1">{getTypeIcon(entry.type)}</div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-4 mb-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-gray-900">{entry.handler_name}</span>
                        <span className="text-gray-400">•</span>
                        <span className="text-gray-700">{entry.dog_call_name}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-xs font-medium ${getTypeBadgeColor(entry.type)}`}
                        >
                          {entry.type.replace('_', ' ')}
                        </span>
                      </div>
                      <div className="flex-shrink-0 text-sm text-gray-500">
                        {formatTimestamp(entry.timestamp)}
                      </div>
                    </div>

                    <div className="text-gray-700 whitespace-pre-line">{entry.description}</div>

                    {entry.amount !== undefined && entry.type !== 'refund_processed' && (
                      <div className="mt-2 text-sm font-semibold text-gray-900">
                        {formatCurrency(entry.amount)}
                      </div>
                    )}

                    {entry.payment_method && (
                      <div className="mt-2 text-sm text-gray-600">
                        <span className="font-medium">Method:</span> {entry.payment_method}
                        {entry.payment_received_by && (
                          <>
                            <span className="mx-2">•</span>
                            <span className="font-medium">
                              {entry.type === 'refund_processed' ? 'Issued by:' : 'Received by:'}
                            </span>{' '}
                            {entry.payment_received_by}
                          </>
                        )}
                      </div>
                    )}

                    {['payment_received', 'refund_processed'].includes(entry.type) && entry.recorded_by && (
                      <div className="mt-1 text-sm text-gray-600">
                        <span className="font-medium">Recorded by:</span> {entry.recorded_by}
                      </div>
                    )}

                    {entry.notes && (
                      <div className="mt-2 text-sm text-gray-600 italic">Note: {entry.notes}</div>
                    )}

                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Details Modal */}
      {selectedEntry && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg max-w-4xl w-full max-h-[90vh] overflow-hidden flex flex-col">
            {/* Modal Header */}
            <div className="sticky top-0 bg-yellow-100 border-b border-amber-200 px-6 py-4 flex items-center justify-between z-10">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <h2 className="text-xl font-bold text-gray-900">
                    {entryDetails?.event
                      ? selectedEntry.type.replaceAll('_', ' ') + ' details'
                      : selectedEntry.type === 'score_recorded'
                      ? 'Score Record Details'
                      : selectedEntry.type === 'score_corrected'
                        ? 'Score Correction Details'
                      : 'Entry Details'}
                  </h2>
                  {entryDetails?.entry?.from_snapshot && (
                    <span className="px-2 py-0.5 bg-blue-100 text-blue-800 text-xs font-medium rounded">
                      Historical Snapshot
                    </span>
                  )}
                </div>
                <p className="text-sm text-gray-600">
                  {selectedEntry.handler_name} • {selectedEntry.dog_call_name} •{' '}
                  {selectedEntry.cwags_number}
                </p>
                {entryDetails?.entry?.from_snapshot && (
                  <p className="text-xs text-blue-600 mt-1">
                    📸 Showing entry as it was on{' '}
                    {formatTimestamp(entryDetails.entry.snapshot_timestamp)}
                  </p>
                )}
              </div>
              <button onClick={closeDetailsModal} className="text-gray-400 hover:text-gray-600">
                <X className="h-6 w-6" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto px-6 py-6">
              {loadingDetails ? (
                <div className="text-center py-12">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600 mx-auto"></div>
                  <p className="mt-4 text-gray-600">Loading details...</p>
                </div>
              ) : entryDetails?.event ? (
                <div className="space-y-5">
                  <div className="rounded-lg border border-blue-200 bg-blue-50 p-4">
                    <h3 className="font-semibold text-gray-900 mb-2">
                      {selectedEntry.type.replaceAll('_', ' ')}
                    </h3>
                    <p className="whitespace-pre-line text-sm text-gray-800">{selectedEntry.description}</p>
                    <p className="text-xs text-gray-600 mt-3">
                      Recorded {formatTimestamp(selectedEntry.timestamp)}. This event does not contain
                      a complete historical copy of the entry or its class selections.
                    </p>
                  </div>
                  {['payment_received', 'refund_processed'].includes(selectedEntry.type) && (
                    <div className="rounded-lg border border-green-200 bg-green-50 p-4 space-y-2 text-sm">
                      <h3 className="font-semibold text-gray-900">
                        {selectedEntry.type === 'refund_processed' ? 'Refund issued' : 'Payment recorded'}
                      </h3>
                      <p>Amount: {formatCurrency(Number(entryDetails.event.amount ?? selectedEntry.amount ?? 0))}</p>
                      <p>Payment date: {journalPaymentDate(entryDetails.event.payment_date)}</p>
                      <p>Recorded in journal: {formatTimestamp(selectedEntry.timestamp)}</p>
                      {selectedEntry.payment_method && <p>Method: {selectedEntry.payment_method}</p>}
                      {selectedEntry.payment_received_by && (
                        <p>
                          {selectedEntry.type === 'refund_processed' ? 'Issued by' : 'Received by'}:{' '}
                          {selectedEntry.payment_received_by}
                        </p>
                      )}
                      {selectedEntry.recorded_by && <p>Recorded by: {selectedEntry.recorded_by}</p>}
                      {selectedEntry.notes && <p>Note: {selectedEntry.notes}</p>}
                    </div>
                  )}
                  {selectedEntry.type === 'entry_status_changed' && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm">
                      Entry status: {entryDetails.event.previous_status || 'Not recorded'} →{' '}
                      {entryDetails.event.resulting_status || entryDetails.event.requested_status || 'Not recorded'}
                    </div>
                  )}
                  {selectedEntry.type === 'waitlist_promoted' && (
                    <div className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm space-y-1">
                      <h3 className="font-semibold text-gray-900">Waitlisted round accepted</h3>
                      <p>{entryDetails.event.class_name || 'Class not recorded'}, Round{' '}
                        {entryDetails.event.round || 'not recorded'}</p>
                      <p>Added fee: {formatCurrency(Number(entryDetails.event.fee_added || 0))}</p>
                      {entryDetails.event.total_fee_before != null &&
                        entryDetails.event.total_fee_after != null && (
                          <p>Entry total: {formatCurrency(Number(entryDetails.event.total_fee_before))} →{' '}
                            {formatCurrency(Number(entryDetails.event.total_fee_after))}</p>
                        )}
                    </div>
                  )}
                  {['fees_waived', 'fees_unwaived'].includes(selectedEntry.type) && (
                    <div className="rounded-lg border border-purple-200 bg-purple-50 p-4 text-sm space-y-1">
                      <h3 className="font-semibold text-gray-900">Waiver decision</h3>
                      {entryDetails.event.gross_billable_fee != null &&
                        <p>Run fees before waiver: {formatCurrency(Number(entryDetails.event.gross_billable_fee))}</p>}
                      {entryDetails.event.reason && <p>Reason: {entryDetails.event.reason}</p>}
                    </div>
                  )}
                  {selectedEntry.type === 'entry_edited' &&
                    entryDetails.event.before && entryDetails.event.after && (
                      <div className="space-y-2">
                        <h3 className="font-semibold text-gray-900">Fields changed</h3>
                        {Object.keys(entryDetails.event.after)
                          .filter((field) => JSON.stringify(entryDetails.event.before[field]) !==
                            JSON.stringify(entryDetails.event.after[field]))
                          .map((field) => (
                            <div key={field} className="rounded border border-orange-200 bg-orange-50 p-3 text-sm">
                              {field.replaceAll('_', ' ')}:{' '}
                              {String(entryDetails.event.before[field] ?? 'Blank')} →{' '}
                              {String(entryDetails.event.after[field] ?? 'Blank')}
                            </div>
                          ))}
                      </div>
                    )}
                </div>
              ) : ['score_recorded', 'score_corrected'].includes(selectedEntry.type) &&
                entryDetails?.audit ? (
                <div className="space-y-5">
                  <div className="rounded-lg border border-red-200 bg-red-50 p-4">
                    <p className="text-sm text-gray-700">
                      {selectedEntry.type === 'score_recorded'
                        ? 'This audit record shows the values from the initial saved score. Technical record identifiers are intentionally omitted.'
                        : 'This audit record shows the score values immediately before and after the correction. Technical record identifiers are intentionally omitted.'}
                    </p>
                  </div>

                  <div className="grid gap-4 md:grid-cols-2">
                    {[
                      { title: 'Before', values: entryDetails.audit.before },
                      { title: 'After', values: entryDetails.audit.after },
                    ].map((column) => {
                      const labels: Record<string, string> = {
                        is_reset_round: 'Reset Round',
                        scent1: 'Scent 1',
                        scent2: 'Scent 2',
                        scent3: 'Scent 3',
                        scent4: 'Scent 4',
                        fault1: 'Fault 1',
                        fault2: 'Fault 2',
                        time_seconds: 'Time (seconds)',
                        numerical_score: 'Numerical Score',
                        pass_fail: 'Result',
                        entry_status: 'Entry Status',
                        judge_notes: 'Judge Notes',
                        scored_at: 'Scored At',
                      };
                      const hiddenFields = new Set([
                        'id',
                        'entry_selection_id',
                        'trial_round_id',
                        'scored_by',
                        'created_at',
                      ]);
                      const values = Object.entries(column.values || {}).filter(
                        ([field]) => !hiddenFields.has(field)
                      );

                      return (
                        <div key={column.title} className="rounded-lg border border-amber-200 bg-white p-4">
                          <h3 className="mb-3 text-lg font-semibold text-gray-900">
                            {column.title}
                          </h3>
                          <dl className="space-y-2 text-sm">
                            {values.map(([field, value]) => (
                              <div
                                key={field}
                                className="flex items-start justify-between gap-4 border-b border-gray-100 pb-2 last:border-0"
                              >
                                <dt className="text-gray-600">{labels[field] || field}</dt>
                                <dd className="text-right font-medium text-gray-900">
                                  {field === 'scored_at' && value
                                    ? formatTimestamp(String(value))
                                    : value === null || value === ''
                                    ? '—'
                                    : typeof value === 'boolean'
                                      ? value
                                        ? 'Yes'
                                        : 'No'
                                      : String(value)}
                                </dd>
                              </div>
                            ))}
                          </dl>
                        </div>
                      );
                    })}
                  </div>

                  {entryDetails.audit.reason && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
                      <span className="font-semibold text-gray-900">Reason or judge notes: </span>
                      <span className="text-gray-700">{entryDetails.audit.reason}</span>
                    </div>
                  )}
                </div>
              ) : entryDetails ? (
                <div className="space-y-6">
                  {selectedEntry.type === 'entry_modified' &&
                    entryDetails.audit?.before &&
                    entryDetails.audit?.after && (
                      <div>
                        <h3 className="text-lg font-semibold text-gray-900 mb-3">
                          Entry Selection Changes
                        </h3>
                        <div className="grid gap-4 md:grid-cols-2">
                          {[
                            { title: 'Before', state: entryDetails.audit.before },
                            { title: 'After', state: entryDetails.audit.after },
                          ].map(({ title, state }) => (
                            <div
                              key={title}
                              className="rounded-lg border border-blue-200 bg-blue-50 p-4"
                            >
                              <div className="mb-3 flex items-center justify-between gap-3">
                                <h4 className="font-semibold text-gray-900">{title}</h4>
                                <span className="text-sm text-gray-700">
                                  {Number(state.class_count || 0)} classes · $
                                  {Number(state.total_fee || 0).toFixed(2)}
                                </span>
                              </div>
                              <div className="space-y-2">
                                {(state.classes || []).length > 0 ? (
                                  (state.classes || []).map((classData: any, index: number) => (
                                    <div
                                      key={`${classData.name}-${classData.round}-${classData.day_number}-${index}`}
                                      className="rounded border border-blue-100 bg-white px-3 py-2 text-sm"
                                    >
                                      <span className="font-medium text-gray-900">
                                        {classData.name || 'Unknown Class'} — Round{' '}
                                        {classData.round || 1}
                                      </span>
                                      {classData.day_number && (
                                        <span className="ml-2 text-gray-600">
                                          Day {classData.day_number}
                                        </span>
                                      )}
                                      <div className="mt-1 flex flex-wrap gap-x-3 text-gray-700">
                                        <span className="font-medium uppercase">
                                          {classData.entry_type === 'feo' ? 'FEO' : 'Regular'}
                                        </span>
                                        <span>${Number(classData.fee || 0).toFixed(2)}</span>
                                        {classData.entry_status && (
                                          <span className="capitalize text-gray-500">
                                            {String(classData.entry_status).replace(/_/g, ' ')}
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  ))
                                ) : (
                                  <p className="text-sm text-gray-600">No class selections</p>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                  {/* Entry Information */}
                  <div>
                    <h3 className="text-lg font-semibold text-gray-900 mb-3">Entry Information</h3>
                    <div className="bg-amber-50 border border-amber-200 rounded-lg p-4">
                      <div className="grid grid-cols-2 gap-4 text-sm">
                        <div>
                          <span className="text-gray-600">Handler Name:</span>
                          <p className="font-medium text-gray-900">
                            {entryDetails.entry.handler_name}
                          </p>
                        </div>
                        <div>
                          <span className="text-gray-600">Dog Name:</span>
                          <p className="font-medium text-gray-900">
                            {entryDetails.entry.dog_call_name}
                          </p>
                        </div>
                        <div>
                          <span className="text-gray-600">CWAGS Number:</span>
                          <p className="font-medium text-gray-900">
                            {entryDetails.entry.cwags_number}
                          </p>
                        </div>
                        <div>
                          <span className="text-gray-600">Entry Status:</span>
                          <p className="font-medium text-gray-900">
                            {entryDetails.entry.entry_status || 'Not recorded'}
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Class Entries */}
                  <div>
                    <div className="flex items-center justify-between gap-3 mb-3">
                      <h3 className="text-lg font-semibold text-gray-900">
                        Class Entries ({entryDetails.selections.length})
                      </h3>
                      {entryDetails.selections.some(
                        (selection: any) => isWaitlistedSelection(selection.entry_status)
                      ) && (
                        <button
                          type="button"
                          onClick={() =>
                            router.push(`/dashboard/trials/${trialId}/entries`)
                          }
                          className="px-3 py-1.5 rounded border border-yellow-400 bg-yellow-50 text-yellow-900 text-sm font-medium hover:bg-yellow-100"
                        >
                          Manage Waitlisted Rounds
                        </button>
                      )}
                    </div>
                    <div className="space-y-2">
                      {entryDetails.selections.map((selection: any) => {
                        const trialClass = selection.trial_rounds?.trial_classes;
                        const isWithdrawn = isWithdrawnSelection(selection.entry_status);
                        const isWaitlisted = isWaitlistedSelection(selection.entry_status);

                        return (
                          <div
                            key={selection.id}
                            className={`border rounded-lg p-4 ${
                              isWithdrawn
                                ? 'bg-red-50 border-red-200'
                                : isWaitlisted
                                  ? 'bg-yellow-50 border-yellow-300'
                                  : 'bg-white border-amber-200'
                            }`}
                          >
                            <div className="flex items-start justify-between">
                              <div className="flex-1">
                                <div className="flex items-center gap-2 mb-2">
                                  {isWithdrawn && (
                                    <span className="px-2 py-0.5 bg-red-100 text-red-800 text-xs font-medium rounded">
                                      WITHDRAWN
                                    </span>
                                  )}
                                  {isWaitlisted && (
                                    <span className="px-2 py-0.5 bg-yellow-200 text-yellow-900 text-xs font-semibold rounded">
                                      WAITLISTED
                                    </span>
                                  )}
                                  <span className="font-semibold text-gray-900">
                                    {trialClass?.class_name || 'Unknown Class'}
                                  </span>
                                  {selection.trial_rounds?.round_number && (
                                    <span className="text-sm text-gray-600">
                                      (Round {selection.trial_rounds.round_number})
                                    </span>
                                  )}
                                  {selection.day_number && (
                                    <span className="px-2 py-0.5 bg-blue-100 text-blue-800 text-xs font-medium rounded">
                                      Day {selection.day_number}
                                    </span>
                                  )}
                                  {selection.trial_date && (
                                    <span className="text-xs text-gray-500">
                                      {formatDateWithDay(selection.trial_date)}
                                    </span>
                                  )}
                                </div>

                                <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                                  {selection.entry_type && (
                                    <div className="text-gray-600">
                                      Type:{' '}
                                      <span className="text-gray-900">
                                        {selection.entry_type === 'feo' ? 'FEO' : 'Regular'}
                                      </span>
                                    </div>
                                  )}
                                  {selection.division && (
                                    <div className="text-gray-600">
                                      Division:{' '}
                                      <span className="text-gray-900">{selection.division}</span>
                                    </div>
                                  )}
                                  {selection.jump_height && (
                                    <div className="text-gray-600">
                                      Jump Height:{' '}
                                      <span className="text-gray-900">{selection.jump_height}</span>
                                    </div>
                                  )}
                                  {selection.running_position && (
                                    <div className="text-gray-600">
                                      Running Position:{' '}
                                      <span className="text-gray-900">
                                        #{selection.running_position}
                                      </span>
                                    </div>
                                  )}

                                  <div className="text-gray-600 col-span-2 mt-1 pt-1 border-t border-amber-200">
                                    Entered:{' '}
                                    <span className="text-gray-900">
                                      {formatTimestamp(selection.created_at)}
                                    </span>
                                  </div>
                                </div>
                              </div>

                              <div className="text-right ml-4">
                                <p className="font-semibold text-gray-900">
                                  {isWaitlisted
                                    ? `${formatCurrency(0)} (${formatCurrency(selection.fee)} if promoted)`
                                    : formatCurrency(selection.fee)}
                                </p>
                              </div>
                            </div>
                          </div>
                        );
                      })}

                      {entryDetails.selections.length === 0 && (
                        <div className="text-center py-8 text-gray-500">
                          No class selections found
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Financial Summary */}
                  <div>
                    <h3 className="text-lg font-semibold text-gray-900 mb-3">Financial Summary</h3>
                    <div className="bg-white border border-amber-200 rounded-lg p-4">
                      <div className="space-y-2">
                        <div className="flex justify-between">
                          <span className="text-gray-600">Total Fees:</span>
                          <span className="font-semibold">
                            {formatCurrency(entryDetails.entry.total_fee || 0)}
                          </span>
                        </div>
                        {entryDetails.entry.fees_waived && (
                          <div className="flex justify-between text-orange-600">
                            <span>Fees Waived:</span>
                            <span className="font-semibold">
                              {formatCurrency(entryDetails.entry.total_fee || 0)}
                            </span>
                          </div>
                        )}
                        <div className="border-t border-amber-200 pt-2 mt-2">
                          <div className="flex justify-between text-lg font-bold">
                            <span>
                              {entryDetails.entry.entry_status === 'submitted'
                                ? 'Quoted fee (awaiting acceptance):'
                                : 'Amount Due:'}
                            </span>
                            <span
                              className={entryDetails.entry.fees_waived ? 'text-green-600' : ''}
                            >
                              {formatCurrency(
                                entryDetails.entry.fees_waived
                                  ? 0
                                  : entryDetails.entry.total_fee || 0
                              )}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                </div>
              ) : (
                <div className="text-center py-8 text-gray-500">No details available</div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="sticky bottom-0 bg-amber-50 border-t border-amber-200 px-6 py-4">
              <button
                onClick={closeDetailsModal}
                className="w-full px-4 py-2 bg-gray-200 text-gray-700 rounded-md hover:bg-gray-300"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
