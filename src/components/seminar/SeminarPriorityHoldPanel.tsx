'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { getSupabaseBrowser } from '@/lib/supabaseBrowser';

type Round = {
  id: string;
  round_number: string | number;
  trial_classes?: { class_name?: string; trial_days?: { day_number?: number; trial_date?: string } | Array<{ day_number?: number; trial_date?: string }> };
};

export function SeminarPriorityHoldPanel({ trialId }: { trialId: string }) {
  const supabase = getSupabaseBrowser();
  const [rounds, setRounds] = useState<Round[]>([]);
  const [slots, setSlots] = useState<Record<string, string>>({});
  const [message, setMessage] = useState('');
  const authHeaders = async (): Promise<Record<string, string>> => {
    const { data: { session } } = await supabase.auth.getSession();
    return session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {};
  };
  const load = async () => {
    const response = await fetch(`/api/trials/${trialId}/seminar/priority-holds`, { headers: await authHeaders(), cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) { setMessage(data.error || 'Unable to load priority holds.'); return; }
    if (data.setupRequired) { setMessage('Install the seminar priority-holds migration before configuring holds.'); return; }
    setRounds(data.rounds || []);
    setSlots(Object.fromEntries((data.holds || []).filter((hold: any) => !hold.released_at).map((hold: any) => [hold.trial_round_id, String(hold.reserved_slots)])));
  };
  useEffect(() => { void load(); }, [trialId]);
  const save = async () => {
    setMessage('Saving priority holds…');
    const holds = Object.entries(slots).map(([roundId, reservedSlots]) => ({ roundId, reservedSlots }));
    const response = await fetch(`/api/trials/${trialId}/seminar/priority-holds`, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...(await authHeaders()) }, body: JSON.stringify({ holds }) });
    const data = await response.json().catch(() => ({}));
    setMessage(response.ok ? 'Priority holds saved. They are not yet applied to public entries.' : data.error || 'Unable to save priority holds.');
    if (response.ok) await load();
  };
  const roundLabel = (round: Round) => {
    const day = Array.isArray(round.trial_classes?.trial_days) ? round.trial_classes?.trial_days[0] : round.trial_classes?.trial_days;
    return `Day ${day?.day_number ?? '?'} · ${round.trial_classes?.class_name ?? 'Class'} · Round ${round.round_number}`;
  };
  return <Card><CardHeader><CardTitle>Seminar priority holds <span className="text-sm font-normal text-slate-500">(administrator test)</span></CardTitle></CardHeader><CardContent className="space-y-3"><p className="text-sm text-slate-700">Reserve a number of places in a round for registered seminar attendees, including auditors. This setup is administrator-only and does not affect current or public entry capacity until the separate, transaction-safe priority-entry step is enabled.</p><div className="max-h-72 space-y-2 overflow-y-auto pr-1">{rounds.map((round) => <label key={round.id} className="flex items-center justify-between gap-3 rounded border bg-white px-3 py-2"><span className="text-sm">{roundLabel(round)}</span><Input aria-label={`${roundLabel(round)} reserved seminar places`} className="w-20 bg-white" type="number" min="0" value={slots[round.id] || ''} placeholder="0" onChange={(event) => setSlots((current) => ({ ...current, [round.id]: event.target.value }))} /></label>)}</div><Button onClick={save}>Save priority holds</Button>{message && <p className="text-sm" aria-live="polite">{message}</p>}</CardContent></Card>;
}
