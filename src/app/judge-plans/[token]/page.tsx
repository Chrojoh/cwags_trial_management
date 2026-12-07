'use client';

import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { ArrowDown, ArrowUp, CheckCircle, Loader2, Save } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  OBEDIENCE_RULES,
  defaultObediencePlan,
  validateObediencePlan,
  type ObedienceClassPlan,
  type ObedienceLevel,
} from '@/lib/obedienceRules';

type Round = {
  id: string;
  round_number: number;
  judge_name: string;
  trial_classes: { class_name: string; trial_days?: { day_number?: number; trial_date?: string } };
};
type Revision = { plan?: ObedienceClassPlan; status?: string };

const levelFromName = (name: string): ObedienceLevel => {
  const match = name.match(/(?:obedience\s*)?(?:level\s*)?([1-5])\b/i);
  return (match ? Number(match[1]) : 1) as ObedienceLevel;
};

const labelForRound = (round: Round) => {
  const day = round.trial_classes.trial_days;
  const date = day?.trial_date ? new Date(`${day.trial_date}T12:00:00`).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' }) : '';
  return [`Day ${day?.day_number || ''}`, date, round.trial_classes.class_name, `Round ${round.round_number || 1}`].filter(Boolean).join(' · ');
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
        used.add(index); used.add(positionIndex);
        blocks.push([item, items[positionIndex]]);
        return;
      }
    }
    used.add(index);
    blocks.push([item]);
  });
  return blocks;
};

