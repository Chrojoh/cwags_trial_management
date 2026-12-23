// src/app/dashboard/trials/[trialId]/entries/page.tsx
// Complete rewrite with collapsible selections and prominent email/amount display

'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useRouter, useParams } from 'next/navigation';
import MainLayout from '@/components/layout/mainLayout';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { calculateBalance } from '@/lib/financialUtils';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { financialOperations } from '@/lib/financialOperations';
import { getSupabaseBrowser } from '@/lib/supabaseBrowser';
import { getDivisionColor } from '@/lib/divisionUtils';
import { localDateOnly } from '@/lib/dateOnly';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdownMenu';
import {
  Users,
  Search,
  Filter,
  Edit,
  Loader2,
  AlertCircle,
  Mail,
  Clock,
  ArrowUpCircle,
  Phone,
  DollarSign,
  ChevronDown,
  ChevronUp,
  CheckCircle,
  Download,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { simpleTrialOperations, type EntryData } from '@/lib/trialOperationsSimple';
import { isBillableSelection, isWaitlistedSelection } from '@/lib/selectionStatus';

interface Trial {
  id: string;
  trial_name: string;
  club_name: string;
  location: string;
  start_date: string;
  end_date: string;
  trial_status: string;
}

interface EntryWithSelections extends EntryData {
  amount_paid?: number;
  fees_waived?: boolean; // ✅ ADD THIS
  amount_owed?: number; // ✅ ADD THIS
  entry_selections?: {
    id: string;
    entry_id: string;
    created_at: string;
    trial_round_id: string;
    entry_type: string;
    fee: number;
    running_position: number;
    entry_status: string;
    division?: string;
    trial_rounds?: {
      round_number: number;
      judge_name: string;
      trial_classes?: {
        class_name: string;
        class_level: string;
        trial_days?: {
          day_number: number;
          trial_date: string;
        };
      };
    };
  }[];
}

interface GroupedEntry {
  cwags_number: string;
  handler_name: string;
  dog_call_name: string;
  handler_email: string;
  handler_phone: string;
  entry_status: string;
  payment_status: string;
  submitted_at: string;
  is_junior_handler: boolean;
  total_fee: number;
  amount_paid: number;
  fees_waived: boolean;
  amount_owed: number;
  entry_selections: {
    id: string;
    entry_id: string;
    created_at: string;
    trial_round_id: string;
    entry_type: string;
    fee: number;
    running_position: number;
    entry_status: string;
    class_display: string;
    day_info: string;
    division?: string;
  }[];
  entry_ids: string[];
  registration_pending: boolean;
}

interface EntryStats {
  total: number;
  byStatus: Record<string, number>;
  byPayment: Record<string, number>;
}
// Helper function to get class order for sorting
const getClassOrder = (className: string): number => {
  const classOrder = [
    'Patrol 1',
    'Detective 2',
    'Investigator 3',
    'Super Sleuth',
    'Private Investigator',
    'Detective Diversions',
    'Ranger 1',
    'Ranger 2',
    'Ranger 3',
    'Ranger 4',
    'Ranger 5',
    'Dasher 3',
    'Dasher 4',
    'Dasher 5',
    'Dasher 6',
    'Obedience 1',
    'Obedience 2',
    'Obedience 3',
    'Obedience 4',
    'Obedience 5',
    'Starter',
    'Advanced',
    'Pro',
    'ARF',
    'Zoom 1',
    'Zoom 1.5',
    'Zoom 2',
    'Games 1',
    'Games 2',
    'Games 3',
    'Games 4',
  ];

  const index = classOrder.indexOf(className);
  return index === -1 ? 999 : index;
};

export default function TrialEntriesPage() {
  const router = useRouter();
  const params = useParams();
  const trialId = params.trialId as string;
  const supabase = getSupabaseBrowser();
  const [trial, setTrial] = useState<Trial | null>(null);
  const [entries, setEntries] = useState<EntryWithSelections[]>([]);
  const [groupedEntries, setGroupedEntries] = useState<GroupedEntry[]>([]);
  const [filteredEntries, setFilteredEntries] = useState<GroupedEntry[]>([]);
  const [entryStats, setEntryStats] = useState<EntryStats>({
    total: 0,
    byStatus: {},
    byPayment: {},
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [promotingSelectionId, setPromotingSelectionId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<GroupedEntry | null>(null);
  const [deleteStep, setDeleteStep] = useState<1 | 2>(1);
  const [deleteConfirmation, setDeleteConfirmation] = useState('');
  const [deletingEntry, setDeletingEntry] = useState(false);
  const [registrationTarget, setRegistrationTarget] = useState<GroupedEntry | null>(null);
  const [officialCwagsNumber, setOfficialCwagsNumber] = useState('');
  const [savingRegistrationNumber, setSavingRegistrationNumber] = useState(false);
  const deleteRequestInFlight = useRef(false);

  // NEW: State for tracking expanded entries
  const [expandedEntries, setExpandedEntries] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (trialId) {
      loadTrialAndEntries();
    }
  }, [trialId]);

  useEffect(() => {
    processGroupedEntries();
  }, [entries]);

  useEffect(() => {
    filterEntries();
  }, [groupedEntries, searchTerm, statusFilter]);

  // NEW: Toggle function for expanding/collapsing entries
  const toggleExpanded = (cwagsNumber: string) => {
    setExpandedEntries((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(cwagsNumber)) {
        newSet.delete(cwagsNumber);
      } else {
        newSet.add(cwagsNumber);
      }
      return newSet;
    });
  };

  const closeDeleteDialog = () => {
    if (deletingEntry) return;
    setDeleteTarget(null);
    setDeleteStep(1);
    setDeleteConfirmation('');
  };

  const deleteEntryPermanently = async () => {
    if (!deleteTarget || deleteConfirmation !== 'DELETE' || deleteRequestInFlight.current) return;
    try {
      deleteRequestInFlight.current = true;
      setDeletingEntry(true);
      const { data, error: sessionError } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (sessionError || !token) throw new Error('Your session has expired. Please sign in again.');

      const response = await fetch(`/api/trials/${trialId}/entries/delete`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entryIds: deleteTarget.entry_ids,
          confirmation: deleteConfirmation,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Failed to delete entry.');

      setDeleteTarget(null);
      setDeleteStep(1);
      setDeleteConfirmation('');
      await loadTrialAndEntries();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete entry.');
    } finally {
      deleteRequestInFlight.current = false;
      setDeletingEntry(false);
    }
  };

  const loadTrialAndEntries = async () => {
    try {
      setLoading(true);
      setError(null);

      console.log('Loading trial and entries for ID:', trialId);

      // Load trial info
      const trialResult = await simpleTrialOperations.getTrial(trialId);
      if (!trialResult.success) {
        throw new Error('Failed to load trial data');
      }

      // Load entries with selections
      const entriesResult = await simpleTrialOperations.getTrialEntriesWithSelections(trialId);
      if (!entriesResult.success) {
        throw new Error('Failed to load entries data');
      }

      // Load entry statistics
      const statsResult = await simpleTrialOperations.getTrialEntryStats(trialId);
      const stats = statsResult.success
        ? statsResult.data
        : { total: 0, byStatus: {}, byPayment: {} };

      setTrial(trialResult.data);
      setEntries(entriesResult.data || []);
      setEntryStats(stats);

      console.log('Trial and entries loaded successfully');
    } catch (err) {
      console.error('Error loading trial and entries:', err);
      setError(err instanceof Error ? err.message : 'Failed to load trial and entries');
    } finally {
      setLoading(false);
    }
  };

  const processGroupedEntries = () => {
    // Group entries by cwags_number
    const grouped: Record<string, GroupedEntry> = {};

    entries.forEach((entry) => {
      const cwagsNumber = entry.cwags_number;

      if (!grouped[cwagsNumber]) {
        // Create new grouped entry
        grouped[cwagsNumber] = {
          cwags_number: cwagsNumber,
          handler_name: entry.handler_name,
          dog_call_name: entry.dog_call_name,
          handler_email: entry.handler_email,
          handler_phone: entry.handler_phone,
          entry_status: entry.entry_status,
          payment_status: entry.payment_status,
          submitted_at: entry.submitted_at || '',
          is_junior_handler: entry.is_junior_handler,
          total_fee: 0,
          amount_paid: 0,
          fees_waived: entry.fees_waived || false,
          amount_owed: 0,
          entry_selections: [],
          entry_ids: [],
          registration_pending: entry.registration_pending === true || /^PENDING-/i.test(cwagsNumber),
        };
      }

      // Add this entry's ID to the group
      grouped[cwagsNumber].entry_ids.push(entry.id!);

      // The saved summary includes package and variable-pricing discounts.
      // A legitimate zero must remain zero, so only calculate from selections
      // for legacy rows where amount_owed is missing.
      const legacySelectionFee = (entry.entry_selections || [])
        .filter((selection) => isBillableSelection(selection.entry_status))
        .reduce((total, selection) => total + Number(selection.fee || 0), 0);
      const savedEntryFee =
        entry.amount_owed === null || entry.amount_owed === undefined
          ? legacySelectionFee
          : Number(entry.amount_owed);
      grouped[cwagsNumber].total_fee += entry.fees_waived ? 0 : savedEntryFee;
      grouped[cwagsNumber].amount_owed += entry.fees_waived ? 0 : savedEntryFee;
      grouped[cwagsNumber].amount_paid += Number(entry.amount_paid || 0);

      // ✅ SORT entry selections by day number, then by class order
      const sortedSelections = entry.entry_selections
        ? [...entry.entry_selections].sort((a, b) => {
            if (isWaitlistedSelection(a.entry_status) && isWaitlistedSelection(b.entry_status)) {
              const chronology = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
              return chronology || a.id.localeCompare(b.id);
            }
            // First sort by day number
            const dayA = a.trial_rounds?.trial_classes?.trial_days?.day_number || 0;
            const dayB = b.trial_rounds?.trial_classes?.trial_days?.day_number || 0;

            if (dayA !== dayB) {
              return dayA - dayB;
            }

            // Then sort by class order
            const classNameA = a.trial_rounds?.trial_classes?.class_name || '';
            const classNameB = b.trial_rounds?.trial_classes?.class_name || '';
            const orderA = getClassOrder(classNameA);
            const orderB = getClassOrder(classNameB);

            if (orderA !== orderB) {
              return orderA - orderB;
            }

            // Finally sort by round number
            const roundA = a.trial_rounds?.round_number || 1;
            const roundB = b.trial_rounds?.round_number || 1;
            return roundA - roundB;
          })
        : [];

      // Add all sorted entry selections to the group
      if (sortedSelections.length > 0) {
        sortedSelections.forEach((selection) => {
          const dayInfo = selection.trial_rounds?.trial_classes?.trial_days
            ? `Day ${selection.trial_rounds.trial_classes.trial_days.day_number}`
            : 'Day 1';

          const className = selection.trial_rounds?.trial_classes?.class_name || 'Unknown Class';
          const roundNumber = selection.trial_rounds?.round_number || 1;

          grouped[cwagsNumber].entry_selections.push({
            id: selection.id,
            entry_id: entry.id!,
            created_at: selection.created_at,
            trial_round_id: selection.trial_round_id,
            entry_type: selection.entry_type,
            fee: selection.fee,
            running_position: selection.running_position,
            entry_status: selection.entry_status,
            class_display: `${className} - R${roundNumber}`,
            day_info: dayInfo,
            division: selection.division,
          });

        });
      }
    });

    const groupedInWaitlistOrder = Object.values(grouped).sort((a, b) => {
      const firstWaitlistedA = a.entry_selections
        .filter((selection) => isWaitlistedSelection(selection.entry_status))
        .map((selection) => new Date(selection.created_at).getTime())
        .sort((left, right) => left - right)[0];
      const firstWaitlistedB = b.entry_selections
        .filter((selection) => isWaitlistedSelection(selection.entry_status))
        .map((selection) => new Date(selection.created_at).getTime())
        .sort((left, right) => left - right)[0];

      if (firstWaitlistedA !== undefined && firstWaitlistedB !== undefined) {
        return firstWaitlistedA - firstWaitlistedB || a.cwags_number.localeCompare(b.cwags_number);
      }
      return 0;
    });
    setGroupedEntries(groupedInWaitlistOrder);
  };

  const filterEntries = () => {
    let filtered = groupedEntries;

    // Search filter
    if (searchTerm) {
      filtered = filtered.filter(
        (entry) =>
          entry.handler_name.toLowerCase().includes(searchTerm.toLowerCase()) ||
          entry.dog_call_name.toLowerCase().includes(searchTerm.toLowerCase()) ||
          entry.cwags_number.toLowerCase().includes(searchTerm.toLowerCase()) ||
          entry.handler_email.toLowerCase().includes(searchTerm.toLowerCase())
      );
    }

    // Status filter
    if (statusFilter !== 'all') {
      filtered = filtered.filter((entry) => entry.entry_status === statusFilter);
    }

    setFilteredEntries(filtered);
  };

  const handleEditEntry = (entry: GroupedEntry) => {
    if (entry.registration_pending) {
      router.push(
        `/entries/${trialId}?pending=true&edit=true&entryId=${encodeURIComponent(entry.entry_ids[0])}`
      );
      return;
    }
    router.push(`/entries/${trialId}?cwags=${entry.cwags_number}`);
  };

  const handleAddRegistrationNumber = (entry: GroupedEntry) => {
    setRegistrationTarget(entry);
    setOfficialCwagsNumber('');
  };

  const assignOfficialRegistrationNumber = async () => {
    if (!registrationTarget || savingRegistrationNumber) return;
    try {
      setSavingRegistrationNumber(true);
      setError(null);
      const response = await authenticatedFetch(
        `/api/trials/${trialId}/entries/${registrationTarget.entry_ids[0]}/registration-number`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ official_cwags_number: officialCwagsNumber.trim() }),
        }
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Unable to update the C-WAGS number.');
      setRegistrationTarget(null);
      setOfficialCwagsNumber('');
      await loadTrialAndEntries();
    } catch (assignError) {
      setError(assignError instanceof Error ? assignError.message : 'Unable to update the C-WAGS number.');
    } finally {
      setSavingRegistrationNumber(false);
    }
  };

  const getAuthorizationHeader = async () => {
    let {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session) throw new Error('Not authenticated');

    // Native confirmation dialogs pause the browser event loop, which can
    // prevent Supabase's automatic token refresh. Refresh proactively when
    // the access token is close to expiry before a protected mutation.
    const expiresWithinOneMinute =
      !session.expires_at || session.expires_at * 1000 <= Date.now() + 60_000;
    if (expiresWithinOneMinute) {
      const { data, error } = await supabase.auth.refreshSession();
      if (error || !data.session) throw new Error('Your session expired. Please sign in again.');
      session = data.session;
    }
    return { Authorization: `Bearer ${session.access_token}` };
  };

  const authenticatedFetch = async (url: string, init: RequestInit) => {
    let authHeader = await getAuthorizationHeader();
    let response = await fetch(url, {
      ...init,
      headers: { ...authHeader, ...(init.headers || {}) },
    });

    // A token can expire while a confirmation dialog is open. Refresh once
    // and retry the same idempotency-protected server operation.
    if (response.status === 401) {
      const { data, error } = await supabase.auth.refreshSession();
      if (error || !data.session) return response;
      authHeader = { Authorization: `Bearer ${data.session.access_token}` };
      response = await fetch(url, {
        ...init,
        headers: { ...authHeader, ...(init.headers || {}) },
      });
    }

    return response;
  };

  const updateEntryStatus = async (
    entryId: string,
    status: 'confirmed' | 'waitlisted' | 'withdrawn',
    successMessage: string
  ) => {
    const authHeader = await getAuthorizationHeader();
    const response = await fetch(`/api/trials/${trialId}/entries/${entryId}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader },
      body: JSON.stringify({ status }),
    });

    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Failed to update entry status');

    alert(successMessage);
    await loadTrialAndEntries();
  };

  const confirmEntry = async (entryId: string, handlerName: string, dogName: string) => {
    if (!confirm(`Confirm entry for ${handlerName} - ${dogName}?`)) return;

    try {
      await updateEntryStatus(entryId, 'confirmed', 'Entry confirmed successfully!');
    } catch (err) {
      console.error('Error confirming entry:', err);
      alert(err instanceof Error ? err.message : 'Failed to confirm entry');
    }
  };

  const waitlistEntry = async (entryId: string, handlerName: string, dogName: string) => {
    if (!confirm(`Move entry to waitlist for ${handlerName} - ${dogName}?`)) return;

    try {
      await updateEntryStatus(entryId, 'waitlisted', 'Entry moved to waitlist successfully!');
    } catch (err) {
      console.error('Error waitlisting entry:', err);
      alert(err instanceof Error ? err.message : 'Failed to waitlist entry');
    }
  };

  const promoteWaitlistedSelection = async (
    entryId: string,
    selectionId: string,
    classDisplay: string
  ) => {
    if (!confirm(`Promote ${classDisplay} from the waitlist?`)) return;

    const submitPromotion = async (increaseCapacity: boolean) => {
      return authenticatedFetch(
        `/api/trials/${trialId}/entries/${entryId}/selections/${selectionId}/promote`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ increaseCapacity }),
        }
      );
    };

    setPromotingSelectionId(selectionId);
    try {
      let response = await submitPromotion(false);
      let result = await response.json();

      if (response.status === 409 && result.code === 'ROUND_FULL') {
        const increaseCapacity = confirm(
          `${classDisplay} is full. Increase this round's capacity by one and promote this selection?`
        );
        if (!increaseCapacity) return;
        response = await submitPromotion(true);
        result = await response.json();
      }

      if (!response.ok) {
        const diagnostic = result.code ? ` (${result.code})` : '';
        throw new Error(`${result.error || 'Failed to promote waitlisted round'}${diagnostic}`);
      }

      alert(`${classDisplay} was promoted successfully.`);
      await loadTrialAndEntries();
    } catch (err) {
      console.error('Error promoting waitlisted round:', err);
      alert(err instanceof Error ? err.message : 'Failed to promote waitlisted round');
    } finally {
      setPromotingSelectionId(null);
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'submitted':
        return 'bg-orange-100 text-orange-800 border-orange-200';
      case 'confirmed':
        return 'bg-green-100 text-green-800 border-green-200';
      case 'withdrawn':
        return 'bg-red-100 text-red-800 border-red-200';
      case 'waitlisted':
        return 'bg-yellow-100 text-yellow-800 border-yellow-200';
      default:
        return 'bg-gray-100 text-gray-800 border-gray-200';
    }
  };

  const getPaymentStatusColor = (status: string) => {
    switch (status) {
      case 'paid':
        return 'bg-green-100 text-green-800';
      case 'pending':
        return 'bg-yellow-100 text-yellow-800';
      case 'refunded':
        return 'bg-purple-100 text-purple-800';
      default:
        return 'bg-gray-100 text-gray-800';
    }
  };

  const getEntryTypeColor = (type: string) => {
    switch (type.toLowerCase()) {
      case 'feo':
        return 'bg-purple-100 text-purple-800 border-purple-200';
      default:
        return 'bg-blue-100 text-blue-800 border-blue-200';
    }
  };

  const formatDate = (dateString: string) => {
    if (!dateString) return 'N/A';

    // Check if it's a date-only string (YYYY-MM-DD) or datetime
    if (dateString.includes('T') || dateString.includes(' ')) {
      // Has time component, use directly
      return new Date(dateString).toLocaleDateString('en-CA', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    }

    // Date only - use noon trick
    const parts = dateString.split('-');
    const date = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]), 12, 0, 0);

    return date.toLocaleDateString('en-CA', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  };

  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('en-CA', {
      style: 'currency',
      currency: 'CAD',
    }).format(amount);
  };

  const exportToExcel = async () => {
    try {
      // Get financial data grouped by owner (this has correct balance calculation)
      const financialsResult = await financialOperations.getCompetitorFinancials(trialId);

      if (!financialsResult.success || !financialsResult.data) {
        alert('Failed to load financial data for export');
        return;
      }

      const competitors = financialsResult.data;

      const entriesById = new Map(entries.map((entry) => [entry.id!, entry]));

      const headers = [
        'Handler Name',
        'Email',
        'Phone',
        'Dogs (Runs)',
        'Total Runs',
        'Amount Owing',
      ];

      const rows = competitors.map((comp) => {
        const contactEntry = (comp.entry_ids || [comp.entry_id])
          .map((entryId) => entriesById.get(entryId))
          .find(Boolean);
        const contact = {
          email: contactEntry?.handler_email || 'N/A',
          phone: contactEntry?.handler_phone || 'N/A',
        };

        const dogsWithRuns = (comp.dogs || [])
          .map((dog: any) => {
            const totalRuns = dog.regular_runs + dog.feo_runs;
            return `${dog.dog_call_name} (${totalRuns})`;
          })
          .join(' ');

        const totalRuns =
          comp.regular_runs + comp.feo_runs + comp.waived_regular_runs + comp.waived_feo_runs;

        const balance = calculateBalance(comp.amount_owed, comp.amount_paid);

        return [comp.handler_name, contact.email, contact.phone, dogsWithRuns, totalRuns, balance];
      });

      const XLSX = await import('xlsx-js-style');

      const worksheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);

      // Auto column widths — scale header length for 14pt vs default 11pt font
      const HEADER_FONT_SCALE = 14 / 11;
      worksheet['!cols'] = headers.map((header, colIdx) => {
        const dataMaxLen = Math.max(...rows.map((row) => String(row[colIdx] ?? '').length));
        const headerLen = Math.ceil(header.length * HEADER_FONT_SCALE);
        return { wch: Math.max(headerLen + 2, dataMaxLen + 2, 10) };
      });

      // Header row: bold, size 14, centered, shrink-to-fit
      worksheet['!rows'] = [{ hpt: 42 }];
      const headerStyle = {
        font: { bold: true, sz: 14, name: 'Calibri' },
        alignment: { horizontal: 'center', vertical: 'center', shrinkToFit: true },
      };
      ['A', 'B', 'C', 'D', 'E', 'F'].forEach((col) => {
        const addr = `${col}1`;
        if (!worksheet[addr]) worksheet[addr] = { v: '', t: 's' };
        worksheet[addr].s = headerStyle;
      });

      // Col C: text format (phone numbers), Col F: currency 2dp
      rows.forEach((_, idx) => {
        const rowNum = idx + 2;
        const phoneCell = worksheet[`C${rowNum}`];
        if (phoneCell) phoneCell.z = '@';
        const currCell = worksheet[`F${rowNum}`];
        if (currCell) currCell.z = '"$"#,##0.00';
      });

      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Entries');

      const filename = `${trial?.trial_name || 'trial'}_entries_${localDateOnly()}.xlsx`;
      XLSX.writeFile(workbook, filename);
    } catch (error) {
      console.error('Error exporting to Excel:', error);
      alert('Failed to export Excel');
    }
  };

  if (loading) {
    return (
      <MainLayout title="Loading Entries...">
        <div className="max-w-7xl mx-auto">
          <div className="flex items-center justify-center py-12">
            <div className="text-center">
              <Loader2 className="w-8 h-8 animate-spin mx-auto mb-4 text-orange-600" />
              <p className="text-gray-600">Loading entries...</p>
            </div>
          </div>
        </div>
      </MainLayout>
    );
  }

  if (error || !trial) {
    return (
      <MainLayout title="Entries Not Found">
        <div className="max-w-7xl mx-auto">
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>
              {error || 'Trial not found or you may not have permission to view entries.'}
            </AlertDescription>
          </Alert>
        </div>
      </MainLayout>
    );
  }

  return (
    <MainLayout title={`Entries - ${trial.trial_name}`}>
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold text-gray-900">{trial.trial_name}</h1>
            <p className="text-gray-600">{trial.location}</p>
          </div>
        </div>

        {/* Stats Cards */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <Card>
            <CardContent className="p-4 text-center">
              <div className="text-2xl font-bold text-orange-600">{entryStats.total}</div>
              <div className="text-sm text-gray-600">Total Entries</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4 text-center">
              <div className="text-2xl font-bold text-green-600">
                {entryStats.byStatus?.confirmed || 0}
              </div>
              <div className="text-sm text-gray-600">Confirmed</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4 text-center">
              <div className="text-2xl font-bold text-yellow-600">
                {entryStats.byStatus?.submitted || 0}
              </div>
              <div className="text-sm text-gray-600">Pending Review</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4 text-center">
              <div className="text-2xl font-bold text-purple-600">
                {entryStats.byPayment?.paid || 0}
              </div>
              <div className="text-sm text-gray-600">Paid Entries</div>
            </CardContent>
          </Card>
        </div>

        {/* Error Display */}
        {error && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {/* Actions and Filters */}
        <div className="flex flex-col sm:flex-row gap-4 justify-between items-start sm:items-center">
          <div className="flex flex-col sm:flex-row gap-3 flex-1">
            <div className="relative flex-1 max-w-md">
              <Search className="absolute left-3 top-3 h-4 w-4 text-gray-400" />
              <Input
                placeholder="Search entries..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="pl-10"
              />
            </div>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="flex items-center space-x-2">
                  <Filter className="h-4 w-4" />
                  <span>Status: {statusFilter === 'all' ? 'All' : statusFilter}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="bg-white">
                <DropdownMenuLabel>Filter by Status</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => setStatusFilter('all')}>
                  All Entries
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setStatusFilter('submitted')}>
                  Submitted
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setStatusFilter('confirmed')}>
                  Confirmed
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setStatusFilter('withdrawn')}>
                  Withdrawn
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setStatusFilter('waitlisted')}>
                  Waitlisted
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          <div className="flex space-x-2">
            <Button onClick={exportToExcel}>
              <Download className="h-4 w-4 mr-2" />
              Export to Excel
            </Button>
            <Button
              onClick={() => {
                const entryLink = `${window.location.origin}/entries/${trialId}`;
                navigator.clipboard.writeText(entryLink).then(() => {
                  alert('Entry link copied to clipboard!');
                });
              }}
            >
              Copy Entry Link
            </Button>
          </div>
        </div>

        {/* Entries List */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center space-x-2">
              <Users className="h-5 w-5" />
              <span>Trial Entries ({filteredEntries.length})</span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            {filteredEntries.length === 0 ? (
              <div className="text-center py-8">
                <Users className="h-12 w-12 text-gray-300 mx-auto mb-4" />
                <h3 className="text-lg font-medium text-gray-900 mb-2">
                  {groupedEntries.length === 0 ? 'No entries yet' : 'No entries match your filters'}
                </h3>
                <p className="text-gray-600 mb-4">
                  {groupedEntries.length === 0
                    ? 'Entries will appear here once competitors register.'
                    : 'Try adjusting your search or filter criteria.'}
                </p>
                {groupedEntries.length > 0 && filteredEntries.length === 0 && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setSearchTerm('');
                      setStatusFilter('all');
                    }}
                  >
                    Clear Filters
                  </Button>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                {filteredEntries.map((entry) => {
                  const isExpanded = expandedEntries.has(entry.cwags_number);
                  const waitlistedSelectionCount = entry.entry_selections.filter(
                    (selection) => isWaitlistedSelection(selection.entry_status)
                  ).length;

                  return (
                    <div
                      key={entry.cwags_number}
                      className="border rounded-lg p-6 hover:bg-gray-50 transition-colors"
                    >
                      {/* Team Header */}
                      <div className="flex items-start justify-between mb-4">
                        <div className="flex-1">
                          <div className="flex items-center space-x-4 mb-3">
                            <div>
                              <h3 className="font-semibold text-gray-900 text-lg">
                                {entry.handler_name} • {entry.dog_call_name}
                              </h3>
                              <p className="text-sm text-gray-600">
                                Registration: {entry.cwags_number}
                              </p>
                            </div>
                            <div className="flex items-center space-x-2">
                              <div className="flex items-center gap-2">
                                <Badge className={`${getStatusColor(entry.entry_status)} border`}>
                                  {entry.entry_status}
                                </Badge>

                                {waitlistedSelectionCount > 0 && (
                                  <Badge className="bg-yellow-100 text-yellow-900 border border-yellow-300">
                                    <Clock className="h-3 w-3 mr-1" />
                                    {waitlistedSelectionCount} round
                                    {waitlistedSelectionCount === 1 ? '' : 's'} waitlisted
                                  </Badge>
                                )}

                                {/* Buttons for SUBMITTED entries */}
                                {entry.entry_status === 'submitted' && (
                                  <div className="flex gap-1">
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() =>
                                        confirmEntry(
                                          entry.entry_ids[0],
                                          entry.handler_name,
                                          entry.dog_call_name
                                        )
                                      }
                                      className="h-6 px-2 py-0 text-xs bg-green-50 hover:bg-green-100 text-green-700 border-green-300"
                                    >
                                      <CheckCircle className="h-3 w-3 mr-1" />
                                      Confirm
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() =>
                                        waitlistEntry(
                                          entry.entry_ids[0],
                                          entry.handler_name,
                                          entry.dog_call_name
                                        )
                                      }
                                      className="h-6 px-2 py-0 text-xs bg-yellow-50 hover:bg-yellow-100 text-yellow-700 border-yellow-300"
                                    >
                                      <Clock className="h-3 w-3 mr-1" />
                                      Waitlist
                                    </Button>
                                  </div>
                                )}

                                {/* Button for WAITLISTED entries */}
                                {entry.entry_status === 'waitlisted' && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => toggleExpanded(entry.cwags_number)}
                                    className="h-6 px-2 py-0 text-xs bg-blue-50 hover:bg-blue-100 text-blue-700 border-blue-300"
                                  >
                                    <ArrowUpCircle className="h-3 w-3 mr-1" />
                                    View Waitlisted Rounds
                                  </Button>
                                )}
                              </div>
                              <Badge className={getPaymentStatusColor(entry.payment_status)}>
                                {entry.payment_status}
                              </Badge>
                              {entry.is_junior_handler && (
                                <Badge
                                  variant="outline"
                                  className="bg-orange-50 text-orange-700 border-orange-200"
                                >
                                  Junior Handler
                                </Badge>
                              )}
                              {/* Show unique divisions */}
                              {(() => {
                                const divisions = [
                                  ...new Set(
                                    entry.entry_selections
                                      .map((sel) => sel.division)
                                      .filter((div) => div != null)
                                  ),
                                ];

                                return divisions.map((division: string) => (
                                  <Badge key={division} className={getDivisionColor(division)}>
                                    Div {division}
                                  </Badge>
                                ));
                              })()}
                            </div>
                          </div>

                          {/* PROMINENT EMAIL AND AMOUNT OWED */}
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-3">
                            <div className="flex items-center gap-2 p-3 bg-blue-50 rounded-lg border border-blue-200">
                              <Mail className="h-5 w-5 text-blue-600 flex-shrink-0" />
                              <div className="min-w-0">
                                <p className="text-xs font-medium text-blue-900 mb-0.5">Email</p>
                                <p className="text-sm text-blue-700 truncate">
                                  {entry.handler_email}
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 p-3 bg-green-50 rounded-lg border border-green-200">
                              <DollarSign className="h-5 w-5 text-green-600 flex-shrink-0" />
                              <div>
                                <p className="text-xs font-medium text-green-900 mb-0.5">
                                  Entry Fee
                                </p>
                                <p className="text-lg font-bold text-green-700">
                                  {formatCurrency(entry.total_fee)}
                                </p>
                                <p className="text-xs text-green-600 mt-0.5">
                                  {entry.entry_selections.length} run
                                  {entry.entry_selections.length !== 1 ? 's' : ''}
                                </p>
                              </div>
                            </div>
                          </div>

                          {/* Phone */}
                          <div className="flex items-center gap-2 text-sm text-gray-600">
                            <Phone className="h-4 w-4" />
                            <span>{entry.handler_phone}</span>
                          </div>
                        </div>

                        {/* Edit button */}
                        <div className="flex items-center space-x-2 ml-4">
                          <Button variant="outline" size="sm" onClick={() => handleEditEntry(entry)}>
                            <Edit className="h-4 w-4 mr-1" />
                            Edit Entry
                          </Button>
                          {entry.registration_pending && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleAddRegistrationNumber(entry)}
                            >
                              <UserPlus className="h-4 w-4 mr-1" />
                              Add C-WAGS Number
                            </Button>
                          )}
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setDeleteTarget(entry);
                              setDeleteStep(1);
                              setDeleteConfirmation('');
                            }}
                            className="text-red-700 border-red-300 hover:bg-red-50"
                          >
                            <Trash2 className="h-4 w-4 mr-1" />
                            Delete Entry
                          </Button>
                        </div>
                      </div>

                      {/* Entry Summary & Collapse Toggle */}
                      <div className="flex items-center justify-between pt-4 border-t border-gray-200">
                        <div className="text-sm text-gray-600">
                          <span className="font-medium">{entry.entry_selections.length}</span> class
                          selections
                          {entry.amount_paid > 0 && (
                            <span className="ml-4">
                              Paid:{' '}
                              <span className="font-medium text-green-600">
                                {formatCurrency(entry.amount_paid)}
                              </span>
                            </span>
                          )}
                        </div>

                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => toggleExpanded(entry.cwags_number)}
                          className="flex items-center gap-2"
                        >
                          {isExpanded ? (
                            <>
                              <ChevronUp className="h-4 w-4" />
                              Hide Selections
                            </>
                          ) : (
                            <>
                              <ChevronDown className="h-4 w-4" />
                              View Selections
                            </>
                          )}
                        </Button>
                      </div>

                      {/* COLLAPSIBLE Class Selections */}
                      {isExpanded && (
                        <div className="mt-4 pt-4 border-t">
                          <div className="flex items-center justify-between gap-3 mb-3">
                            <p className="text-sm font-medium text-gray-700">Class Selections:</p>
                            {waitlistedSelectionCount > 0 && (
                              <p className="text-xs font-medium text-yellow-800">
                                Use Promote Round beside each waitlisted selection when space is available.
                              </p>
                            )}
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            {entry.entry_selections.map((selection, index) => (
                              <div
                                key={index}
                                className="flex items-center justify-between p-3 bg-gray-50 rounded-lg"
                              >
                                <div className="flex items-center space-x-3">
                                  <Badge
                                    className={`${getEntryTypeColor(selection.entry_type)} border text-xs`}
                                  >
                                    {selection.entry_type.toUpperCase()}
                                  </Badge>
                                  <div>
                                    <p className="text-sm font-medium">
                                      {selection.day_info} - {selection.class_display}
                                    </p>
                                    <p className="text-xs text-gray-500">
                                      Running Position:{' '}
                                      {selection.running_position == null
                                        ? 'Unassigned'
                                        : `#${selection.running_position}`}{' '}
                                      • Status:{' '}
                                      {selection.entry_status}
                                    </p>
                                  </div>
                                </div>
                                <div className="flex items-center gap-2">
                                  {isWaitlistedSelection(selection.entry_status) && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() =>
                                        promoteWaitlistedSelection(
                                          selection.entry_id,
                                          selection.id,
                                          selection.class_display
                                        )
                                      }
                                      className="h-7 px-2 text-xs bg-blue-50 hover:bg-blue-100 text-blue-700 border-blue-300"
                                      disabled={promotingSelectionId === selection.id}
                                    >
                                      <ArrowUpCircle className="h-3 w-3 mr-1" />
                                      {promotingSelectionId === selection.id ? 'Promoting...' : 'Promote Round'}
                                    </Button>
                                  )}
                                  <div className="text-sm font-medium text-gray-900">
                                    {isWaitlistedSelection(selection.entry_status)
                                      ? `${formatCurrency(selection.fee)} if promoted`
                                      : formatCurrency(selection.fee)}
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        <Dialog
          open={Boolean(registrationTarget)}
          onOpenChange={(open) => {
            if (!open && !savingRegistrationNumber) {
              setRegistrationTarget(null);
              setOfficialCwagsNumber('');
            }
          }}
        >
          <DialogContent className="bg-white">
            <DialogHeader>
              <DialogTitle>Add the official C-WAGS number</DialogTitle>
              <DialogDescription>
                This updates the existing entry in place. Its selections, running positions, fees, payments, and scores are retained.
              </DialogDescription>
            </DialogHeader>
            {registrationTarget && (
              <div className="space-y-4">
                <div className="rounded-lg border border-purple-200 bg-purple-50 p-4">
                  <p className="font-semibold">{registrationTarget.handler_name} • {registrationTarget.dog_call_name}</p>
                  <p className="text-sm text-gray-700">Current reference: {registrationTarget.cwags_number}</p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="official-cwags-number">Official C-WAGS number</Label>
                  <Input
                    id="official-cwags-number"
                    value={officialCwagsNumber}
                    onChange={(event) => setOfficialCwagsNumber(event.target.value)}
                    placeholder="26-1234-01"
                    className="bg-white"
                    disabled={savingRegistrationNumber}
                  />
                </div>
              </div>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={() => setRegistrationTarget(null)} disabled={savingRegistrationNumber}>Cancel</Button>
              <Button onClick={assignOfficialRegistrationNumber} disabled={savingRegistrationNumber || !/^\d{2}-\d{4}-\d{2}$/.test(officialCwagsNumber.trim())}>
                {savingRegistrationNumber && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                Save Number
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={Boolean(deleteTarget)} onOpenChange={(open) => !open && closeDeleteDialog()}>
          <DialogContent className="bg-white">
            <DialogHeader>
              <DialogTitle className="text-red-700">
                {deleteStep === 1 ? 'Delete this entry?' : 'Final deletion confirmation'}
              </DialogTitle>
              <DialogDescription>
                {deleteStep === 1
                  ? 'This permanently removes the entry and its class selections, scores, and payment records.'
                  : 'This cannot be undone. A historical deletion record will remain in the Activity Journal.'}
              </DialogDescription>
            </DialogHeader>

            {deleteTarget && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-4 space-y-1">
                <p className="font-semibold">{deleteTarget.handler_name} • {deleteTarget.dog_call_name}</p>
                <p className="text-sm">C-WAGS: {deleteTarget.cwags_number}</p>
                <p className="text-sm">{deleteTarget.entry_selections.length} class selection(s)</p>
                <p className="text-sm">Paid: {formatCurrency(deleteTarget.amount_paid)}</p>
              </div>
            )}

            {deleteStep === 2 && (
              <div className="space-y-2">
                <Label htmlFor="delete-confirmation">
                  Type <strong>DELETE</strong> to confirm
                </Label>
                <Input
                  id="delete-confirmation"
                  value={deleteConfirmation}
                  onChange={(event) => setDeleteConfirmation(event.target.value.toUpperCase())}
                  autoComplete="off"
                  disabled={deletingEntry}
                  className="bg-white"
                />
              </div>
            )}

            <DialogFooter>
              <Button variant="outline" onClick={closeDeleteDialog} disabled={deletingEntry}>Cancel</Button>
              {deleteStep === 1 ? (
                <Button variant="destructive" onClick={() => setDeleteStep(2)}>Continue</Button>
              ) : (
                <Button
                  variant="destructive"
                  onClick={deleteEntryPermanently}
                  disabled={deleteConfirmation !== 'DELETE' || deletingEntry}
                >
                  {deletingEntry ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Trash2 className="h-4 w-4 mr-2" />}
                  Permanently Delete Entry
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </MainLayout>
  );
}
