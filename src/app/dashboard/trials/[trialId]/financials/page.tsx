'use client';

import React, { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import MainLayout from '@/components/layout/mainLayout';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  DollarSign,
  Plus,
  Trash2,
  Save,
  ArrowLeft,
  TrendingUp,
  TrendingDown,
  AlertCircle,
  CheckCircle,
  Loader2,
  CreditCard,
  Calculator,
  Ban,
  Download,
  Edit2,
  RefreshCcw,
} from 'lucide-react';
import {
  financialOperations,
  type TrialExpense,
  type CompetitorFinancial,
} from '@/lib/financialOperations';
import { breakEvenOperations, type BreakEvenConfig } from '@/lib/breakEvenOperations';
import { getSupabaseBrowser } from '@/lib/supabaseBrowser';
import { dateOnlyValue, formatDateOnly, localDateOnly } from '@/lib/dateOnly';
import {
  calculateNetWaivedAmount,
  calculateWaivedRegularCwagsCost,
  summarizeRunAccounting,
} from '@/lib/waivedRunAccounting';

const supabase = getSupabaseBrowser();

async function getFinancialApiHeaders() {
  const { data, error } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (error || !token) throw new Error('Your administrator session has expired');
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

const EXPENSE_CATEGORIES = [
  'Hall Rental',
  'Judge Fees',
  'Ribbons',
  'Insurance',
  'Cleaning',
  'Food',
  'Theme Materials',
  'Fuel Reimbursement',
  'Other',
];

const PAYMENT_METHODS = [
  'Cash',
  'Check',
  'E-Transfer',
  'Credit Card',
  'Debit Card',
  'PayPal',
  'Venmo',
  'Other',
];

type TrialJudgeRunCount = {
  name: string;
  runsJudged: number;
};

/**
 * Existing Judge Fees marked "Per Run" are operating costs, not fixed costs.
 * Until the optional per-class-rate feature is ready, allocate their actual
 * total across all judged runs as a weighted trial average for break-even.
 */
function calculatePerRunJudgeCosts(
  expenses: TrialExpense[],
  trialJudges: TrialJudgeRunCount[],
) {
  const normaliseJudgeName = (name: string | null | undefined) =>
    (name || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
  const ratesByJudge = new Map<string, number>();
  expenses
    .filter((expense) => expense.expense_category === 'Judge Fees' && expense.paid_to === 'per_run')
    .forEach((expense) => {
      const name = normaliseJudgeName(expense.description);
      if (!name) return;
      ratesByJudge.set(name, (ratesByJudge.get(name) || 0) + (expense.amount || 0));
    });
  const configuredRateAverage = ratesByJudge.size > 0
    ? [...ratesByJudge.values()].reduce((total, rate) => total + rate, 0) / ratesByJudge.size
    : 0;
  let totalCost = 0;
  let matchedJudgeRuns = 0;
  trialJudges.forEach((judge) => {
    const rate = ratesByJudge.get(normaliseJudgeName(judge.name));
    if (rate === undefined) return;
    totalCost += rate * judge.runsJudged;
    matchedJudgeRuns += judge.runsJudged;
  });
  const totalJudgedRuns = trialJudges.reduce((total, judge) => total + judge.runsJudged, 0);
  return {
    totalCost,
    totalJudgedRuns,
    averagePerRun: matchedJudgeRuns > 0 ? totalCost / matchedJudgeRuns : configuredRateAverage,
  };
}

export default function TrialFinancialsPage() {
  const params = useParams();
  const router = useRouter();
  const trialId = params.trialId as string;

  const [trial, setTrial] = useState<any>(null);
  const [expenses, setExpenses] = useState<TrialExpense[]>([]);
  // Preserve partially typed money such as "0." while the underlying expense
  // remains a numeric value for totals and saving.
  const [expenseAmountDrafts, setExpenseAmountDrafts] = useState<Record<string, string>>({});
  // Judge data for expense rows
  const [trialJudges, setTrialJudges] = useState<TrialJudgeRunCount[]>([]);
  const [competitors, setCompetitors] = useState<CompetitorFinancial[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Tab state
  const [activeTab, setActiveTab] = useState<'expenses' | 'breakeven'>('expenses');

  // Break-even state
  const [breakEvenData, setBreakEvenData] = useState<BreakEvenConfig>({
    trial_id: trialId,
    hall_rental: 0,
    ribbons: 0,
    insurance: 0,
    other_fixed_costs: 0,
    regular_entry_fee: 0,
    regular_cwags_fee: 0,
    regular_judge_fee: 0,
    feo_entry_fee: 0,
    feo_judge_fee: 0,
    judge_volunteer_rate: 0,
    feo_volunteer_rate: 0,
  });

  // Payment modal state
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [selectedCompetitor, setSelectedCompetitor] = useState<CompetitorFinancial | null>(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('');
  const [paymentReceivedBy, setPaymentReceivedBy] = useState('');
  const [paymentDate, setPaymentDate] = useState(localDateOnly());
  const [paymentNotes, setPaymentNotes] = useState('');

  // Edit payment modal states
  const [showEditPaymentModal, setShowEditPaymentModal] = useState(false);
  const [editingPayment, setEditingPayment] = useState<any>(null);
  const [editPaymentAmount, setEditPaymentAmount] = useState('');
  const [editPaymentMethod, setEditPaymentMethod] = useState('');
  const [editPaymentReceivedBy, setEditPaymentReceivedBy] = useState('');
  const [editPaymentDate, setEditPaymentDate] = useState('');
  const [editPaymentNotes, setEditPaymentNotes] = useState('');

  // Refund modal states
  const [showRefundModal, setShowRefundModal] = useState(false);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundMethod, setRefundMethod] = useState('');
  const [refundIssuedBy, setRefundIssuedBy] = useState('');
  const [refundDate, setRefundDate] = useState(localDateOnly());
  const [refundNotes, setRefundNotes] = useState('');

  // Waive fees modal state
  const [showWaiveModal, setShowWaiveModal] = useState(false);
  const [waiveReason, setWaiveReason] = useState('');

  // Judge/Volunteer status tracking
  const [judgeVolunteerStatus, setJudgeVolunteerStatus] = useState<Record<string, boolean>>({});

  useEffect(() => {
    loadData();
  }, [trialId]);

  const loadData = async () => {
    try {
      setLoading(true);
      setError(null);
      const response = await fetch(`/api/trials/${trialId}/financials/summary`, {
        headers: await getFinancialApiHeaders(),
        cache: 'no-store',
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Failed to load financial data');

      setTrial(payload.trial);
      setExpenses(payload.expenses || []);
      setCompetitors(payload.competitors || []);
      setTrialJudges(payload.trialJudges || []);
      setJudgeVolunteerStatus(payload.judgeVolunteerStatus || {});
      if (payload.breakEvenConfig) setBreakEvenData(payload.breakEvenConfig);

      if ((payload.expenses || []).length === 0) {
        initializeDefaultExpenses();
      }
    } catch (err) {
      console.error('Error loading financial data:', err);
      setError(err instanceof Error ? err.message : 'Failed to load data');
    } finally {
      setLoading(false);
    }
  };

  const initializeDefaultExpenses = () => {
    const defaultExpenses: TrialExpense[] = [
      { trial_id: trialId, expense_category: 'Hall Rental', amount: 0 },
      { trial_id: trialId, expense_category: 'Judge Fees', amount: 0, description: 'Judge 1' },
      { trial_id: trialId, expense_category: 'Ribbons', amount: 0 },
      { trial_id: trialId, expense_category: 'Insurance', amount: 0 },
      { trial_id: trialId, expense_category: 'Cleaning', amount: 0 },
      { trial_id: trialId, expense_category: 'Food', amount: 0 },
      { trial_id: trialId, expense_category: 'Theme Materials', amount: 0 },
      { trial_id: trialId, expense_category: 'Fuel Reimbursement', amount: 0 },
      { trial_id: trialId, expense_category: 'Other', amount: 0 },
      { trial_id: trialId, expense_category: 'Other', amount: 0 },
      { trial_id: trialId, expense_category: 'Other', amount: 0 },
    ];
    setExpenses(defaultExpenses);
  };

  const addExpenseRow = (category?: string) => {
    setExpenses([
      ...expenses,
      {
        trial_id: trialId,
        expense_category: category || 'Other',
        amount: 0,
        description:
          category === 'Judge Fees'
            ? `Judge ${expenses.filter((e) => e.expense_category === 'Judge Fees').length + 1}`
            : '',
      },
    ]);
  };

  const updateExpense = (index: number, field: keyof TrialExpense, value: any) => {
    const updated = [...expenses];
    updated[index] = { ...updated[index], [field]: value };
    setExpenses(updated);
  };

  const deleteExpense = async (index: number) => {
    const expense = expenses[index];
    if (expense.id) {
      if (!confirm('Delete this expense?')) return;

      setSaving(true);
      const result = await financialOperations.deleteExpense(expense.id);
      setSaving(false);

      if (!result.success) {
        alert('Failed to delete expense');
        return;
      }
    }

    const updated = expenses.filter((_, i) => i !== index);
    setExpenses(updated);
  };

  const saveExpenses = async () => {
    try {
      setSaving(true);
      setError(null);

      const expensesToSave = expenses.filter(
        (expense) => expense.amount || expense.description || expense.paid_to
      );
      const results = await Promise.all(
        expensesToSave.map(async (expense) => ({
          expense,
          result: await financialOperations.saveExpense(expense),
        }))
      );
      const failed = results.find(({ result }) => !result.success);
      if (failed) throw new Error(`Failed to save ${failed.expense.expense_category}`);

      alert('Expenses saved successfully!');
      await loadData();
    } catch (err) {
      console.error('Error saving expenses:', err);
      setError(err instanceof Error ? err.message : 'Failed to save expenses');
    } finally {
      setSaving(false);
    }
  };

  const openPaymentModal = (competitor: CompetitorFinancial) => {
    setSelectedCompetitor(competitor);

    const effectiveOwed = competitor.fees_waived ? 0 : competitor.amount_owed;
    const remaining = competitor.fees_waived ? 0 : competitor.amount_owed - competitor.amount_paid;

    setPaymentAmount(remaining > 0 ? remaining.toFixed(2) : '');
    setPaymentMethod('');
    setPaymentReceivedBy('');
    setPaymentDate(localDateOnly());
    setPaymentNotes('');
    setShowPaymentModal(true);
  };

  const recordPayment = async () => {
    if (selectedCompetitor?.fees_waived) {
      alert('Payments cannot be recorded for waived entries.');
      return;
    }

    if (!selectedCompetitor || !paymentAmount || parseFloat(paymentAmount) <= 0) {
      alert('Please enter a valid payment amount');
      return;
    }

    try {
      setSaving(true);

      // ✅ Convert date to noon timestamp to avoid timezone issues
      const paymentDateTime = `${paymentDate}T12:00:00Z`;

      const response = await fetch(`/api/trials/${trialId}/financials/payments`, {
        method: 'POST',
        headers: await getFinancialApiHeaders(),
        body: JSON.stringify({
          entryIds: selectedCompetitor.entry_ids || [selectedCompetitor.entry_id],
          amount: parseFloat(paymentAmount),
          paymentMethod,
          paymentReceivedBy,
          paymentDate: paymentDateTime,
          notes: paymentNotes,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Failed to record payment');

      alert('Payment recorded successfully!');
      setShowPaymentModal(false);
      await loadData();
    } catch (err) {
      console.error('Error recording payment:', err);
      alert('Failed to record payment');
    } finally {
      setSaving(false);
    }
  };

  const openEditPaymentModal = (payment: any, competitor: CompetitorFinancial) => {
    setEditingPayment(payment);
    setSelectedCompetitor(competitor);
    setEditPaymentAmount(payment.amount.toString());
    setEditPaymentMethod(payment.payment_method || '');
    setEditPaymentReceivedBy(payment.payment_received_by || '');
    setEditPaymentDate(dateOnlyValue(payment.payment_date) || localDateOnly());
    setEditPaymentNotes(payment.notes || '');
    setShowEditPaymentModal(true);
  };

  const updatePayment = async () => {
    if (!editingPayment || editPaymentAmount.trim() === '' || !Number.isFinite(Number(editPaymentAmount))) {
      alert('Please enter a valid payment amount');
      return;
    }

    try {
      setSaving(true);

      // ✅ Convert date to noon timestamp
      const paymentDateTime = `${editPaymentDate}T12:00:00Z`;

      const response = await fetch(
        `/api/trials/${trialId}/financials/payments/${editingPayment.id}`,
        {
          method: 'PATCH',
          headers: await getFinancialApiHeaders(),
          body: JSON.stringify({
            entryIds: selectedCompetitor?.entry_ids || (selectedCompetitor ? [selectedCompetitor.entry_id] : []),
            amount: parseFloat(editPaymentAmount),
            paymentMethod: editPaymentMethod,
            paymentReceivedBy: editPaymentReceivedBy,
            paymentDate: paymentDateTime,
            notes: editPaymentNotes,
          }),
        }
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Failed to update payment');

      alert('Payment updated successfully!');
      setShowEditPaymentModal(false);
      setEditingPayment(null);
      await loadData();
    } catch (err) {
      console.error('Error updating payment:', err);
      alert('Failed to update payment');
    } finally {
      setSaving(false);
    }
  };

  const openRefundModal = (competitor: CompetitorFinancial) => {
    setSelectedCompetitor(competitor);

    // Calculate overpayment amount (negative balance means overpaid)
    const balance = competitor.fees_waived ? 0 : competitor.amount_owed - competitor.amount_paid;
    const overpayment = balance < 0 ? Math.abs(balance) : 0;

    setRefundAmount(overpayment > 0 ? overpayment.toFixed(2) : '');
    setRefundMethod('');
    setRefundIssuedBy('');
    setRefundDate(localDateOnly());
    setRefundNotes('');
    setShowRefundModal(true);
  };

  const processRefund = async () => {
    if (!selectedCompetitor || !refundAmount || parseFloat(refundAmount) <= 0) {
      alert('Please enter a valid refund amount');
      return;
    }

    if (!refundMethod) {
      alert('Please select a refund method');
      return;
    }

    try {
      setSaving(true);

      // ✅ Convert date to noon timestamp
      const refundDateTime = `${refundDate}T12:00:00Z`;

      const response = await fetch(`/api/trials/${trialId}/financials/payments`, {
        method: 'POST',
        headers: await getFinancialApiHeaders(),
        body: JSON.stringify({
          entryIds: selectedCompetitor.entry_ids || [selectedCompetitor.entry_id],
          amount: -parseFloat(refundAmount),
          paymentMethod: refundMethod,
          paymentReceivedBy: refundIssuedBy,
          paymentDate: refundDateTime,
          notes: `REFUND: ${refundNotes || 'Overpayment refund'}`,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Failed to process refund');

      alert('Refund processed successfully!');
      setShowRefundModal(false);
      await loadData();
    } catch (err) {
      console.error('Error processing refund:', err);
      alert('Failed to process refund');
    } finally {
      setSaving(false);
    }
  };

  const openWaiveModal = (competitor: CompetitorFinancial) => {
    setSelectedCompetitor(competitor);
    setWaiveReason(competitor.waiver_reason || '');
    setShowWaiveModal(true);
  };

  const toggleJudgeVolunteer = async (competitor: CompetitorFinancial) => {
    const dogs = competitor.dogs || [];
    const currentStatus = dogs.length > 0
      ? dogs.every((dog) => dog.is_judge_volunteer)
      : judgeVolunteerStatus[competitor.entry_id] || false;
    const newStatus = !currentStatus;

    try {
      setSaving(true);
      const entryIds = competitor.entry_ids || [competitor.entry_id];
      const regularRate = newStatus
        ? (breakEvenData.judge_volunteer_rate ?? breakEvenData.regular_entry_fee)
        : breakEvenData.regular_entry_fee;
      const feoRate = newStatus
        ? (breakEvenData.feo_volunteer_rate ?? breakEvenData.feo_entry_fee)
        : breakEvenData.feo_entry_fee;
      const response = await fetch(`/api/trials/${trialId}/financials/judge-volunteer`, {
        method: 'POST',
        headers: await getFinancialApiHeaders(),
        body: JSON.stringify({
          entryIds,
          isJudgeVolunteer: newStatus,
          regularRate,
          feoRate,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Failed to update pricing');

      // Update local state
      setJudgeVolunteerStatus((prev) => ({
        ...prev,
        [competitor.entry_id]: newStatus,
      }));

      await loadData();
    } catch (err) {
      console.error('Error toggling J/V status:', err);
      alert('Failed to update J/V status');
    } finally {
      setSaving(false);
    }
  };

  const waiveFees = async () => {
    if (!selectedCompetitor || !waiveReason.trim()) {
      alert('Please provide a reason for waiving fees');
      return;
    }

    try {
      setSaving(true);
      const entryIds = selectedCompetitor.entry_ids || [selectedCompetitor.entry_id];
      const response = await fetch(`/api/trials/${trialId}/financials/waivers`, {
        method: 'POST',
        headers: await getFinancialApiHeaders(),
        body: JSON.stringify({ entryIds, waived: true, reason: waiveReason }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Failed to waive fees');

      alert('Fees waived successfully!');
      setShowWaiveModal(false);
      await loadData();
    } catch (err) {
      console.error('Error waiving fees:', err);
      alert('Failed to waive fees');
    } finally {
      setSaving(false);
    }
  };

  const unwaiveFees = async (entryIds: string | string[]) => {
    if (!confirm('Remove fee waiver and restore original fees?')) return;

    try {
      setSaving(true);
      const ids = Array.isArray(entryIds) ? entryIds : [entryIds];
      const response = await fetch(`/api/trials/${trialId}/financials/waivers`, {
        method: 'POST',
        headers: await getFinancialApiHeaders(),
        body: JSON.stringify({ entryIds: ids, waived: false }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Failed to unwaive fees');

      alert('Fee waiver removed successfully!');
      await loadData();
    } catch (err) {
      console.error('Error unwaiving fees:', err);
      alert('Failed to unwaive fees');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveBreakEven = async () => {
    try {
      setSaving(true);
      setError(null);

      const result = await breakEvenOperations.saveConfig(breakEvenData);
      if (!result.success) throw new Error('Failed to save break-even configuration');

      alert('Break-even analysis saved successfully!');
    } catch (err) {
      console.error('Error saving break-even:', err);
      setError(err instanceof Error ? err.message : 'Failed to save break-even analysis');
    } finally {
      setSaving(false);
    }
  };

  const exportFinancialsToExcel = async () => {
    const XLSX = await import('xlsx-js-style');
    const workbook = XLSX.utils.book_new();
    const trialName = trial?.trial_name || 'Trial';
    const exportDate = new Date().toLocaleDateString();
    const numFmt = '"$"#,##0.00';

    // Columns: A Handler | B Dogs | C Regular | D FEO |
    //          E Opening Balance | F Payments Received | G Refunds Issued |
    //          H Fees Waived | I Balance Owing (=E-F+G-H) | J Notes |
    //          K Quoted Fees Awaiting Acceptance
    const headerCols = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'];
    const moneyCols = ['E', 'F', 'G', 'H', 'I', 'K'];
    const numCols = ['C', 'D'];

    // ── Build row data ──────────────────────────────────────────────
    const rows: any[][] = [
      [`${trialName} — Financial Summary`], // Row 1
      [`Exported: ${exportDate}`], // Row 2
      [], // Row 3 blank
      // Row 4 headers
      [
        'Handler',
        'Dog(s)',
        'Regular',
        'FEO',
        'Opening Balance',
        'Payments Received',
        'Refunds Issued',
        'Fees Waived',
        'Balance Owing',
        'Notes',
        'Quoted Fees Awaiting Acceptance',
      ],
    ];

    const dataStartRow = 5; // 1-indexed Excel row where data begins

    type CompRow = {
      openingBalance: number;
      grossPayments: number;
      refunds: number;
      waivedNet: number;
      balance: number;
      isWaived: boolean;
      isPartiallyWaived: boolean;
    };
    const compRows: CompRow[] = [];

    competitors.forEach((comp, idx) => {
      // Split payment history into gross payments and refunds
      const history = comp.payment_history || [];
      const grossPayments = history.reduce(
        (sum: number, p: any) => (p.amount > 0 ? sum + p.amount : sum),
        0
      );
      const refunds = history.reduce(
        (sum: number, p: any) => (p.amount < 0 ? sum + Math.abs(p.amount) : sum),
        0
      );
      // comp.amount_paid = grossPayments - refunds (net)

      const grossWaivedValue = comp.waived_amount || 0;
      const waivedNet = calculateNetWaivedAmount(comp);
      // Opening must use full grossWaivedValue (not waivedNet) so the formula
      // opening - payments + refunds - waivedNet correctly zeroes out when
      // there is a partial payment before waiving (e.g. paid $50, waived $50 → 100-50-50=0)
      const openingBalance = comp.amount_owed + grossWaivedValue;
      const balance = openingBalance - grossPayments + refunds - waivedNet;

      const excelRow = dataStartRow + idx;
      const dogs =
        (comp.dogs || []).map((d: any) => d.dog_call_name).join(', ') || comp.dog_call_name;

      compRows.push({
        openingBalance,
        grossPayments,
        refunds,
        waivedNet,
        balance,
        isWaived: comp.fees_waived,
        isPartiallyWaived: Boolean(comp.has_waived_entries && comp.has_billable_entries),
      });

      rows.push([
        comp.handler_name,
        dogs,
        (comp.regular_runs || 0) + (comp.waived_regular_runs || 0),
        (comp.feo_runs || 0) + (comp.waived_feo_runs || 0),
        openingBalance,
        grossPayments,
        refunds,
        waivedNet,
        { f: `E${excelRow}-F${excelRow}+G${excelRow}-H${excelRow}` }, // self-checking
        comp.fees_waived
          ? `Waived: ${comp.waiver_reason || 'No reason given'}`
          : comp.has_waived_entries && comp.has_billable_entries
            ? `Partially waived: ${comp.waiver_reason || 'No reason given'}`
            : '',
        comp.quoted_fee || 0,
      ]);
    });

    // Blank row then totals
    rows.push([]);
    const lastDataRow = dataStartRow + competitors.length - 1;
    const totalsRowNum = dataStartRow + competitors.length + 1; // +1 for blank
    rows.push([
      'TOTALS',
      '',
      '',
      '',
      { f: `SUM(E${dataStartRow}:E${lastDataRow})` },
      { f: `SUM(F${dataStartRow}:F${lastDataRow})` },
      { f: `SUM(G${dataStartRow}:G${lastDataRow})` },
      { f: `SUM(H${dataStartRow}:H${lastDataRow})` },
      { f: `SUMIF(I${dataStartRow}:I${lastDataRow},">0",I${dataStartRow}:I${lastDataRow})` },
      '',
      { f: `SUM(K${dataStartRow}:K${lastDataRow})` },
    ]);
    const creditsRowNum = totalsRowNum + 1;
    rows.push([
      'CREDITS / OVERPAYMENTS',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      { f: `-SUMIF(I${dataStartRow}:I${lastDataRow},"<0",I${dataStartRow}:I${lastDataRow})` },
      '',
      '',
    ]);

    const worksheet = XLSX.utils.aoa_to_sheet(rows);

    // ── Column widths ──────────────────────────────────────────────
    worksheet['!cols'] = [
      { wch: 24 }, // A Handler
      { wch: 20 }, // B Dogs
      { wch: 10 }, // C Regular
      { wch: 10 }, // D FEO
      { wch: 16 }, // E Opening Balance
      { wch: 18 }, // F Payments Received
      { wch: 15 }, // G Refunds Issued
      { wch: 14 }, // H Fees Waived
      { wch: 14 }, // I Balance Owing
      { wch: 26 }, // J Notes
      { wch: 22 }, // K Quoted fees
    ];

    // ── Merges ────────────────────────────────────────────────────
    worksheet['!merges'] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: 10 } }, // A1:K1 title
      { s: { r: 1, c: 0 }, e: { r: 1, c: 10 } }, // A2:K2 date
    ];

    // ── Row heights ───────────────────────────────────────────────
    worksheet['!rows'] = [
      { hpt: 30 }, // Row 1 title
      { hpt: 16 }, // Row 2 date
      { hpt: 6 }, // Row 3 blank
      { hpt: 28 }, // Row 4 headers
    ];

    // Helper to safely get/create a cell
    const getCell = (addr: string) => {
      if (!worksheet[addr]) worksheet[addr] = { v: '', t: 's' };
      return worksheet[addr];
    };

    // ── Title / date styling ──────────────────────────────────────
    getCell('A1').s = {
      font: { sz: 18, bold: true, name: 'Calibri', color: { rgb: '1F2937' } },
      alignment: { horizontal: 'left', vertical: 'center' },
    };
    getCell('A2').s = {
      font: { sz: 10, italic: true, name: 'Calibri', color: { rgb: '6B7280' } },
      alignment: { horizontal: 'left', vertical: 'center' },
    };

    // ── Header row styling (row 4, index 3) ───────────────────────
    const headerColors: Record<string, string> = {
      A: '374151',
      B: '374151',
      C: '374151',
      D: '374151',
      E: '1E3A5F', // Opening Balance — navy
      F: '14532D', // Payments Received — dark green
      G: '7C2D12', // Refunds Issued — dark orange/red
      H: '4A1D96', // Fees Waived — dark purple
      I: '7F1D1D', // Balance Owing — dark red
      J: '374151',
      K: '1D4ED8', // Awaiting acceptance — blue
    };
    headerCols.forEach((col) => {
      const cell = getCell(`${col}4`);
      cell.s = {
        font: { bold: true, sz: 11, name: 'Calibri', color: { rgb: 'FFFFFF' } },
        fill: { fgColor: { rgb: headerColors[col] } },
        alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
        border: { bottom: { style: 'medium', color: { rgb: 'FFFFFF' } } },
      };
    });

    // ── Data row styling ──────────────────────────────────────────
    compRows.forEach((cr, idx) => {
      const excelRow = dataStartRow + idx;
      const isEven = idx % 2 === 0;
      const baseBg = cr.isWaived
        ? 'F5F3FF'
        : cr.isPartiallyWaived
          ? 'FEF3C7'
          : isEven
            ? 'FFF7ED'
            : 'FFFFFF';

      headerCols.forEach((col) => {
        const addr = `${col}${excelRow}`;
        const cell = getCell(addr);
        cell.s = {
          font: { name: 'Calibri', sz: 10 },
          fill: { fgColor: { rgb: baseBg } },
          alignment: {
            horizontal: moneyCols.includes(col) || numCols.includes(col) ? 'right' : 'left',
            vertical: 'center',
          },
          border: { bottom: { style: 'hair', color: { rgb: 'E5E7EB' } } },
        };
        if (moneyCols.includes(col)) cell.z = numFmt;
      });

      // Payments Received: green text
      if (cr.grossPayments > 0) {
        const cell = getCell(`F${excelRow}`);
        cell.s = { ...cell.s, font: { name: 'Calibri', sz: 10, color: { rgb: '15803D' } } };
      }

      // Refunds Issued: orange/red text
      if (cr.refunds > 0) {
        const cell = getCell(`G${excelRow}`);
        cell.s = { ...cell.s, font: { name: 'Calibri', sz: 10, color: { rgb: 'EA580C' } } };
      }

      // Fees Waived: purple text
      if (cr.waivedNet > 0) {
        const cell = getCell(`H${excelRow}`);
        cell.s = { ...cell.s, font: { name: 'Calibri', sz: 10, color: { rgb: '7C3AED' } } };
      }

      // Balance Owing: red if owed, orange if credit, green if zero
      const balColor = cr.balance > 0.005 ? 'DC2626' : cr.balance < -0.005 ? 'EA580C' : '16A34A';
      const balCell = getCell(`I${excelRow}`);
      balCell.s = {
        ...balCell.s,
        font: { name: 'Calibri', sz: 10, bold: cr.balance > 0.005, color: { rgb: balColor } },
      };
    });

    // ── Totals row styling ────────────────────────────────────────
    headerCols.forEach((col) => {
      const addr = `${col}${totalsRowNum}`;
      const cell = getCell(addr);
      cell.s = {
        font: { bold: true, sz: 11, name: 'Calibri', color: { rgb: 'FFFFFF' } },
        fill: { fgColor: { rgb: '374151' } },
        alignment: { horizontal: moneyCols.includes(col) ? 'right' : 'left', vertical: 'center' },
        border: { top: { style: 'medium', color: { rgb: 'FFFFFF' } } },
      };
      if (moneyCols.includes(col)) cell.z = numFmt;
    });

    // Keep credits visible instead of netting them against positive balances.
    headerCols.forEach((col) => {
      const cell = getCell(`${col}${creditsRowNum}`);
      cell.s = {
        font: { bold: true, sz: 10, name: 'Calibri', color: { rgb: '7C2D12' } },
        fill: { fgColor: { rgb: 'FFEDD5' } },
        alignment: { horizontal: moneyCols.includes(col) ? 'right' : 'left', vertical: 'center' },
      };
      if (moneyCols.includes(col)) cell.z = numFmt;
    });

    // ── Footer note ───────────────────────────────────────────────
    const noteRow = totalsRowNum + 3;
    rows.push([]); // blank
    rows.push([
      breakEvenData.regular_entry_fee > 0
        ? `* Fees Waived calculated from run counts × entry fee ($${breakEvenData.regular_entry_fee.toFixed(2)} regular / $${(breakEvenData.feo_entry_fee || 0).toFixed(2)} FEO). Balance Owing formula: Opening − Payments + Refunds − Waived`
        : '* Fees Waived requires entry fees configured in the Break-Even tab. Balance Owing formula: Opening − Payments + Refunds − Waived',
    ]);
    getCell(`A${noteRow}`).s = {
      font: { italic: true, sz: 9, name: 'Calibri', color: { rgb: '6B7280' } },
    };

    XLSX.utils.book_append_sheet(workbook, worksheet, 'Financial Summary');

    const filename = `${trialName.replace(/[^a-z0-9]/gi, '-')}-financials-${localDateOnly()}.xlsx`;
    XLSX.writeFile(workbook, filename);
  };

  const exportBreakEvenAnalysis = () => {
    const totalFixedCosts = expenses.reduce((sum, expense) => {
      if (expense.paid_to === 'waived') return sum;
      if (expense.expense_category === 'Judge Fees' && expense.paid_to === 'per_run') return sum;
      return sum + (expense.amount || 0);
    }, 0);
    const judgeRunCosts = calculatePerRunJudgeCosts(expenses, trialJudges);

    const regularNetPerRun =
      breakEvenData.regular_entry_fee - breakEvenData.regular_cwags_fee - judgeRunCosts.averagePerRun;

    const feoNetPerRun = breakEvenData.feo_entry_fee - judgeRunCosts.averagePerRun;

    // Calculate current status
    const runSummary = summarizeRunAccounting(competitors);
    const totalPaidRuns = runSummary.paidRegularRuns;
    const totalFeoRuns = runSummary.paidFeoRuns;
    const totalWaivedRegular = runSummary.waivedRegularRuns;
    const totalWaivedFeo = runSummary.waivedFeoRuns;

    const waivedCwagsCost = calculateWaivedRegularCwagsCost(
      runSummary,
      breakEvenData.regular_cwags_fee
    );
    const waivedJudgeCost =
      (totalWaivedRegular + totalWaivedFeo) * judgeRunCosts.averagePerRun;
    const totalCostsToCover = totalFixedCosts + waivedCwagsCost + waivedJudgeCost;
    const currentRevenue = totalPaidRuns * regularNetPerRun + totalFeoRuns * feoNetPerRun;
    const currentNetIncome = currentRevenue - totalCostsToCover;

    const breakEvenRuns = regularNetPerRun > 0 ? Math.ceil(totalCostsToCover / regularNetPerRun) : 0;
    const paidRunsNeeded = Math.max(0, breakEvenRuns - totalPaidRuns);

    const analysis = `
═══════════════════════════════════════════════════════════
                 BREAK-EVEN ANALYSIS REPORT
                   ${trial?.trial_name || 'Trial'}
           Generated: ${new Date().toLocaleString()}
═══════════════════════════════════════════════════════════

EXPENSES
───────────────────────────────────────────────────────────
${expenses
  .map(
    (e) =>
      `${(e.expense_category + (e.description ? ` (${e.description})` : '')).padEnd(22)}$${(e.amount || 0).toFixed(2)}`
  )
  .join('\n')}
───────────────────────────────────────────────────────────
FIXED EXPENSES:       $${totalFixedCosts.toFixed(2)}
Judge cost per run:   $${judgeRunCosts.averagePerRun.toFixed(2)} weighted average
Waived-run C-WAGS:    $${waivedCwagsCost.toFixed(2)} (${totalWaivedRegular} actual waived regular runs)
Waived-run judge cost:$${waivedJudgeCost.toFixed(2)} (${totalWaivedRegular + totalWaivedFeo} waived runs)
TOTAL COST TO COVER:  $${totalCostsToCover.toFixed(2)}

ENTRY FEE STRUCTURE
───────────────────────────────────────────────────────────
Regular Entry Fee:    $${breakEvenData.regular_entry_fee.toFixed(2)}
  - C-WAGS Fee:       $${breakEvenData.regular_cwags_fee.toFixed(2)}
  - Judge Fee:        $${judgeRunCosts.averagePerRun.toFixed(2)} weighted average
  NET PER RUN:        $${regularNetPerRun.toFixed(2)}

FEO Entry Fee:        $${breakEvenData.feo_entry_fee.toFixed(2)}
  - Judge Fee:        $${judgeRunCosts.averagePerRun.toFixed(2)} weighted average
  NET PER RUN:        $${feoNetPerRun.toFixed(2)}

BREAK-EVEN CALCULATION
───────────────────────────────────────────────────────────
Runs needed:          ${breakEvenRuns} regular paid runs
At $${regularNetPerRun.toFixed(2)}/run to cover $${totalCostsToCover.toFixed(2)} in costs

CURRENT STATUS
───────────────────────────────────────────────────────────
Paid Regular Runs:    ${totalPaidRuns}
Paid FEO Runs:        ${totalFeoRuns}
Waived Regular Runs:  ${totalWaivedRegular}
Waived FEO Runs:      ${totalWaivedFeo}

Revenue Generated:    $${currentRevenue.toFixed(2)}
Net Income:           $${currentNetIncome.toFixed(2)}

ANALYSIS
───────────────────────────────────────────────────────────
${
  currentNetIncome >= 0
    ? `✓ PROFITABLE - $${Math.abs(currentNetIncome).toFixed(2)} above break-even`
    : `⚠ Need ${paidRunsNeeded} more PAID runs - $${Math.abs(currentNetIncome).toFixed(2)} short`
}

Progress:             ${Math.min(100, Math.round((totalPaidRuns / breakEvenRuns) * 100))}%

═══════════════════════════════════════════════════════════
End of Report
    `.trim();

    const blob = new Blob([analysis], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `break-even-analysis-${trial?.trial_name?.replace(/\s+/g, '-') || 'trial'}-${localDateOnly()}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };
  // Auto-calculate C-WAGS fee across ALL regular runs (paid + waived)
  const allRegularRuns = summarizeRunAccounting(competitors).allRegularRuns;
  const cwagsFeeTotal = allRegularRuns * (breakEvenData.regular_cwags_fee || 0);
  const perRunJudgeCosts = calculatePerRunJudgeCosts(expenses, trialJudges);
  // Calculate totals //
  const totals = {
    totalExpenses:
      expenses.reduce((sum, e) => {
        if (e.expense_category === 'Judge Fees' && e.paid_to === 'per_run') {
          const judge = trialJudges.find((j) => j.name === e.description);
          const runs = judge?.runsJudged || 0;
          return sum + (e.amount || 0) * runs;
        }
        if (e.expense_category === 'Judge Fees' && e.paid_to === 'waived') {
          return sum; // $0 contribution
        }
        return sum + (e.amount || 0);
      }, 0) + cwagsFeeTotal,
    // For waived entries, amount_owed was zeroed out in the data layer; use amount_paid
    // instead so the partial payment portion is reflected in the Total Entry Fees card.
    totalOwed: competitors.reduce(
      (sum, c) => sum + (c.fees_waived ? c.amount_paid : c.amount_owed),
      0
    ),
    totalPaid: competitors.reduce((sum, c) => sum + c.amount_paid, 0),
    totalQuoted: competitors.reduce((sum, c) => sum + (c.quoted_fee || 0), 0),
    totalOutstanding: competitors.reduce((sum, c) => {
      const balance = c.fees_waived ? 0 : c.amount_owed - c.amount_paid;
      return sum + balance; // ✅ CORRECT - includes negative balances (refunds)
    }, 0),
    totalFeesWaived: competitors.reduce((sum, c) => {
      if (!c.has_waived_entries && !c.fees_waived) return sum;
      // Gross retail value of all runs that were on waived entries
      return sum + calculateNetWaivedAmount(c);
    }, 0),
    netIncome: 0, // calculated below
  };

  totals.netIncome = totals.totalPaid - totals.totalExpenses;

  if (loading) {
    return (
      <MainLayout title="Trial Financials">
        <div className="flex items-center justify-center min-h-64">
          <Loader2 className="h-8 w-8 animate-spin text-orange-600" />
        </div>
      </MainLayout>
    );
  }

  const breadcrumbItems = [
    { label: 'Dashboard', href: '/dashboard' },
    { label: 'Trials', href: '/dashboard/trials' },
    { label: trial?.trial_name || 'Trial', href: `/dashboard/trials/${trialId}` },
    { label: 'Financials' },
  ];

  return (
    <MainLayout title="Trial Financials" breadcrumbItems={breadcrumbItems}>
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold text-gray-900">Financial Summary</h1>
            <p className="text-gray-600 mt-1">{trial?.trial_name}</p>
          </div>
          <Button variant="outline" onClick={() => router.push(`/dashboard/trials/${trialId}`)}>
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back to Trial
          </Button>
        </div>

        {error && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {/* TABS */}
        <div className="border-b border-gray-200">
          <nav className="-mb-px flex space-x-8">
            <button
              onClick={() => setActiveTab('expenses')}
              className={`
                py-4 px-1 border-b-2 font-medium text-sm transition-colors
                ${
                  activeTab === 'expenses'
                    ? 'border-orange-600 text-orange-600'
                    : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
                }
              `}
            >
              Expenses & Payments
            </button>
            <button
              onClick={() => setActiveTab('breakeven')}
              className={`
                py-4 px-1 border-b-2 font-medium text-sm transition-colors
                ${
                  activeTab === 'breakeven'
                    ? 'border-orange-600 text-orange-600'
                    : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
                }
              `}
            >
              Break-Even Analysis
            </button>
          </nav>
        </div>

        {/* TAB CONTENT */}
        {activeTab === 'expenses' ? (
          <>
            {/* Summary Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-6 gap-4">
              <Card>
                <CardContent className="pt-6">
                  <div className="text-sm text-gray-600">Total Expenses</div>
                  <div className="text-2xl font-bold text-red-600">
                    ${totals.totalExpenses.toFixed(2)}
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="pt-6">
                  <div className="text-sm text-gray-600">Total Entry Fees</div>
                  <div className="text-2xl font-bold text-gray-900">
                    ${totals.totalOwed.toFixed(2)}
                  </div>
                  <div className="text-xs text-gray-500 mt-1">Accepted entries only</div>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="pt-6">
                  <div className="text-sm text-gray-600">Awaiting Acceptance</div>
                  <div className="text-2xl font-bold text-blue-700">
                    ${totals.totalQuoted.toFixed(2)}
                  </div>
                  <div className="text-xs text-gray-500 mt-1">Quoted fees; not yet assessed</div>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="pt-6">
                  <div className="text-sm text-gray-600">Entry Fees Collected</div>
                  <div className="text-2xl font-bold text-green-600">
                    ${totals.totalPaid.toFixed(2)}
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="pt-6">
                  <div className="text-sm text-gray-600">Entry Fees Outstanding</div>
                  <div
                    className={`text-2xl font-bold ${totals.totalOutstanding > 0 ? 'text-orange-600' : 'text-gray-900'}`}
                  >
                    ${totals.totalOutstanding.toFixed(2)}
                  </div>
                </CardContent>
              </Card>

              <Card
                className={
                  totals.netIncome >= 0
                    ? 'border-green-300 bg-green-50'
                    : 'border-red-300 bg-red-50'
                }
              >
                <CardContent className="pt-6">
                  <div className="text-sm text-gray-600 flex items-center">
                    {totals.netIncome >= 0 ? (
                      <TrendingUp className="h-4 w-4 mr-1 text-green-600" />
                    ) : (
                      <TrendingDown className="h-4 w-4 mr-1 text-red-600" />
                    )}
                    Net Income
                  </div>
                  <div
                    className={`text-2xl font-bold ${totals.netIncome >= 0 ? 'text-green-600' : 'text-red-600'}`}
                  >
                    ${totals.netIncome.toFixed(2)}
                  </div>
                </CardContent>
              </Card>
            </div>
            {/* Volunteer Rate Config */}
            <Card className="border-blue-200">
              <CardContent className="pt-4 pb-4">
                <div className="flex items-center gap-6">
                  <div className="flex-1">
                    <div className="text-sm font-semibold text-gray-700">
                      Volunteer / Reduced Entry Rate
                    </div>
                    <div className="text-xs text-gray-500 mt-0.5">
                      Reduced fee applied when you click "Volunteer" on a competitor's payment row.
                      Set to $0 to disable.
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-gray-600">Rate per run: $</span>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      className="w-24"
                      value={breakEvenData.judge_volunteer_rate || ''}
                      placeholder="0.00"
                      onChange={(e) =>
                        setBreakEvenData({
                          ...breakEvenData,
                          judge_volunteer_rate: parseFloat(e.target.value) || 0,
                        })
                      }
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={handleSaveBreakEven}
                      disabled={saving}
                    >
                      <Save className="h-3 w-3 mr-1" />
                      Save
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
            {/* Trial Expenses */}
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle>Trial Expenses</CardTitle>
                    <CardDescription>Track all expenses for this trial</CardDescription>
                  </div>
                  <div className="flex space-x-2">
                    <Button onClick={() => addExpenseRow('Judge Fees')} variant="outline" size="sm">
                      <Plus className="h-4 w-4 mr-1" />
                      Add Judge
                    </Button>
                    <Button onClick={() => addExpenseRow()} variant="outline" size="sm">
                      <Plus className="h-4 w-4 mr-1" />
                      Add Expense
                    </Button>
                    <Button
                      onClick={saveExpenses}
                      disabled={saving}
                      className="bg-orange-600 hover:bg-orange-700"
                    >
                      <Save className="h-4 w-4 mr-1" />
                      {saving ? 'Saving...' : 'Save All'}
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <div className="space-y-2">
                  {expenses.map((expense, index) => (
                    <div key={index} className="grid grid-cols-12 gap-2 items-center">
                      {/* Category dropdown */}
                      <div className="col-span-3">
                        <Select
                          value={expense.expense_category}
                          onValueChange={(value) => updateExpense(index, 'expense_category', value)}
                        >
                          <SelectTrigger className="bg-white">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent className="bg-white">
                            {EXPENSE_CATEGORIES.map((cat) => (
                              <SelectItem key={cat} value={cat}>
                                {cat}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      {/* Description — judge dropdown if Judge Fees, text input otherwise */}
                      <div className="col-span-3">
                        {expense.expense_category === 'Judge Fees' ? (
                          <Select
                            value={expense.description || ''}
                            onValueChange={(value) => updateExpense(index, 'description', value)}
                          >
                            <SelectTrigger className="bg-white">
                              <SelectValue placeholder="Select judge..." />
                            </SelectTrigger>
                            <SelectContent className="bg-white">
                              {trialJudges.map((j) => (
                                <SelectItem key={j.name} value={j.name}>
                                  {j.name} ({j.runsJudged} runs)
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        ) : (
                          <Input
                            placeholder="Description"
                            value={expense.description || ''}
                            onChange={(e) => updateExpense(index, 'description', e.target.value)}
                          />
                        )}
                      </div>

                      {/* Amount — rate input with total shown if per run, locked if waived */}
                      <div className="col-span-2">
                        {expense.expense_category === 'Judge Fees' &&
                        expense.paid_to === 'waived' ? (
                          <div className="px-3 py-2 bg-gray-100 rounded text-sm text-gray-500">
                            $0.00
                          </div>
                        ) : (
                          <div>
                            <Input
                              type="text"
                              inputMode="decimal"
                              pattern="[0-9]*[.]?[0-9]*"
                              placeholder={
                                expense.expense_category === 'Judge Fees' &&
                                expense.paid_to === 'per_run'
                                  ? '$/run'
                                  : 'Amount'
                              }
                              value={
                                expenseAmountDrafts[expense.id || `new-${index}`] ??
                                (expense.amount ? String(expense.amount) : '')
                              }
                              onChange={(event) => {
                                const rawValue = event.target.value;
                                if (rawValue !== '' && !/^\d*(?:\.\d{0,2})?$/.test(rawValue)) return;
                                const draftKey = expense.id || `new-${index}`;
                                setExpenseAmountDrafts((current) => ({ ...current, [draftKey]: rawValue }));
                                updateExpense(index, 'amount', rawValue === '' ? 0 : Number(rawValue) || 0);
                              }}
                              onBlur={() => {
                                const draftKey = expense.id || `new-${index}`;
                                setExpenseAmountDrafts((current) => {
                                  const next = { ...current };
                                  delete next[draftKey];
                                  return next;
                                });
                              }}
                            />
                            {expense.expense_category === 'Judge Fees' &&
                              expense.paid_to === 'per_run' &&
                              expense.description && (
                                <div className="text-xs text-blue-600 mt-0.5">
                                  = $
                                  {(
                                    (expense.amount || 0) *
                                    (trialJudges.find((j) => j.name === expense.description)
                                      ?.runsJudged || 0)
                                  ).toFixed(2)}{' '}
                                  total
                                </div>
                              )}
                          </div>
                        )}
                      </div>

                      {/* Paid To — payment type dropdown if Judge Fees, text input otherwise */}
                      <div className="col-span-3">
                        {expense.expense_category === 'Judge Fees' ? (
                          <Select
                            value={expense.paid_to || 'flat'}
                            onValueChange={(value) => {
                              updateExpense(index, 'paid_to', value);
                              if (value === 'waived') updateExpense(index, 'amount', 0);
                            }}
                          >
                            <SelectTrigger className="bg-white">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent className="bg-white">
                              <SelectItem value="flat">Flat Fee</SelectItem>
                              <SelectItem value="per_run">Per Run</SelectItem>
                              <SelectItem value="waived">Waived (free entry)</SelectItem>
                            </SelectContent>
                          </Select>
                        ) : (
                          <Input
                            placeholder="Paid To"
                            value={expense.paid_to || ''}
                            onChange={(e) => updateExpense(index, 'paid_to', e.target.value)}
                          />
                        )}
                      </div>

                      {/* Delete */}
                      <div className="col-span-1">
                        <Button variant="ghost" size="sm" onClick={() => deleteExpense(index)}>
                          <Trash2 className="h-4 w-4 text-red-600" />
                        </Button>
                      </div>
                    </div>
                  ))}
                  {/* Auto-calculated C-WAGS line */}
                  {allRegularRuns > 0 && (
                    <div className="flex items-center gap-2 px-2 py-2 bg-blue-50 border border-blue-200 rounded mt-1">
                      <div className="w-36">
                        <span className="text-xs font-medium text-blue-700 bg-blue-100 px-2 py-0.5 rounded">
                          C-WAGS (auto)
                        </span>
                      </div>
                      <div className="flex-1 text-sm text-blue-800">
                        {breakEvenData.regular_cwags_fee > 0 ? (
                          <>
                            C-WAGS Fees — {allRegularRuns} runs × $
                            {breakEvenData.regular_cwags_fee.toFixed(2)}
                          </>
                        ) : (
                          <span className="italic text-blue-500">
                            Set C-WAGS fee per run in Break-Even tab to calculate
                          </span>
                        )}
                      </div>
                      <div className="text-sm font-semibold text-blue-800 min-w-[80px] text-right">
                        ${cwagsFeeTotal.toFixed(2)}
                      </div>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* Competitor Payments */}
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle>Entry Payments</CardTitle>
                    <CardDescription>Track payments from competitors</CardDescription>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={exportFinancialsToExcel}
                    className="border-green-600 text-green-700 hover:bg-green-50"
                  >
                    <Download className="h-4 w-4 mr-2" />
                    Export to Excel
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead>
                      <tr className="border-b bg-gray-100">
                        <th className="text-left p-2 text-sm font-semibold">Handler / Dogs</th>
                        <th className="text-center p-2 text-sm font-semibold w-24">Regular</th>
                        <th className="text-center p-2 text-sm font-semibold w-24">FEO</th>
                        <th className="text-center p-2 text-sm font-semibold w-16">J/V</th>
                        <th className="text-left p-2 text-sm font-semibold w-48">Description</th>
                        <th className="text-left p-2 text-sm font-semibold w-32">Method</th>
                        <th className="text-left p-2 text-sm font-semibold w-32">Received By</th>
                        <th className="text-left p-2 text-sm font-semibold w-32">Date</th>
                        <th className="text-right p-2 text-sm font-semibold w-32">Amount</th>
                        <th className="text-right p-2 text-sm font-semibold w-32">Balance</th>
                        <th className="text-center p-2 text-sm font-semibold w-20"></th>
                        <th className="text-center p-2 text-sm font-semibold w-24">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {competitors.map((comp, compIndex) => {
                        const payments = comp.payment_history || [];
                        const hasPayments = payments.length > 0;
                        const effectiveOwed = comp.fees_waived ? 0 : comp.amount_owed;
                        const balance = comp.fees_waived ? 0 : comp.amount_owed - comp.amount_paid;
                        const dogs = comp.dogs || [];
                        const reducedDogCount = dogs.filter((dog) => dog.is_judge_volunteer).length;
                        const allDogsReduced = dogs.length > 0 && reducedDogCount === dogs.length;
                        const mixedReducedRates = reducedDogCount > 0 && !allDogsReduced;
                        let runningPaymentBalance = effectiveOwed;
                        const paymentBalances = new Map<(typeof payments)[number], number>();
                        [...payments]
                          .sort((a, b) => {
                            const aKey = `${a.payment_date || ''}|${a.created_at || ''}|${a.id || ''}`;
                            const bKey = `${b.payment_date || ''}|${b.created_at || ''}|${b.id || ''}`;
                            return aKey.localeCompare(bKey);
                          })
                          .forEach((payment) => {
                            runningPaymentBalance -= Number(payment.amount || 0);
                            paymentBalances.set(payment, runningPaymentBalance);
                          });

                        return (
                          <React.Fragment key={compIndex}>
                            <tr
                              className={`border-b ${compIndex % 2 === 0 ? 'bg-orange-50' : 'bg-white'}`}
                            >
                              <td
                                className="p-2 font-semibold"
                                rowSpan={hasPayments ? payments.length + 2 : 2}
                              >
                                <div className="font-bold">{comp.handler_name}</div>
                                <div className="text-xs text-gray-500 font-mono">
                                  {comp.cwags_number}
                                </div>
                                <details className="mt-2 rounded border border-orange-200 bg-white/80 font-normal">
                                  <summary className="cursor-pointer px-2 py-1.5 text-sm font-semibold text-gray-700">
                                    {dogs.length} dog{dogs.length === 1 ? '' : 's'} — view details
                                  </summary>
                                  <div className="space-y-2 border-t border-orange-100 p-2">
                                    {dogs.map((dog) => (
                                      <div key={dog.entry_id} className="rounded bg-orange-50 p-2 text-xs">
                                        <div className="flex flex-wrap items-center justify-between gap-1">
                                          <span className="font-bold text-gray-900">{dog.dog_call_name}</span>
                                          <span className="font-mono text-gray-600">
                                            {String(dog.cwags_number || '').startsWith('PENDING-')
                                              ? 'Waiting for C-WAGS number'
                                              : dog.cwags_number}
                                          </span>
                                        </div>
                                        <div className="mt-1 text-gray-600">
                                          Status: {dog.entry_status || 'unknown'} · {dog.regular_runs} regular ·{' '}
                                          {dog.feo_runs} FEO
                                          {dog.waitlisted_runs > 0 && ` · ${dog.waitlisted_runs} waitlisted`}
                                        </div>
                                        <div className="mt-1 font-semibold text-gray-800">
                                          {dog.entry_status === 'submitted'
                                            ? `Quoted if accepted: $${dog.quoted_fee.toFixed(2)}`
                                            : dog.fees_waived
                                              ? `Waived${dog.waiver_reason ? `: ${dog.waiver_reason}` : ''}`
                                              : `Accepted fees: $${dog.amount_owed.toFixed(2)}`}
                                          {dog.is_judge_volunteer && ' · Reduced rate'}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                </details>
                                {comp.fees_waived && (
                                  <Badge
                                    variant="outline"
                                    className="mt-1 bg-purple-50 text-purple-700 text-xs"
                                  >
                                    Waived: {comp.waiver_reason}
                                  </Badge>
                                )}
                                {!comp.fees_waived &&
                                  comp.has_waived_entries &&
                                  comp.has_billable_entries && (
                                    <Badge
                                      variant="outline"
                                      className="mt-1 bg-amber-50 text-amber-800 text-xs"
                                    >
                                      Partially waived
                                    </Badge>
                                  )}
                              </td>
                              <td
                                className="p-2 text-center"
                                rowSpan={hasPayments ? payments.length + 2 : 2}
                              >
                                {(comp.regular_runs || 0) + (comp.waived_regular_runs || 0)}
                              </td>
                              <td
                                className="p-2 text-center"
                                rowSpan={hasPayments ? payments.length + 2 : 2}
                              >
                                {(comp.feo_runs || 0) + (comp.waived_feo_runs || 0)}
                              </td>
                              <td
                                className="p-2 text-center"
                                rowSpan={hasPayments ? payments.length + 2 : 2}
                              >
                                <input
                                  type="checkbox"
                                  checked={allDogsReduced}
                                  onChange={() => toggleJudgeVolunteer(comp)}
                                  className="w-4 h-4 cursor-pointer"
                                  disabled={comp.fees_waived || saving}
                                  title={
                                    comp.fees_waived
                                      ? 'Cannot modify waived entries'
                                      : 'Apply Judge/Volunteer reduced rate'
                                  }
                                />
                                {mixedReducedRates && (
                                  <div className="mt-1 text-[10px] font-semibold text-amber-700">Mixed</div>
                                )}
                              </td>
                              <td className="p-2">
                                <span className="font-semibold text-gray-700">
                                  Total Entry Fees
                                </span>
                              </td>
                              <td className="p-2 text-gray-400">-</td>
                              <td className="p-2 text-gray-400">-</td>
                              <td className="p-2 text-gray-400">-</td>
                              <td className="p-2 text-right font-mono font-semibold">
                                ${effectiveOwed.toFixed(2)}
                              </td>
                              <td className="p-2 text-right font-mono font-semibold">
                                ${effectiveOwed.toFixed(2)}
                              </td>
                              <td className="p-2"></td>
                              <td className="p-2" rowSpan={hasPayments ? payments.length + 2 : 2}>
                                <div className="flex flex-col space-y-1">
                                  {!comp.fees_waived && balance > 0 && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => openPaymentModal(comp)}
                                      className="w-full"
                                    >
                                      <CreditCard className="h-3 w-3 mr-1" />
                                      Pay
                                    </Button>
                                  )}
                                  {!comp.fees_waived && balance < 0 && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => openRefundModal(comp)}
                                      className="w-full border-purple-600 text-purple-600 hover:bg-purple-50"
                                    >
                                      <RefreshCcw className="h-3 w-3 mr-1" />
                                      Refund
                                    </Button>
                                  )}
                                  {comp.fees_waived ? (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => unwaiveFees(comp.entry_ids || comp.entry_id)}
                                      className="w-full"
                                    >
                                      <CheckCircle className="h-3 w-3 mr-1" />
                                      Unwaive
                                    </Button>
                                  ) : (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => openWaiveModal(comp)}
                                      className="w-full"
                                    >
                                      <Ban className="h-3 w-3 mr-1" />
                                      Waive
                                    </Button>
                                  )}
                                </div>
                              </td>
                            </tr>

                            {payments.map((payment, paymentIndex) => {
                              const remainingAfterThisPayment = paymentBalances.get(payment) ?? effectiveOwed;

                              const isRefund = payment.amount < 0;

                              return (
                                <tr
                                  key={`payment-${paymentIndex}`}
                                  className={`border-b ${compIndex % 2 === 0 ? 'bg-orange-50' : 'bg-white'}`}
                                >
                                  <td className="p-2 text-sm text-gray-600">
                                    {isRefund ? '🔄 REFUND: ' : ''}
                                    {payment.notes || 'Payment'}
                                  </td>
                                  <td className="p-2 text-sm">{payment.payment_method}</td>
                                  <td className="p-2 text-sm">
                                    {payment.payment_received_by || '-'}
                                  </td>
                                  <td className="p-2 text-sm">
                                    {formatDateOnly(payment.payment_date) || '-'}
                                  </td>
                                  <td
                                    className={`p-2 text-right font-mono ${isRefund ? 'text-purple-600' : 'text-green-600'}`}
                                  >
                                    {isRefund ? '-' : ''}${Math.abs(payment.amount).toFixed(2)}
                                  </td>
                                  <td className="p-2 text-right font-mono">
                                    ${remainingAfterThisPayment.toFixed(2)}
                                  </td>
                                  <td className="p-2 text-center">
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => openEditPaymentModal(payment, comp)}
                                      className="h-7 px-2"
                                    >
                                      <Edit2 className="h-3 w-3 mr-1" />
                                      Edit
                                    </Button>
                                  </td>
                                </tr>
                              );
                            })}

                            <tr
                              className={`border-b font-semibold ${compIndex % 2 === 0 ? 'bg-orange-100' : 'bg-gray-100'}`}
                            >
                              <td className="p-2 font-bold">Current Balance</td>
                              <td className="p-2 text-gray-400">-</td>
                              <td className="p-2 text-gray-400">-</td>
                              <td className="p-2 text-gray-400">-</td>
                              <td className="p-2 text-gray-400"></td>
                              <td
                                className={`p-2 text-right font-mono font-bold text-lg ${
                                  balance > 0
                                    ? 'text-red-600'
                                    : balance < 0
                                      ? 'text-orange-600'
                                      : 'text-green-600'
                                }`}
                              >
                                ${balance.toFixed(2)}
                              </td>
                              <td className="p-2"></td>
                            </tr>
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      {/* Column label header row */}
                      <tr className="bg-gray-700 text-white font-bold border-t-4 border-gray-500">
                        <td className="p-3 text-sm uppercase tracking-wide" colSpan={8}>
                          Grand Totals
                        </td>
                        <td className="p-3 text-right text-xs uppercase tracking-wide text-gray-300">
                          Payments
                        </td>
                        <td className="p-3 text-right text-xs uppercase tracking-wide text-gray-300">
                          Balance
                        </td>
                        <td colSpan={2} className="p-3"></td>
                      </tr>
                      {/* Payments Received */}
                      <tr className="bg-green-50 font-semibold border-b border-green-200">
                        <td className="p-3 pl-6 text-green-800" colSpan={8}>
                          Payments Received
                        </td>
                        <td className="p-3 text-right font-mono text-green-700">
                          ${totals.totalPaid.toFixed(2)}
                        </td>
                        <td className="p-3"></td>
                        <td colSpan={2} className="p-3"></td>
                      </tr>
                      {/* Outstanding Balance */}
                      <tr
                        className={`font-semibold border-b ${
                          totals.totalOutstanding > 0
                            ? 'bg-red-50 border-red-200'
                            : totals.totalOutstanding < 0
                              ? 'bg-orange-50 border-orange-200'
                              : 'bg-green-50 border-green-200'
                        }`}
                      >
                        <td
                          className={`p-3 pl-6 ${
                            totals.totalOutstanding > 0
                              ? 'text-red-800'
                              : totals.totalOutstanding < 0
                                ? 'text-orange-800'
                                : 'text-green-800'
                          }`}
                          colSpan={8}
                        >
                          Outstanding Balance
                        </td>
                        <td className="p-3"></td>
                        <td
                          className={`p-3 text-right font-mono text-lg font-bold ${
                            totals.totalOutstanding > 0
                              ? 'text-red-600'
                              : totals.totalOutstanding < 0
                                ? 'text-orange-600'
                                : 'text-green-600'
                          }`}
                        >
                          ${totals.totalOutstanding.toFixed(2)}
                        </td>
                        <td colSpan={2} className="p-3"></td>
                      </tr>
                      {/* Fees Waived */}
                      {totals.totalFeesWaived > 0 && (
                        <tr className="bg-purple-50 font-semibold border-b border-purple-200">
                          <td className="p-3 pl-6 text-purple-800" colSpan={8}>
                            Fees Waived
                          </td>
                          <td className="p-3 text-right font-mono text-purple-700">
                            ${totals.totalFeesWaived.toFixed(2)}
                          </td>
                          <td className="p-3"></td>
                          <td colSpan={2} className="p-3"></td>
                        </tr>
                      )}
                    </tfoot>
                  </table>
                </div>
              </CardContent>
            </Card>
          </>
        ) : (
          /* BREAK-EVEN TAB */
          <div className="space-y-6">
            {/* Header */}
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-2xl font-bold text-gray-900">Break-Even Analysis</h2>
                <p className="text-gray-600 mt-1">
                  Estimate how many runs you need to cover your costs
                </p>
              </div>
              <div className="flex space-x-2">
                <Button
                  variant="outline"
                  onClick={exportBreakEvenAnalysis}
                  className="border-orange-600 text-orange-600 hover:bg-orange-50"
                >
                  <Download className="h-4 w-4 mr-2" />
                  Export Analysis
                </Button>
                <Button
                  onClick={handleSaveBreakEven}
                  disabled={saving}
                  className="bg-orange-600 hover:bg-orange-700"
                >
                  <Save className="h-4 w-4 mr-2" />
                  {saving ? 'Saving...' : 'Save Configuration'}
                </Button>
              </div>
            </div>

            {/* Section 1 — Fixed Costs (read-only from Tab 1) */}
            <Card>
              <CardHeader>
                <CardTitle>Fixed Costs</CardTitle>
                <CardDescription>
                  Auto-pulled from your Trial Expenses — these are your known costs before entries
                  are counted. C-WAGS fees and Judge Fees marked Per Run are excluded here because
                  they are calculated with each run below.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {expenses.filter((expense) => !(expense.expense_category === 'Judge Fees' && expense.paid_to === 'per_run')).length === 0 ? (
                  <p className="text-sm text-gray-500 italic">
                    No fixed expenses added yet. Per-run costs are shown with Entry Fee Configuration.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {expenses
                      .filter((expense) => !(expense.expense_category === 'Judge Fees' && expense.paid_to === 'per_run'))
                      .map((expense, index) => (
                      <div key={index} className="flex justify-between text-sm">
                        <span className="text-gray-600">
                          {expense.expense_category}
                          {expense.description ? ` — ${expense.description}` : ''}
                        </span>
                        <span className="font-semibold">
                          ${`${(expense.paid_to === 'waived' ? 0 : expense.amount || 0).toFixed(2)}`}
                        </span>
                      </div>
                    ))}
                    <div className="flex justify-between pt-2 border-t font-semibold text-red-700">
                      <span>Total Fixed Costs</span>
                      <span>
                        $
                        {expenses
                          .reduce((sum, e) => {
                            if (e.expense_category === 'Judge Fees' && e.paid_to === 'per_run') return sum;
                            if (e.paid_to === 'waived') return sum;
                            return sum + (e.amount || 0);
                          }, 0)
                          .toFixed(2)}
                      </span>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Section 2 — Entry Fee Configuration */}
            <Card>
              <CardHeader>
                <CardTitle>Entry Fee Configuration</CardTitle>
                <CardDescription>
                  Set your entry fee and C-WAGS fee per run.
                  <span className="text-blue-600 font-medium">
                    {' '}
                    The C-WAGS fee you enter here also drives the auto-calculated C-WAGS expense
                    line on the Expenses & Payments tab.
                  </span>
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 gap-6">
                  <div>
                    <Label>Regular Entry Fee (per run)</Label>
                    <p className="text-xs text-gray-500 mb-1">
                      What you charge competitors per run
                    </p>
                    <div className="relative">
                      <span className="absolute left-3 top-2.5 text-gray-500">$</span>
                      <Input
                        type="number"
                        step="0.01"
                        value={breakEvenData.regular_entry_fee}
                        onChange={(e) =>
                          setBreakEvenData({
                            ...breakEvenData,
                            regular_entry_fee: parseFloat(e.target.value) || 0,
                          })
                        }
                        className="pl-7"
                      />
                    </div>
                  </div>
                  <div>
                    <Label>C-WAGS Fee (per run)</Label>
                    <p className="text-xs text-gray-500 mb-1">
                      What C-WAGS charges per regular run — also used on Expenses & Payments tab
                    </p>
                    <div className="relative">
                      <span className="absolute left-3 top-2.5 text-gray-500">$</span>
                      <Input
                        type="number"
                        step="0.01"
                        value={breakEvenData.regular_cwags_fee}
                        onChange={(e) =>
                          setBreakEvenData({
                            ...breakEvenData,
                            regular_cwags_fee: parseFloat(e.target.value) || 0,
                          })
                        }
                        className="pl-7"
                      />
                    </div>
                  </div>
                </div>

                {expenses.some((expense) => expense.expense_category === 'Judge Fees' && expense.paid_to === 'per_run') && (
                  <div className="mt-4 rounded border border-blue-200 bg-blue-50 p-3 text-sm">
                    <p className="font-semibold text-blue-900">Per-run judge costs</p>
                    <p className="mt-1 text-blue-800">
                      These are operating costs alongside the C-WAGS fee, not fixed expenses. They
                      are deducted from each run&apos;s contribution in Break-Even Analysis.
                    </p>
                    <div className="mt-2 space-y-1 text-blue-900">
                      {expenses
                        .filter((expense) => expense.expense_category === 'Judge Fees' && expense.paid_to === 'per_run')
                        .map((expense) => (
                          <div key={expense.id || `${expense.description}-${expense.amount}`} className="flex justify-between gap-4">
                            <span>{expense.description || 'Judge'}</span>
                            <span className="font-semibold">${(expense.amount || 0).toFixed(2)}/run</span>
                          </div>
                        ))}
                    </div>
                  </div>
                )}

                {/* Net per run preview */}
                {breakEvenData.regular_entry_fee > 0 && (
                  <div className="mt-4 p-3 bg-gray-50 rounded border text-sm">
                    <span className="text-gray-600">Net per paid run: </span>
                    <span className="font-semibold">
                      ${breakEvenData.regular_entry_fee.toFixed(2)} entry − $
                      {breakEvenData.regular_cwags_fee.toFixed(2)} C-WAGS − $
                      {perRunJudgeCosts.averagePerRun.toFixed(2)} judge =
                    </span>
                    <span className="font-bold text-green-700 ml-1">
                      $
                      {(breakEvenData.regular_entry_fee - breakEvenData.regular_cwags_fee - perRunJudgeCosts.averagePerRun).toFixed(2)}
                    </span>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Section 3 — Break-Even Results */}
            <Card className="border-orange-300">
              <CardHeader>
                <CardTitle className="flex items-center">
                  <Calculator className="h-5 w-5 mr-2 text-orange-600" />
                  Break-Even Calculation
                </CardTitle>
              </CardHeader>
              <CardContent>
                {(() => {
                  const fixedCosts = expenses.reduce((sum, e) => {
                    if (e.expense_category === 'Judge Fees' && e.paid_to === 'per_run') return sum;
                    if (e.paid_to === 'waived') return sum;
                    return sum + (e.amount || 0);
                  }, 0);
                  const judgeRunCosts = calculatePerRunJudgeCosts(expenses, trialJudges);

                  const runSummary = summarizeRunAccounting(competitors);
                  const actualWaivedRegularRuns = runSummary.waivedRegularRuns;
                  const actualWaivedFeoRuns = runSummary.waivedFeoRuns;
                  const waivedBurden = calculateWaivedRegularCwagsCost(
                    runSummary,
                    breakEvenData.regular_cwags_fee
                  );
                  const waivedJudgeBurden =
                    (actualWaivedRegularRuns + actualWaivedFeoRuns) * judgeRunCosts.averagePerRun;
                  const totalTocover = fixedCosts + waivedBurden + waivedJudgeBurden;
                  const netPerRun =
                    breakEvenData.regular_entry_fee -
                    breakEvenData.regular_cwags_fee -
                    judgeRunCosts.averagePerRun;
                  const breakEvenRuns = netPerRun > 0 ? Math.ceil(totalTocover / netPerRun) : 0;

                  const totalPaidRuns = runSummary.paidRegularRuns;
                  const totalPaidFeoRuns = runSummary.paidFeoRuns;
                  const currentRevenue =
                    totalPaidRuns * netPerRun +
                    totalPaidFeoRuns * (breakEvenData.feo_entry_fee - judgeRunCosts.averagePerRun);
                  const currentNetIncome = currentRevenue - totalTocover;
                  const isConfigured =
                    Number(breakEvenData.regular_entry_fee) > 0 &&
                    Number(breakEvenData.regular_cwags_fee) > 0;
                  const isProfitable = isConfigured && currentNetIncome >= 0;

                  return (
                    <div className="space-y-4">
                      {/* The math shown clearly */}
                      <div className="bg-gray-50 rounded p-4 space-y-2 text-sm font-mono">
                        <div className="flex justify-between">
                          <span className="text-gray-600">Fixed Costs (from expenses):</span>
                          <span>${fixedCosts.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-600">
                            Per-run judge cost (weighted average; excluded from fixed costs):
                          </span>
                          <span>${judgeRunCosts.averagePerRun.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-600">
                            + C-WAGS Fee on Waived Regular Runs ({actualWaivedRegularRuns} runs × $
                            {breakEvenData.regular_cwags_fee.toFixed(2)}):
                          </span>
                          <span className="text-red-600">+${waivedBurden.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-600">
                            + Judge cost on waived runs ({actualWaivedRegularRuns + actualWaivedFeoRuns} runs):
                          </span>
                          <span className="text-red-600">+${waivedJudgeBurden.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between border-t pt-2 font-bold">
                          <span>= Total to Cover:</span>
                          <span>${totalTocover.toFixed(2)}</span>
                        </div>
                        <div className="text-xs text-gray-500 font-sans">
                          Per-run judge fees are taken out of each run&apos;s contribution. Flat judge
                          fees remain fixed expenses. FEO runs have no C-WAGS fee but do include the
                          weighted judge cost.
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-600">
                            ÷ Net per paid Regular run (${breakEvenData.regular_entry_fee.toFixed(2)} − $
                            {breakEvenData.regular_cwags_fee.toFixed(2)} C-WAGS − ${judgeRunCosts.averagePerRun.toFixed(2)} judge):
                          </span>
                          <span>${netPerRun.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between border-t pt-2 text-lg font-bold text-orange-700">
                          <span>= Break-Even Paid Runs Needed:</span>
                          <span>{breakEvenRuns}</span>
                        </div>
                      </div>

                      {/* Current status */}
                      <div className="grid grid-cols-3 gap-4 text-center">
                        <div className="bg-blue-50 p-3 rounded border border-blue-200">
                          <div className="text-xs text-blue-600">Current Paid Runs</div>
                          <div className="text-2xl font-bold text-blue-700">{totalPaidRuns}</div>
                        </div>
                        <div className="bg-orange-50 p-3 rounded border border-orange-200">
                          <div className="text-xs text-orange-600">Break-Even Target</div>
                          <div className="text-2xl font-bold text-orange-700">{breakEvenRuns}</div>
                        </div>
                        <div
                          className={`p-3 rounded border ${isProfitable ? 'bg-green-50 border-green-200' : 'bg-red-50 border-red-200'}`}
                        >
                          <div
                            className={`text-xs ${isProfitable ? 'text-green-600' : 'text-red-600'}`}
                          >
                            Net Income
                          </div>
                          <div
                            className={`text-2xl font-bold ${isProfitable ? 'text-green-700' : 'text-red-700'}`}
                          >
                            ${Math.abs(currentNetIncome).toFixed(2)}
                          </div>
                        </div>
                      </div>

                      {/* Result */}
                      <Alert
                        className={
                          isProfitable
                            ? 'border-green-300 bg-green-50'
                            : 'border-orange-300 bg-orange-50'
                        }
                      >
                        {!isConfigured ? (
                          <AlertCircle className="h-4 w-4 text-gray-600" />
                        ) : isProfitable ? (
                          <CheckCircle className="h-4 w-4 text-green-600" />
                        ) : (
                          <AlertCircle className="h-4 w-4 text-orange-600" />
                        )}
                        <AlertDescription
                          className={isProfitable ? 'text-green-800' : 'text-orange-800'}
                        >
                          {!isConfigured ? (
                            <span className="font-semibold">
                              Not configured — enter the regular entry fee and C-WAGS fee.
                            </span>
                          ) : isProfitable ? (
                            <span className="font-semibold">
                              ✓ Profitable! You are ${currentNetIncome.toFixed(2)} above break-even
                              with {totalPaidRuns} paid runs.
                            </span>
                          ) : (
                            <span className="font-semibold">
                              You need {breakEvenRuns - totalPaidRuns} more paid runs to break even.
                            </span>
                          )}
                        </AlertDescription>
                      </Alert>

                      {/* Progress bar */}
                      {breakEvenRuns > 0 && (
                        <div>
                          <div className="flex justify-between text-xs text-gray-500 mb-1">
                            <span>Progress to Break-Even</span>
                            <span>
                              {Math.min(100, Math.round((totalPaidRuns / breakEvenRuns) * 100))}%
                            </span>
                          </div>
                          <div className="w-full bg-gray-200 rounded-full h-3">
                            <div
                              className={`h-3 rounded-full transition-all ${isProfitable ? 'bg-green-500' : 'bg-orange-500'}`}
                              style={{
                                width: `${Math.min(100, (totalPaidRuns / breakEvenRuns) * 100)}%`,
                              }}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </CardContent>
            </Card>
          </div>
        )}

        {/* Payment Modal */}
        <Dialog open={showPaymentModal} onOpenChange={setShowPaymentModal}>
          <DialogContent className="bg-white">
            <DialogHeader>
              <DialogTitle>Record Payment</DialogTitle>
              <DialogDescription>
                {selectedCompetitor?.handler_name} - {selectedCompetitor?.dog_call_name}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              {selectedCompetitor?.payment_history &&
                selectedCompetitor.payment_history.length > 0 && (
                  <div className="bg-gray-50 p-3 rounded border">
                    <div className="text-sm font-semibold mb-2">Payment History:</div>
                    {selectedCompetitor.payment_history.map((payment, idx) => (
                      <div key={idx} className="text-xs text-gray-600 mb-1">
                        ${payment.amount.toFixed(2)} - {payment.payment_method} -{' '}
                        {formatDateOnly(payment.payment_date) || '-'}
                        {payment.payment_received_by && ` (by ${payment.payment_received_by})`}
                      </div>
                    ))}
                  </div>
                )}

              <div>
                <Label>
                  Amount Owed: $
                  {selectedCompetitor?.fees_waived
                    ? '0.00'
                    : (selectedCompetitor?.amount_owed || 0).toFixed(2)}
                </Label>
                <Label>Already Paid: ${(selectedCompetitor?.amount_paid || 0).toFixed(2)}</Label>
                <Label>
                  Remaining: $
                  {(
                    (selectedCompetitor?.fees_waived ? 0 : selectedCompetitor?.amount_owed || 0) -
                    (selectedCompetitor?.amount_paid || 0)
                  ).toFixed(2)}
                </Label>
              </div>

              <div>
                <Label>Payment Amount *</Label>
                <Input
                  type="number"
                  step="0.01"
                  value={paymentAmount}
                  onChange={(e) => setPaymentAmount(e.target.value)}
                  placeholder="0.00"
                />
              </div>

              <div>
                <Label>Payment Method *</Label>
                <Select value={paymentMethod} onValueChange={setPaymentMethod}>
                  <SelectTrigger className="bg-white">
                    <SelectValue placeholder="Select method" />
                  </SelectTrigger>
                  <SelectContent className="bg-white">
                    {PAYMENT_METHODS.map((method) => (
                      <SelectItem key={method} value={method}>
                        {method}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label>Received By</Label>
                <Input
                  value={paymentReceivedBy}
                  onChange={(e) => setPaymentReceivedBy(e.target.value)}
                  placeholder="Your name"
                />
              </div>

              <div>
                <Label>Payment Date</Label>
                <Input
                  type="date"
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                />
              </div>

              <div>
                <Label>Notes</Label>
                <Textarea
                  value={paymentNotes}
                  onChange={(e) => setPaymentNotes(e.target.value)}
                  placeholder="Optional notes"
                  rows={2}
                />
              </div>

              <div className="flex justify-end space-x-2 pt-4">
                <Button variant="outline" onClick={() => setShowPaymentModal(false)}>
                  Cancel
                </Button>
                <Button onClick={recordPayment} disabled={saving}>
                  {saving ? 'Saving...' : 'Record Payment'}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Edit Payment Modal */}
        <Dialog open={showEditPaymentModal} onOpenChange={setShowEditPaymentModal}>
          <DialogContent className="bg-white">
            <DialogHeader>
              <DialogTitle>Edit Payment</DialogTitle>
              <DialogDescription>Correct the payment details</DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <Alert>
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>
                  Editing this payment will recalculate the entry balance automatically.
                </AlertDescription>
              </Alert>

              <div>
                <Label>Payment Amount *</Label>
                <Input
                  type="number"
                  step="0.01"
                  value={editPaymentAmount}
                  onChange={(e) => setEditPaymentAmount(e.target.value)}
                  placeholder="0.00"
                />
              </div>

              <div>
                <Label>Payment Method *</Label>
                <Select value={editPaymentMethod} onValueChange={setEditPaymentMethod}>
                  <SelectTrigger className="bg-white">
                    <SelectValue placeholder="Select method" />
                  </SelectTrigger>
                  <SelectContent className="bg-white">
                    {PAYMENT_METHODS.map((method) => (
                      <SelectItem key={method} value={method}>
                        {method}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label>Received By</Label>
                <Input
                  value={editPaymentReceivedBy}
                  onChange={(e) => setEditPaymentReceivedBy(e.target.value)}
                  placeholder="Your name"
                />
              </div>

              <div>
                <Label>Payment Date</Label>
                <Input
                  type="date"
                  value={editPaymentDate}
                  onChange={(e) => setEditPaymentDate(e.target.value)}
                />
              </div>

              <div>
                <Label>Notes</Label>
                <Textarea
                  value={editPaymentNotes}
                  onChange={(e) => setEditPaymentNotes(e.target.value)}
                  placeholder="Optional notes"
                  rows={2}
                />
              </div>

              <div className="flex justify-end space-x-2 pt-4">
                <Button variant="outline" onClick={() => setShowEditPaymentModal(false)}>
                  Cancel
                </Button>
                <Button onClick={updatePayment} disabled={saving}>
                  {saving ? 'Saving...' : 'Update Payment'}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Refund Modal */}
        <Dialog open={showRefundModal} onOpenChange={setShowRefundModal}>
          <DialogContent className="bg-white">
            <DialogHeader>
              <DialogTitle>Process Refund</DialogTitle>
              <DialogDescription>
                {selectedCompetitor?.handler_name} - {selectedCompetitor?.dog_call_name}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <Alert className="bg-purple-50 border-purple-200">
                <AlertCircle className="h-4 w-4 text-purple-600" />
                <AlertDescription className="text-purple-800">
                  This competitor has overpaid. Process a refund to correct the balance.
                  {selectedCompetitor &&
                    (() => {
                      const effectiveOwed = selectedCompetitor.fees_waived
                        ? 0
                        : selectedCompetitor.amount_owed;
                      const overpayment = selectedCompetitor.amount_paid - effectiveOwed;
                      return overpayment > 0 ? ` Overpayment: $${overpayment.toFixed(2)}` : '';
                    })()}
                </AlertDescription>
              </Alert>

              <div>
                <Label>Refund Amount *</Label>
                <Input
                  type="number"
                  step="0.01"
                  value={refundAmount}
                  onChange={(e) => setRefundAmount(e.target.value)}
                  placeholder="0.00"
                />
              </div>

              <div>
                <Label>Refund Method *</Label>
                <Select value={refundMethod} onValueChange={setRefundMethod}>
                  <SelectTrigger className="bg-white">
                    <SelectValue placeholder="Select method" />
                  </SelectTrigger>
                  <SelectContent>
                    {PAYMENT_METHODS.map((method) => (
                      <SelectItem key={method} value={method}>
                        {method}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label>Issued By</Label>
                <Input
                  value={refundIssuedBy}
                  onChange={(e) => setRefundIssuedBy(e.target.value)}
                  placeholder="Your name"
                />
              </div>

              <div>
                <Label>Refund Date</Label>
                <Input
                  type="date"
                  value={refundDate}
                  onChange={(e) => setRefundDate(e.target.value)}
                />
              </div>

              <div>
                <Label>Notes</Label>
                <Textarea
                  value={refundNotes}
                  onChange={(e) => setRefundNotes(e.target.value)}
                  placeholder="Reason for refund"
                  rows={2}
                />
              </div>

              <div className="flex justify-end space-x-2 pt-4">
                <Button variant="outline" onClick={() => setShowRefundModal(false)}>
                  Cancel
                </Button>
                <Button
                  onClick={processRefund}
                  disabled={saving}
                  className="bg-purple-600 hover:bg-purple-700"
                >
                  {saving ? 'Processing...' : 'Process Refund'}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Waive Fees Modal */}
        <Dialog open={showWaiveModal} onOpenChange={setShowWaiveModal}>
          <DialogContent className="bg-white">
            <DialogHeader>
              <DialogTitle>Waive Entry Fees</DialogTitle>
              <DialogDescription>
                {selectedCompetitor?.handler_name} - {selectedCompetitor?.dog_call_name}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <Alert>
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>
                  This will set the amount owed to $0. Common reasons: volunteering, working for
                  entries, club member discount.
                </AlertDescription>
              </Alert>

              <div>
                <Label>Reason for Waiving Fees *</Label>
                <Textarea
                  value={waiveReason}
                  onChange={(e) => setWaiveReason(e.target.value)}
                  placeholder="e.g., Working trial for entries, Club volunteer, etc."
                  rows={3}
                />
              </div>

              <div className="flex justify-end space-x-2 pt-4">
                <Button variant="outline" onClick={() => setShowWaiveModal(false)}>
                  Cancel
                </Button>
                <Button onClick={waiveFees} disabled={saving}>
                  {saving ? 'Saving...' : 'Waive Fees'}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </MainLayout>
  );
}
