'use client';

import { useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ArrowDown, ArrowLeft, ArrowUp, CheckCircle, ChevronDown, ChevronUp, Circle, Copy, Eye, GripVertical, Info, Link2, ListChecks, LockKeyhole, Plus, Save, Trash2 } from 'lucide-react';
import MainLayout from '@/components/layout/mainLayout';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { getSupabaseBrowser } from '@/lib/supabaseBrowser';
import {
  OBEDIENCE_GENERAL_NON_QUALIFYING,
  OBEDIENCE_RULES,
  defaultObediencePlan,
  validateObediencePlan,
  type ObedienceClassPlan,
  type ObedienceLevel,
  type ObediencePlanStatus,
} from '@/lib/obedienceRules';

interface RoundModel {
  id: string;
  round_number: number;
  judge_name: string;
  trial_classes: { class_name: string; trial_days?: { day_number?: number; trial_date?: string } };
}

interface JudgePlanLink {
  id: string;
  judge_name: string;
  status: 'active' | 'revoked' | 'expired';
  expires_at: string;
  last_accessed_at?: string | null;
}

const formatTrialDay = (round: RoundModel) => {
  const day = round.trial_classes.trial_days;
  const date = day?.trial_date ? new Date(`${day.trial_date}T12:00:00`).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
  return [day?.day_number ? `Day ${day.day_number}` : '', date].filter(Boolean).join(' · ');
};

const levelFromName = (name: string): ObedienceLevel => {
  const match = name.match(/(?:obedience\s*)?(?:level\s*)?([1-5])\b/i);
  return (match ? Number(match[1]) : 1) as ObedienceLevel;
};

const linkedPerformanceBlocks = (items: ObedienceClassPlan['items']) => {
  const blocks: ObedienceClassPlan['items'][] = [];
  const used = new Set<number>();
  items.forEach((item, index) => {
    if (used.has(index)) return;
    if (item.exerciseId === 'l2-position-change') {
      const callIndex = items.findIndex((candidate) => candidate.exerciseId === 'l2-call-to-heel');
      if (callIndex >= 0 && !used.has(callIndex)) return;
    }
    if (item.exerciseId === 'l2-call-to-heel') {
      const positionIndex = items.findIndex((candidate) => candidate.exerciseId === 'l2-position-change');
      if (positionIndex >= 0) {
        used.add(index);
        used.add(positionIndex);
        blocks.push([item, items[positionIndex]]);
        return;
      }
    }
    used.add(index);
    blocks.push([item]);
  });
  return blocks;
};

const renumberBlocks = (blocks: ObedienceClassPlan['items'][]) => {
  const items = blocks.flat();
  items.forEach((item, index) => item.performanceOrder = index + 1);
  return items;
};

