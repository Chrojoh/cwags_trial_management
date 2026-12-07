'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { getSupabaseBrowser } from '@/lib/supabaseBrowser';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type Deal = Record<string, any>;

const blank = (): Deal => ({
  name: '', is_enabled: true, applies_to: 'handler', reward_type: 'amount',
  reward_value: '', qualification_type: 'regular_runs', required_count: 1,
  class_ids: [], day_numbers: [], deadline_at: '', count_feo: false,
  allow_stacking: false, priority: 0,
});

export default function PricingDealsPage() {
  const { trialId } = useParams<{ trialId: string }>();
  const [deals, setDeals] = useState<Deal[]>([]);
  const [classes, setClasses] = useState<any[]>([]);
  const [days, setDays] = useState<any[]>([]);
  const [editing, setEditing] = useState<Deal | null>(null);
  const [message, setMessage] = useState('');
  const supabase = getSupabaseBrowser();

  const headers = async (): Promise<Record<string, string>> => {
    const { data: { session } } = await supabase.auth.getSession();
    return session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {};
  };

  const load = async () => {
    const response = await fetch(`/api/trials/${trialId}/pricing-deals`, { headers: await headers() });
    const data = await response.json();
    setDeals(data.deals || []);
    setClasses(data.classes || []);
    setDays(data.days || []);
    setMessage(data.setupRequired ? 'Install the pricing-deals migration before using this feature.' : '');
  };

  useEffect(() => { void load(); }, [trialId]);

  const save = async () => {
    if (!editing) return;
    setMessage('Saving…');
    const response = await fetch(`/api/trials/${trialId}/pricing-deals`, {
      method: editing.id ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json', ...(await headers()) },
      body: JSON.stringify(editing),
    });
    const data = await response.json();
    if (!response.ok) { setMessage(data.error || 'Could not save this deal.'); return; }
    setEditing(null);
    setMessage('Pricing deal saved.');
    await load();
  };

  const remove = async (id: string) => {
    if (!confirm('Remove this pricing deal? Existing entries are not changed.')) return;
    const response = await fetch(`/api/trials/${trialId}/pricing-deals?id=${id}`, {
      method: 'DELETE', headers: await headers(),
    });
    const data = await response.json();
    setMessage(response.ok ? 'Pricing deal removed.' : data.error || 'Could not remove pricing deal.');
    if (response.ok) await load();
  };

  const toggleDay = (value: number) => setEditing(previous => {
    if (!previous) return previous;
    const current = previous.day_numbers || [];
    return { ...previous, day_numbers: current.includes(value) ? current.filter((item: number) => item !== value) : [...current, value] };
  });

  const field = (key: string, label: string, type = 'text') => (
    <div className="space-y-1">
      <Label htmlFor={key}>{label}</Label>
      <Input id={key} type={type} value={editing?.[key] ?? ''}
        onChange={event => setEditing(previous => previous ? { ...previous, [key]: event.target.value } : previous)} />
    </div>
  );

  const needsCount = editing?.qualification_type !== 'early_entry' && editing?.qualification_type !== 'seminar';

  return (
    <main className="max-w-5xl mx-auto space-y-6 p-6">
      <div>
        <h1 className="text-3xl font-bold">Variable Pricing Deals</h1>
        <p className="mt-1 text-slate-600">Create as many offers as this trial needs. The best qualifying non-stackable offer is used; offers marked stackable can combine.</p>
      </div>
      <div className="rounded border border-amber-200 bg-amber-50 p-4 text-sm">
        <strong>After a drop:</strong> the system recalculates the qualifying runs and removes an unearned discount before it calculates any credit. It never sends money automatically: Financial Summary shows an overpayment for the secretary to review and record as a refund if appropriate.
      </div>
      <Button
        className="border-2 border-orange-700 bg-orange-600 font-semibold text-white shadow-sm hover:border-orange-900 hover:bg-orange-800"
        onClick={() => { setEditing(blank()); setMessage(''); }}
      >
        Add pricing deal
      </Button>
      {message && <p className="text-sm">{message}</p>}

      {editing && (
        <section className="space-y-5 rounded border bg-white p-5">
          <div className="flex justify-between gap-3">
            <h2 className="text-xl font-semibold">{editing.id ? 'Edit pricing deal' : 'New pricing deal'}</h2>
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={editing.is_enabled} onCheckedChange={value => setEditing(previous => previous ? { ...previous, is_enabled: value === true } : previous)} /> Enabled</label>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {field('name', 'Offer name')}
            <div className="space-y-1"><Label>Discount applies per</Label><select className="w-full rounded border bg-white px-3 py-2" value={editing.applies_to} onChange={event => setEditing(previous => previous ? { ...previous, applies_to: event.target.value } : previous)}><option value="handler">Handler — all their dogs together</option><option value="dog">Dog / entry</option></select></div>
            <div className="space-y-1"><Label>Reward</Label><div className="flex gap-2"><select className="rounded border bg-white px-3" value={editing.reward_type} onChange={event => setEditing(previous => previous ? { ...previous, reward_type: event.target.value } : previous)}><option value="amount">Dollar amount</option><option value="percent">Percentage</option></select><Input type="number" min="0" max={editing.reward_type === 'percent' ? 100 : undefined} value={editing.reward_value} onChange={event => setEditing(previous => previous ? { ...previous, reward_value: event.target.value } : previous)} /></div></div>
            <div className="space-y-1"><Label>Qualification</Label><select className="w-full rounded border bg-white px-3 py-2" value={editing.qualification_type} onChange={event => setEditing(previous => previous ? { ...previous, qualification_type: event.target.value, class_ids: event.target.value === 'class_runs' ? previous.class_ids || [] : [] } : previous)}><option value="regular_runs">Number of regular runs</option><option value="class_runs">Runs in one class</option><option value="day_runs">Runs on selected days</option><option value="trial_runs">Runs across this trial</option><option value="league_runs">Runs across all days of this league trial</option><option value="early_entry">Entered by a deadline</option><option value="seminar">Seminar package</option></select></div>
            {needsCount && field('required_count', 'Required run count', 'number')}
            {editing.qualification_type === 'early_entry' && field('deadline_at', 'Entry deadline', 'datetime-local')}
            {field('priority', 'Priority — higher wins among non-stackable offers', 'number')}
          </div>

          {editing.qualification_type === 'class_runs' && (
            <div className="space-y-2">
              <Label htmlFor="eligible-class">Class that qualifies</Label>
              <select id="eligible-class" className="w-full rounded border bg-white px-3 py-2" value={editing.class_ids?.[0] || ''} onChange={event => setEditing(previous => previous ? { ...previous, class_ids: event.target.value ? [event.target.value] : [] } : previous)}>
                <option value="">Choose a class…</option>
                {classes.map(item => <option key={item.id} value={item.id}>{item.trial_days?.day_number ? `Day ${item.trial_days.day_number} · ` : ''}{item.class_name}</option>)}
              </select>
              <p className="text-xs text-slate-600">The required run count is measured in this one class.</p>
            </div>
          )}

          {editing.qualification_type === 'day_runs' && (
            <fieldset className="space-y-2"><legend className="font-medium">Eligible days</legend>{days.map(item => <label key={item.day_number} className="block text-sm"><input className="mr-2" type="checkbox" checked={(editing.day_numbers || []).includes(item.day_number)} onChange={() => toggleDay(item.day_number)} />Day {item.day_number} · {item.trial_date}</label>)}</fieldset>
          )}
          {editing.qualification_type === 'league_runs' && (
            <p className="rounded border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950">League-wide means all active runs across every selected day in this one league trial. For an ordinary multi-day trial, choose <strong>Runs across this trial</strong> instead.</p>
          )}
          <div className="flex flex-wrap gap-5"><label className="flex items-center gap-2 text-sm"><Checkbox checked={editing.count_feo} onCheckedChange={value => setEditing(previous => previous ? { ...previous, count_feo: value === true } : previous)} /> Count FEO runs toward qualification</label><label className="flex items-center gap-2 text-sm"><Checkbox checked={editing.allow_stacking} onCheckedChange={value => setEditing(previous => previous ? { ...previous, allow_stacking: value === true } : previous)} /> May stack with other offers</label></div>
          <div className="flex gap-3"><Button onClick={save}>Save pricing deal</Button><Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button></div>
        </section>
      )}

      <section className="space-y-3"><h2 className="text-xl font-semibold">Current offers</h2>{deals.length === 0 ? <p className="text-slate-600">No variable pricing deals yet.</p> : deals.map(deal => <article className="flex items-start justify-between gap-3 rounded border p-4" key={deal.id}><div><strong>{deal.name}</strong>{!deal.is_enabled && ' (disabled)'}<p className="text-sm text-slate-600">{deal.applies_to} · {deal.qualification_type.replace('_', ' ')} · {deal.reward_type === 'percent' ? `${deal.reward_value}% off` : `$${Number(deal.reward_value).toFixed(2)} off`}{deal.allow_stacking ? ' · stackable' : ' · best offer only'}</p></div><div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => setEditing({ ...deal, class_ids: deal.class_ids || [], day_numbers: deal.day_numbers || [], deadline_at: deal.deadline_at ? String(deal.deadline_at).slice(0, 16) : '' })}>Edit</Button><Button size="sm" variant="destructive" onClick={() => remove(deal.id)}>Remove</Button></div></article>)}</section>
    </main>
  );
}