export default function JudgePlanPage() {
  const { token } = useParams<{ token: string }>();
  const [judgeName, setJudgeName] = useState('');
  const [rounds, setRounds] = useState<Round[]>([]);
  const [plans, setPlans] = useState<Record<string, Revision>>({});
  const [selectedRoundId, setSelectedRoundId] = useState('');
  const [plan, setPlan] = useState<ObedienceClassPlan | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const selectedRound = useMemo(() => rounds.find((round) => round.id === selectedRoundId), [rounds, selectedRoundId]);
  const rules = plan ? OBEDIENCE_RULES[plan.level] : null;
  const issues = plan ? validateObediencePlan(plan) : [];
  const finalized = plans[selectedRoundId]?.status === 'finalized';
  const isLocked = (index: number) => Boolean(rules?.exercises.find((exercise) => exercise.id === plan?.items[index]?.exerciseId)?.fixedPosition);

  const load = async () => {
    try {
      setLoading(true); setError('');
      const response = await fetch(`/api/judge-plans/${encodeURIComponent(token)}`, { cache: 'no-store' });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Unable to load this judge link.');
      setJudgeName(body.judgeName || '');
      setRounds(body.rounds || []);
      setPlans(body.plans || {});
      setSelectedRoundId((current) => current || body.rounds?.[0]?.id || '');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to load this judge link.'); }
    finally { setLoading(false); }
  };
  useEffect(() => { if (token) void load(); }, [token]);
  useEffect(() => {
    if (!selectedRound) return;
    const saved = plans[selectedRound.id]?.plan;
    setPlan(saved || defaultObediencePlan(levelFromName(selectedRound.trial_classes.class_name), selectedRound.id, selectedRound.judge_name));
    setMessage(''); setError('');
  }, [selectedRound, plans]);

  const move = (index: number, direction: -1 | 1) => {
    if (!plan || finalized) return;
    const blocks = linkedPerformanceBlocks([...plan.items]);
    const blockIndex = blocks.findIndex((block) => block.includes(plan.items[index]));
    const targetBlockIndex = blockIndex + direction;
    if (blockIndex < 0 || targetBlockIndex < 0 || targetBlockIndex >= blocks.length) return;
    if (blocks[blockIndex].some((item) => isLocked(plan.items.indexOf(item))) || blocks[targetBlockIndex].some((item) => isLocked(plan.items.indexOf(item)))) return;
    [blocks[blockIndex], blocks[targetBlockIndex]] = [blocks[targetBlockIndex], blocks[blockIndex]];
    const items = blocks.flat();
    items.forEach((item, itemIndex) => { item.performanceOrder = itemIndex + 1; });
    setPlan({ ...plan, status: 'draft', items });
  };

  const canMove = (index: number, direction: -1 | 1) => {
    if (!plan || finalized || isLocked(index)) return false;
    const blocks = linkedPerformanceBlocks(plan.items);
    const blockIndex = blocks.findIndex((block) => block.includes(plan.items[index]));
    const targetBlockIndex = blockIndex + direction;
    return targetBlockIndex >= 0 && targetBlockIndex < blocks.length &&
      !blocks[targetBlockIndex].some((item) => isLocked(plan.items.indexOf(item)));
  };

  const save = async (submit: boolean) => {
    if (!plan || !selectedRound || finalized) return;
    try {
      setSaving(true); setError(''); setMessage('');
      const response = await fetch(`/api/judge-plans/${encodeURIComponent(token)}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roundId: selectedRound.id, plan, submit }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Unable to save the plan.');
      setPlans((current) => ({ ...current, [selectedRound.id]: body.saved }));
      setMessage(submit ? 'Submitted to the secretary for review and final printing.' : 'Draft saved. You can return to this secure link to continue.');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to save the plan.'); }
    finally { setSaving(false); }
  };

  if (loading) return <main className="mx-auto max-w-3xl p-6">Loading judge planning link…</main>;
  if (error && rounds.length === 0) return <main className="mx-auto max-w-3xl p-6"><Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert></main>;

  return <main className="mx-auto max-w-3xl space-y-5 p-6">
    <header><p className="text-sm font-medium text-orange-700">C-Wags Obedience</p><h1 className="text-3xl font-bold">Judge Class Plan</h1><p className="mt-1 text-gray-600">{judgeName}, arrange only the rounds assigned to you. Your secretary reviews and finalizes each submitted plan before printing.</p></header>
    {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
    {message && <Alert><CheckCircle className="h-4 w-4" /><AlertDescription>{message}</AlertDescription></Alert>}
    <Card><CardHeader><CardTitle>Your assigned Obedience rounds</CardTitle></CardHeader><CardContent><Select value={selectedRoundId} onValueChange={setSelectedRoundId}><SelectTrigger className="bg-white"><SelectValue /></SelectTrigger><SelectContent className="bg-white">{rounds.map((round) => <SelectItem key={round.id} value={round.id}>{labelForRound(round)}{plans[round.id]?.status ? ` — ${plans[round.id].status}` : ''}</SelectItem>)}</SelectContent></Select></CardContent></Card>
    {plan && rules && <Card><CardHeader><CardTitle className="flex flex-wrap items-center gap-2">{selectedRound?.trial_classes.class_name} <Badge>{rules.maximumPoints} points · {rules.qualifyingPoints} to qualify</Badge>{finalized && <Badge className="bg-green-700">Finalized by secretary</Badge>}</CardTitle></CardHeader><CardContent className="space-y-4">
      <p className="text-sm text-gray-600">Use the arrows to put exercises in the judge’s intended performance order. The official exercise and point values cannot be changed here.</p>
      {plan.level === 3 && <div className="rounded border border-blue-200 bg-blue-50 p-3"><Label>Required Level 3 Heeling element</Label><Select value={plan.judgeOptions.level3HeelingRequiredElement || ''} disabled={finalized} onValueChange={(value) => setPlan({ ...plan, status: 'draft', judgeOptions: { ...plan.judgeOptions, level3HeelingRequiredElement: value } })}><SelectTrigger className="mt-2 max-w-sm bg-white"><SelectValue placeholder="Choose circle, Figure 8, or 270° turn" /></SelectTrigger><SelectContent className="bg-white"><SelectItem value="circle">Circle</SelectItem><SelectItem value="figure-8">Figure 8</SelectItem><SelectItem value="270-turn">270° turn</SelectItem></SelectContent></Select></div>}
      {plan.items.map((item, index) => { const exercise = rules.exercises.find((entry) => entry.id === item.exerciseId); const locked = isLocked(index); const linkedFollower = item.exerciseId === 'l2-position-change'; const linkedLeader = item.exerciseId === 'l2-call-to-heel'; const segment = item.segment || 1; return <div key={`${item.exerciseId}-${segment}`} className="flex items-center gap-3 rounded border bg-white p-3"><span className="w-7 font-semibold text-gray-500">{index + 1}</span><div className="min-w-0 flex-1"><p className="font-semibold">{exercise?.name || item.exerciseId}{segment > 1 ? ` — section ${segment}` : ''}</p><p className="text-xs text-gray-600">{exercise?.maximumPoints || 0} points · {exercise?.description || ''}</p>{plan.level === 5 && item.exerciseId === 'l5-heeling-figure-8' && <Button type="button" size="sm" variant={Number(plan.judgeOptions.level5FigureEightSegment) === segment ? 'default' : 'outline'} className="mt-2" disabled={finalized} onClick={() => setPlan({ ...plan, status: 'draft', judgeOptions: { ...plan.judgeOptions, level5FigureEightSegment: String(segment) } })}>{Number(plan.judgeOptions.level5FigureEightSegment) === segment ? 'Figure 8 is in this section' : 'Mark this section for Figure 8'}</Button>}</div>{locked && <Badge variant="outline">Rule-locked</Badge>}{linkedLeader && <Badge variant="outline">Linked block</Badge>}{linkedFollower && <Badge variant="outline">Moves with Call to Heel</Badge>}{!locked && !linkedFollower && <><Button type="button" size="icon" variant="outline" disabled={!canMove(index, -1) || saving} onClick={() => move(index, -1)} aria-label="Move exercise earlier"><ArrowUp className="h-4 w-4" /></Button><Button type="button" size="icon" variant="outline" disabled={!canMove(index, 1) || saving} onClick={() => move(index, 1)} aria-label="Move exercise later"><ArrowDown className="h-4 w-4" /></Button></>}</div>; })}
      {issues.length > 0 && <Alert variant="destructive"><AlertDescription><strong>Resolve before submitting:</strong><ul className="mt-2 list-disc pl-5">{issues.map((issue, index) => <li key={`${issue.code}-${index}`}>{issue.message}</li>)}</ul></AlertDescription></Alert>}
      {!finalized && <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={saving} onClick={() => void save(false)}>{saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}Save Draft</Button><Button disabled={saving || issues.length > 0} onClick={() => void save(true)}><CheckCircle className="mr-2 h-4 w-4" />Submit to Secretary</Button></div>}
    </CardContent></Card>}
  </main>;
}