export default function ObediencePlansPage() {
  const { trialId } = useParams<{ trialId: string }>();
  const router = useRouter();
  const [rounds, setRounds] = useState<RoundModel[]>([]);
  const [savedPlans, setSavedPlans] = useState<Record<string, { plan: ObedienceClassPlan }>>({});
  const [savedStatuses, setSavedStatuses] = useState<Record<string, string[]>>({});
  const [selectedRoundId, setSelectedRoundId] = useState('');
  const [plan, setPlan] = useState<ObedienceClassPlan | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [setupRequired, setSetupRequired] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [judgeLinks, setJudgeLinks] = useState<JudgePlanLink[]>([]);
  const [linkJudges, setLinkJudges] = useState<string[]>([]);
  const [selectedLinkJudge, setSelectedLinkJudge] = useState('');
  const [createdJudgeLink, setCreatedJudgeLink] = useState('');
  const [linkSetupRequired, setLinkSetupRequired] = useState(false);
  const [readinessOpen, setReadinessOpen] = useState(true);

  const authHeaders = async () => {
    const { data } = await getSupabaseBrowser().auth.getSession();
    if (!data.session?.access_token) throw new Error('Your session has expired.');
    return { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' };
  };

  const load = async () => {
    try {
      setError('');
      const response = await fetch(`/api/trials/${trialId}/obedience-plans`, { headers: await authHeaders(), cache: 'no-store' });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Unable to load Obedience plans.');
      setRounds(body.rounds || []);
      setSavedPlans(body.plans || {});
      setSavedStatuses(body.savedStatuses || {});
      setSetupRequired(!!body.setupRequired);
      if (body.rounds?.length) setSelectedRoundId((current) => current || body.rounds[0].id);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to load Obedience plans.'); }
    finally { setLoading(false); }
  };
  const loadJudgeLinks = async () => {
    try {
      const response = await fetch(`/api/trials/${trialId}/judge-plan-links`, { headers: await authHeaders(), cache: 'no-store' });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Unable to load judge planning links.');
      setJudgeLinks(body.links || []);
      setLinkJudges(body.judges || []);
      setLinkSetupRequired(!!body.setupRequired);
      setSelectedLinkJudge((current) => current || body.judges?.[0] || '');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to load judge planning links.'); }
  };
  useEffect(() => { void load(); void loadJudgeLinks(); }, [trialId]);
  useEffect(() => {
    const refreshAfterJudgeWork = () => {
      if (document.visibilityState === 'visible') {
        void load();
        void loadJudgeLinks();
      }
    };
    window.addEventListener('focus', refreshAfterJudgeWork);
    document.addEventListener('visibilitychange', refreshAfterJudgeWork);
    return () => {
      window.removeEventListener('focus', refreshAfterJudgeWork);
      document.removeEventListener('visibilitychange', refreshAfterJudgeWork);
    };
  }, [trialId]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!dirty) return;
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const selectedRound = useMemo(() => rounds.find((round) => round.id === selectedRoundId), [rounds, selectedRoundId]);
  useEffect(() => {
    if (!selectedRound) return;
    const saved = savedPlans[selectedRound.id]?.plan;
    const nextPlan = saved || defaultObediencePlan(levelFromName(selectedRound.trial_classes.class_name), selectedRound.id, selectedRound.judge_name);
    setPlan({ ...nextPlan, items: renumberBlocks(linkedPerformanceBlocks([...nextPlan.items])) });
    setDirty(false);
    setMessage(''); setError('');
  }, [selectedRound, savedPlans]);

  const rules = plan ? OBEDIENCE_RULES[plan.level] : null;
  const issues = plan ? validateObediencePlan(plan) : [];
  const completedStatuses = savedStatuses[selectedRoundId] || [];
  const hasSavedDraft = completedStatuses.includes('draft');
  const hasSubmittedPlan = completedStatuses.includes('submitted');
  const allRoundsFinalized = rounds.length > 0 && rounds.every((round) => savedPlans[round.id]?.plan?.status === 'finalized');
  const readinessItems = useMemo(() => {
    if (!plan || !selectedRound) return [];
    const rulesChecked = issues.length === 0;
    const saved = !dirty && (hasSavedDraft || hasSubmittedPlan || plan.status === 'finalized');
    const submitted = hasSubmittedPlan || plan.status === 'finalized';
    const finalized = plan.status === 'finalized';
    return [
      {
        complete: true,
        label: `${selectedRound.trial_classes.class_name}, Round ${selectedRound.round_number} selected`,
      },
      {
        complete: rulesChecked,
        label: rulesChecked ? 'Required course rules are complete' : `${issues.length} rule ${issues.length === 1 ? 'item needs' : 'items need'} attention`,
      },
      {
        complete: saved,
        label: saved ? 'Current judge order is saved' : 'Save the current judge order',
      },
      {
        complete: submitted,
        label: submitted ? 'Plan is submitted for secretary review' : 'Mark Submitted when the judge order is ready',
      },
      {
        complete: finalized,
        label: finalized ? 'Ready to print official score sheets' : rulesChecked ? 'Finalize for Printing when approved' : 'Finalizing is blocked until rule items are resolved',
      },
    ];
  }, [dirty, hasSavedDraft, hasSubmittedPlan, issues.length, plan, selectedRound]);
  const isLocked = (index: number) => {
    if (!plan || !rules) return true;
    const definition = rules.exercises.find((exercise) => exercise.id === plan.items[index]?.exerciseId);
    return Boolean(definition?.fixedPosition) && (plan.items[index]?.segment || 1) === 1;
  };

  const addHeelingSection = (exerciseId: string) => {
    if (!plan || !rules) return;
    const definition = rules.exercises.find((exercise) => exercise.id === exerciseId);
    if (!definition?.allowsPerformanceSegments) return;
    const segments = plan.items.filter((item) => item.exerciseId === exerciseId).map((item) => item.segment || 1);
    if (definition.maximumPerformanceSegments && segments.length >= definition.maximumPerformanceSegments) return;
    const nextSegment = Math.max(...segments, 0) + 1;
    const items = [...plan.items];
    const fixedEndingIndex = items.findIndex((item) => {
      const itemDefinition = rules.exercises.find((exercise) => exercise.id === item.exerciseId);
      return itemDefinition?.fixedPosition === 'last-off-leash' || itemDefinition?.fixedPosition === 'last';
    });
    const insertAt = fixedEndingIndex >= 0 ? fixedEndingIndex : items.length;
    items.splice(insertAt, 0, { exerciseId, performanceOrder: insertAt + 1, segment: nextSegment, exerciseFinished: true });
    items.forEach((item, itemIndex) => item.performanceOrder = itemIndex + 1);
    setPlan({ ...plan, status: 'draft', items });
    setDirty(true);
  };

  const removeHeelingSection = (index: number) => {
    if (!plan || (plan.items[index]?.segment || 1) === 1) return;
    const items = plan.items.filter((_, itemIndex) => itemIndex !== index);
    items.forEach((item, itemIndex) => item.performanceOrder = itemIndex + 1);
    const removedSegment = plan.items[index]?.segment || 1;
    const judgeOptions = { ...plan.judgeOptions };
    if (plan.level === 5 && Number(judgeOptions.level5FigureEightSegment) === removedSegment) delete judgeOptions.level5FigureEightSegment;
    setPlan({ ...plan, status: 'draft', items, judgeOptions });
    setDirty(true);
  };

  const updateJudgeOption = (key: string, value: string) => {
    if (!plan) return;
    setPlan({ ...plan, status: 'draft', judgeOptions: { ...plan.judgeOptions, [key]: value } });
    setDirty(true);
  };

  const toggleHeelingCombination = (index: number, combined: boolean) => {
    if (!plan) return;
    const items = plan.items.map((item, itemIndex) => itemIndex === index ? { ...item, exerciseFinished: !combined } : item);
    setPlan({ ...plan, status: 'draft', items });
    setDirty(true);
  };
  const move = (index: number, direction: -1 | 1) => {
    if (!plan) return;
    const blocks = linkedPerformanceBlocks([...plan.items]);
    const blockIndex = blocks.findIndex((block) => block.includes(plan.items[index]));
    const targetBlockIndex = blockIndex + direction;
    if (blockIndex < 0 || targetBlockIndex < 0 || targetBlockIndex >= blocks.length) return;
    const sourceLocked = blocks[blockIndex].some((item) => isLocked(plan.items.indexOf(item)));
    const targetLocked = blocks[targetBlockIndex].some((item) => isLocked(plan.items.indexOf(item)));
    if (sourceLocked || targetLocked) return;
    [blocks[blockIndex], blocks[targetBlockIndex]] = [blocks[targetBlockIndex], blocks[blockIndex]];
    const items = renumberBlocks(blocks);
    setPlan({ ...plan, status: 'draft', items });
    setDirty(true);
  };

  const moveTo = (fromIndex: number, toIndex: number) => {
    if (!plan || fromIndex === toIndex || isLocked(fromIndex) || isLocked(toIndex)) return;
    const blocks = linkedPerformanceBlocks([...plan.items]);
    const fromBlockIndex = blocks.findIndex((block) => block.includes(plan.items[fromIndex]));
    const toBlockIndex = blocks.findIndex((block) => block.includes(plan.items[toIndex]));
    if (fromBlockIndex < 0 || toBlockIndex < 0 || fromBlockIndex === toBlockIndex) return;
    if (blocks[fromBlockIndex].some((item) => isLocked(plan.items.indexOf(item))) || blocks[toBlockIndex].some((item) => isLocked(plan.items.indexOf(item)))) return;
    const [moved] = blocks.splice(fromBlockIndex, 1);
    blocks.splice(toBlockIndex, 0, moved);
    const items = renumberBlocks(blocks);
    setPlan({ ...plan, status: 'draft', items });
    setDirty(true);
  };

  const save = async (status: ObediencePlanStatus) => {
    if (!plan) return;
    setSaving(true); setError(''); setMessage('');
    try {
      const response = await fetch(`/api/trials/${trialId}/obedience-plans`, {
        method: 'PUT', headers: await authHeaders(), body: JSON.stringify({ roundId: selectedRoundId, plan, status }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Unable to save the plan.');
      setMessage(status === 'finalized' ? 'Plan finalized. Official score sheets may now use this revision.' : `Plan saved as ${status}.`);
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to save the plan.'); }
    finally { setSaving(false); }
  };

  const createJudgeLink = async () => {
    if (!selectedLinkJudge) return;
    try {
      setSaving(true); setError(''); setMessage('');
      const response = await fetch(`/api/trials/${trialId}/judge-plan-links`, {
        method: 'POST', headers: await authHeaders(), body: JSON.stringify({ judgeName: selectedLinkJudge, expiresInDays: 30 }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Unable to create judge planning link.');
      const url = `${window.location.origin}/judge-plans/${body.token}`;
      setCreatedJudgeLink(url);
      await loadJudgeLinks();
      setMessage(`A private planning link was created for ${selectedLinkJudge}. Copy it before leaving this page; only its secure hash is stored.`);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to create judge planning link.'); }
    finally { setSaving(false); }
  };

  const revokeJudgeLink = async (linkId: string) => {
    try {
      setSaving(true); setError('');
      const response = await fetch(`/api/trials/${trialId}/judge-plan-links`, {
        method: 'PATCH', headers: await authHeaders(), body: JSON.stringify({ linkId, action: 'revoke' }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Unable to revoke the link.');
      await loadJudgeLinks();
      setMessage('Judge planning link revoked. It can no longer be used.');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to revoke the link.'); }
    finally { setSaving(false); }
  };

  const preview = async () => {
    if (!plan || !selectedRound) return;
    setSaving(true); setError(''); setMessage('');
    try {
      if (issues.length > 0) throw new Error('Resolve the displayed plan issues before previewing the score sheet.');
      const [{ createDisciplineScoreSheetPdf }, templateResponse, logoResponse] = await Promise.all([
        import('@/lib/disciplineScoreSheetPdf'),
        fetch(`/templates/obedience-pdf/level-${plan.level}.pdf`),
        fetch('/cwags-logo.png'),
      ]);
      if (!templateResponse.ok || !logoResponse.ok) throw new Error('Unable to load the Obedience preview resources.');
      const bytes = await createDisciplineScoreSheetPdf(
        [{
          id: selectedRound.id,
          class_name: selectedRound.trial_classes.class_name,
          class_type: 'obedience',
          judge_name: selectedRound.judge_name,
          round_number: selectedRound.round_number,
        }],
        [{ selectionId: 'preview', roundId: selectedRound.id, handler: 'Preview Handler', dog: 'Preview Dog', registration: '00-0000-00', runningPosition: 1 }],
        'Class Plan Preview',
        selectedRound.trial_classes.trial_days?.trial_date || 'Date TBA',
        { [plan.level]: new Uint8Array(await templateResponse.arrayBuffer()) },
        new Uint8Array(await logoResponse.arrayBuffer()),
        { [selectedRound.id]: plan },
        { draftPreview: plan.status !== 'finalized' },
      );
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes).buffer], { type: 'application/pdf' }));
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setMessage('Score-sheet preview opened in a new tab. Draft and submitted plans are marked as previews.');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to preview the score sheet.'); }
    finally { setSaving(false); }
  };

  return (
    <MainLayout title="Obedience Class Plans">
      <div className="mx-auto max-w-5xl space-y-5 p-6">
        <Button variant="outline" onClick={() => history.back()}><ArrowLeft className="mr-2 h-4 w-4" />Back to Trial</Button>
        <div><h1 className="text-3xl font-bold">Obedience Class Plans</h1><p className="text-gray-600">Arrange each judge&apos;s verified exercise order for the actual class and round.</p></div>
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        {message && <Alert><CheckCircle className="h-4 w-4" /><AlertDescription>{message}</AlertDescription></Alert>}
        {setupRequired && <Alert><AlertDescription>Install <strong>20261016_obedience_class_plans.sql</strong> before saving. You may review and arrange a draft now.</AlertDescription></Alert>}
        {allRoundsFinalized && <Alert className="border-green-400 bg-green-50 text-green-950"><CheckCircle className="h-5 w-5 text-green-700" /><AlertDescription><p className="font-semibold">All Obedience class plans are finalized for printing.</p><p className="mt-1 text-sm">The official Obedience score sheets can now be printed from Running Order &amp; Score Entry.</p><Button className="mt-3 bg-green-700 hover:bg-green-800" onClick={() => router.push(`/dashboard/trials/${trialId}/live-event`)}>Open Running Order &amp; Score Entry</Button></AlertDescription></Alert>}
        {loading ? <p>Loading Obedience rounds…</p> : rounds.length === 0 ? <Alert><AlertDescription>This trial has no Obedience rounds.</AlertDescription></Alert> : (
          <>
            <Card><CardHeader><CardTitle className="flex items-center gap-2"><Link2 className="h-5 w-5" />Optional Judge Planning Links</CardTitle></CardHeader><CardContent className="space-y-3">
              <p className="text-sm text-gray-600">Create one private link per judge. It shows only that judge&apos;s assigned Obedience rounds; they can save drafts and submit their proposed order for your final approval.</p>
              {linkSetupRequired ? <Alert><AlertDescription>Install <strong>20261205_judge_obedience_plan_links.sql</strong> before creating judge planning links.</AlertDescription></Alert> : <>
                <div className="flex flex-wrap gap-2"><Select value={selectedLinkJudge} onValueChange={setSelectedLinkJudge}><SelectTrigger className="w-72 bg-white"><SelectValue placeholder="Choose an assigned judge" /></SelectTrigger><SelectContent className="bg-white">{linkJudges.map((judge) => <SelectItem key={judge} value={judge}>{judge}</SelectItem>)}</SelectContent></Select><Button disabled={saving || !selectedLinkJudge} onClick={() => void createJudgeLink()}><Link2 className="mr-2 h-4 w-4" />Create / Replace Link</Button></div>
                {createdJudgeLink && <div className="rounded border border-green-300 bg-green-50 p-3"><Label className="text-xs">New private judge link</Label><div className="mt-1 flex gap-2"><Input className="bg-white text-xs" readOnly value={createdJudgeLink} /><Button type="button" variant="outline" onClick={() => void navigator.clipboard.writeText(createdJudgeLink)}><Copy className="mr-2 h-4 w-4" />Copy</Button></div><p className="mt-2 text-xs text-green-900">Send this only to the intended judge. Replacing or revoking it disables the old link.</p></div>}
                {judgeLinks.length > 0 && <div className="space-y-2">{judgeLinks.map((link) => <div key={link.id} className="flex flex-wrap items-center gap-2 rounded border bg-white p-3"><div className="min-w-48 flex-1"><strong>{link.judge_name}</strong><p className="text-xs text-gray-600">{link.status === 'active' ? `Active until ${new Date(link.expires_at).toLocaleString()}` : link.status}{link.last_accessed_at ? ` · last opened ${new Date(link.last_accessed_at).toLocaleString()}` : ''}</p></div><Badge className={link.status === 'active' ? 'bg-green-700' : 'bg-slate-600'}>{link.status}</Badge>{link.status === 'active' && <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => void revokeJudgeLink(link.id)}>Revoke</Button>}</div>)}</div>}
              </>}
            </CardContent></Card>
            <Card><CardHeader><CardTitle>Select the class and round</CardTitle></CardHeader><CardContent>
              <Label>Obedience round</Label>
              <Select value={selectedRoundId} onValueChange={setSelectedRoundId}><SelectTrigger className="mt-2 bg-white"><SelectValue /></SelectTrigger><SelectContent className="bg-white">
                {rounds.map((round) => <SelectItem key={round.id} value={round.id}>{formatTrialDay(round)} · {round.trial_classes.class_name} · Round {round.round_number} · {round.judge_name || 'Judge TBA'}</SelectItem>)}
              </SelectContent></Select>
            </CardContent></Card>
            {readinessItems.length > 0 && <aside className="fixed bottom-5 right-5 z-40 w-[calc(100%-2.5rem)] max-w-sm rounded-xl border border-blue-300 bg-white shadow-xl" aria-label="Score sheet readiness checklist">
              <button
                type="button"
                className="flex w-full items-center justify-between gap-3 rounded-xl bg-blue-950 px-4 py-3 text-left text-white"
                onClick={() => setReadinessOpen((open) => !open)}
                aria-expanded={readinessOpen}
              >
                <span className="flex items-center gap-2 font-semibold"><ListChecks className="h-5 w-5" />Score Sheet Readiness</span>
                {readinessOpen ? <ChevronDown className="h-5 w-5" /> : <ChevronUp className="h-5 w-5" />}
              </button>
              {readinessOpen && <div className="space-y-2 p-4 text-sm">
                <p className="text-xs text-slate-600">This panel does not print. It only tracks the selected class plan.</p>
                <ul className="space-y-2">
                  {readinessItems.map((item) => <li key={item.label} className={`flex items-start gap-2 ${item.complete ? 'text-green-800' : 'text-amber-950'}`}>
                    {item.complete ? <CheckCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : <Circle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
                    <span>{item.label}</span>
                  </li>)}
                </ul>
                {plan?.status === 'finalized' && <p className="rounded-md bg-green-50 p-2 text-xs font-medium text-green-900">This plan is locked and ready for the official score-sheet export.</p>}
              </div>}
            </aside>}
            {plan && rules && <Card className={plan.status === 'finalized' ? 'border-green-400 bg-green-50/70' : ''}><CardHeader><CardTitle className="flex flex-wrap items-center gap-2">Obedience {plan.level} <Badge>{rules.maximumPoints} points · {rules.qualifyingPoints} to qualify</Badge><Badge variant="outline">Revision {plan.revision}</Badge><Badge className={plan.status === 'finalized' ? 'bg-green-700' : plan.status === 'submitted' ? 'bg-blue-700' : 'bg-amber-600'}>{plan.status === 'finalized' ? 'Finalized' : plan.status === 'submitted' ? 'Submitted' : 'Draft'}</Badge>{dirty && <Badge variant="destructive">Unsaved changes</Badge>}</CardTitle>{plan.status === 'finalized' && <p className="mt-2 text-sm font-medium text-green-800">This round is locked for printing. Reopen it only if the judge needs to revise the plan.</p>}</CardHeader><CardContent className="space-y-4">
              <p className="text-sm text-gray-600">Drag rows into the judge&apos;s order, or use the arrow buttons. Moving a row changes performance order only; official points and exercise identity cannot be edited.</p>
              {rules.exercises.some((exercise) => exercise.allowsPerformanceSegments) && <Alert className="border-blue-300 bg-blue-50 text-blue-950"><Info className="h-4 w-4" /><AlertDescription>
                <strong>One Heeling exercise, one score:</strong> {rules.exercises.find((exercise) => exercise.allowsPerformanceSegments)?.maximumPerformanceSegments === 2 ? 'At this level, the judge may keep Heeling together or divide it between two course locations.' : 'At this level, the judge may divide Heeling among multiple course locations.'} Added sections do <strong>not</strong> create another exercise or add points. Every section shares the one official {rules.exercises.find((exercise) => exercise.allowsPerformanceSegments)?.maximumPoints}-point maximum; the judge combines deductions from all sections and records one final Heeling score with one 50% qualification check.
              </AlertDescription></Alert>}
              {plan.level === 3 && <div className="rounded-lg border border-blue-200 bg-blue-50 p-4">
                <Label htmlFor="level-3-heeling-element">Required Heeling element</Label>
                <p className="mb-2 text-xs text-blue-900">Select the element the judge included in at least one Heeling section.</p>
                <Select value={plan.judgeOptions.level3HeelingRequiredElement || ''} onValueChange={(value) => updateJudgeOption('level3HeelingRequiredElement', value)}>
                  <SelectTrigger id="level-3-heeling-element" className="max-w-sm bg-white"><SelectValue placeholder="Choose circle, Figure 8, or 270° turn" /></SelectTrigger>
                  <SelectContent className="bg-white"><SelectItem value="circle">Circle</SelectItem><SelectItem value="figure-8">Figure 8</SelectItem><SelectItem value="270-turn">270° turn</SelectItem></SelectContent>
                </Select>
              </div>}
              <div className="space-y-2">{plan.items.map((item, index) => {
                const definition = rules.exercises.find((exercise) => exercise.id === item.exerciseId);
                const segment = item.segment || 1;
                const continuation = Boolean(definition?.allowsPerformanceSegments && segment > 1);
                const locked = Boolean(definition?.fixedPosition) && !continuation;
                const linkedLeader = item.exerciseId === 'l2-call-to-heel';
                const linkedFollower = item.exerciseId === 'l2-position-change';
                return <div
                  key={`${item.exerciseId}-segment-${segment}`}
                  draggable={!locked && !linkedFollower}
                  onDragStart={(event) => {
                    setDraggedIndex(index);
                    setDragOverIndex(index);
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', item.exerciseId);
                  }}
                  onDragOver={(event) => {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'move';
                    setDragOverIndex(index);
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (draggedIndex !== null) moveTo(draggedIndex, index);
                    setDraggedIndex(null);
                    setDragOverIndex(null);
                  }}
                  onDragEnd={() => { setDraggedIndex(null); setDragOverIndex(null); }}
                  className={`flex items-center gap-3 rounded-lg border p-3 transition ${locked ? 'cursor-not-allowed border-slate-300 bg-slate-100' : linkedFollower ? 'border-blue-200 bg-blue-50' : 'cursor-grab bg-white active:cursor-grabbing'} ${dragOverIndex === index && draggedIndex !== index && !locked ? 'border-orange-500 bg-orange-50 shadow-sm' : ''} ${draggedIndex === index ? 'opacity-50' : ''}`}
                >
                  {locked ? <LockKeyhole className="h-5 w-5 shrink-0 text-slate-500" aria-hidden="true" /> : <GripVertical className="h-5 w-5 shrink-0 text-gray-400" aria-hidden="true" />}
                  <span className="w-7 text-center font-bold">{index + 1}</span><div className="min-w-0 flex-1"><p className="font-semibold">{definition?.name || item.exerciseId}{definition?.allowsPerformanceSegments ? ` — Section ${segment}` : ''}</p><p className="text-xs text-gray-500">{continuation ? `Continuation of the same ${definition?.maximumPoints}-point score; no additional points` : definition?.passFail ? 'Pass / Fail' : `${definition?.maximumPoints} points`} · stable ID: {item.exerciseId}</p>
                    {definition && <details className="mt-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm" onClick={(event) => event.stopPropagation()}>
                      <summary className="cursor-pointer font-medium text-slate-800">Exercise description and deductions</summary>
                      <p className="mt-2 text-slate-700">{definition.description}</p>
                      <div className="mt-2 grid gap-2 sm:grid-cols-2">
                        {(['nonQualifying', 'major', 'minor', 'slight'] as const).map((category) => definition.deductions[category]?.length ? <div key={category} className="rounded bg-white p-2">
                          <strong className="text-xs uppercase tracking-wide text-slate-600">{category === 'nonQualifying' ? 'Non-qualifying' : category} deductions</strong>
                          <ul className="mt-1 list-disc pl-5 text-xs text-slate-700">{definition.deductions[category]!.map((note) => <li key={note}>{note}</li>)}</ul>
                        </div> : null)}
                      </div>
                      <p className="mt-2 text-xs text-slate-500">Source: official C-Wags score-sheet template and 2020 rulebook, page{definition.sourcePages.length > 1 ? 's' : ''} {definition.sourcePages.join(', ')}.</p>
                    </details>}
                    {plan.level === 5 && item.exerciseId === 'l5-heeling-figure-8' && <div className="mt-2 flex flex-wrap gap-2" onClick={(event) => event.stopPropagation()}>
                      <Button type="button" size="sm" variant={Number(plan.judgeOptions.level5FigureEightSegment) === segment ? 'default' : 'outline'} onClick={() => updateJudgeOption('level5FigureEightSegment', String(segment))}>
                        {Number(plan.judgeOptions.level5FigureEightSegment) === segment ? 'Figure 8 is in this section' : 'Mark this section for Figure 8'}
                      </Button>
                      <Button type="button" size="sm" variant={item.exerciseFinished === false ? 'default' : 'outline'} disabled={!plan.items[index + 1] || plan.items[index + 1]?.exerciseId === item.exerciseId} onClick={() => toggleHeelingCombination(index, item.exerciseFinished !== false)}>
                        {item.exerciseFinished === false ? `Combined with ${rules.exercises.find((exercise) => exercise.id === plan.items[index + 1]?.exerciseId)?.name || 'next exercise'}` : 'Combine with next exercise'}
                      </Button>
                    </div>}
                  </div>
                  {locked && <Badge variant="outline" className="border-slate-400 bg-white text-slate-700">Rule-locked</Badge>}
                  {linkedLeader && <Badge variant="outline" className="border-blue-400 bg-blue-50 text-blue-800">Linked block</Badge>}
                  {linkedFollower && <Badge variant="outline" className="border-blue-400 bg-white text-blue-800">Moves with Call to Heel</Badge>}
                  {definition?.allowsPerformanceSegments && !continuation && (!definition.maximumPerformanceSegments || plan.items.filter((candidate) => candidate.exerciseId === item.exerciseId).length < definition.maximumPerformanceSegments) && <Button variant="outline" size="sm" onClick={() => addHeelingSection(item.exerciseId)}><Plus className="mr-1 h-4 w-4" />{definition.maximumPerformanceSegments === 2 ? 'Split Heeling into Two Sections' : 'Add Heeling Section'}</Button>}
                  {continuation && <Button variant="outline" size="sm" onClick={() => removeHeelingSection(index)} aria-label={`Remove ${definition?.name} section ${segment}`}><Trash2 className="h-4 w-4" /></Button>}
                  {!locked && <><Button variant="outline" size="sm" disabled={linkedFollower || index === 0 || isLocked(index - 1)} onClick={() => move(index, -1)} aria-label={`Move ${definition?.name} up`}><ArrowUp className="h-4 w-4" /></Button>
                  <Button variant="outline" size="sm" disabled={linkedFollower || index === plan.items.length - 1 || isLocked(index + 1)} onClick={() => move(index, 1)} aria-label={`Move ${definition?.name} down`}><ArrowDown className="h-4 w-4" /></Button></>}
                </div>;
              })}</div>
              {issues.length > 0 && <Alert variant="destructive"><AlertDescription><strong>Resolve before finalizing:</strong><ul className="mt-2 list-disc pl-5">{issues.map((issue, index) => <li key={`${issue.code}-${index}`}>{issue.message}</li>)}</ul></AlertDescription></Alert>}
              <div className="rounded-lg bg-slate-50 p-3 text-sm"><strong>Judge setup notes</strong><ul className="mt-1 list-disc pl-5">{rules.notes.map((note) => <li key={note}>{note}</li>)}</ul></div>
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"><strong>General non-qualifying conditions</strong><p className="mt-1 text-xs">These apply across the score sheet in addition to each exercise&apos;s specific deductions.</p><ul className="mt-2 grid list-disc gap-x-6 pl-5 sm:grid-cols-2">{OBEDIENCE_GENERAL_NON_QUALIFYING.map((note) => <li key={note}>{note}</li>)}</ul></div>
              <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={saving || issues.length > 0} onClick={() => void preview()}><Eye className="mr-2 h-4 w-4" />Preview Score Sheet</Button>{plan.status === 'finalized' ? <Button variant="outline" disabled={saving || setupRequired} onClick={() => void save('draft')}><Save className="mr-2 h-4 w-4" />Reopen for Judge</Button> : <Button variant={hasSavedDraft ? 'default' : 'outline'} className={hasSavedDraft ? 'bg-blue-900 text-white hover:bg-blue-900 hover:text-white disabled:opacity-100' : ''} disabled={saving || setupRequired} onClick={() => void save('draft')}><Save className="mr-2 h-4 w-4" />Save Draft</Button>}<Button variant={hasSubmittedPlan ? 'default' : 'outline'} className={hasSubmittedPlan ? 'bg-blue-900 text-white hover:bg-blue-900 hover:text-white disabled:opacity-100' : ''} disabled={plan.status === 'submitted' || saving || setupRequired} onClick={() => void save('submitted')}>Mark Submitted</Button><Button variant={plan.status === 'finalized' ? 'default' : 'outline'} className={plan.status === 'finalized' ? 'bg-blue-900 text-white hover:bg-blue-900 hover:text-white disabled:opacity-100' : ''} disabled={plan.status === 'finalized' || saving || setupRequired || issues.length > 0} onClick={() => void save('finalized')}><CheckCircle className="mr-2 h-4 w-4" />Finalize for Printing</Button></div>
            </CardContent></Card>}
          </>
        )}
      </div>
    </MainLayout>
  );
}
