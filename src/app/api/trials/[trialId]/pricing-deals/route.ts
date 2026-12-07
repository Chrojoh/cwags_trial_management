import { NextRequest, NextResponse } from 'next/server';
import { getServiceRoleClient, requireAdministrator } from '@/lib/apiAuth';

const appliesTo = new Set(['handler', 'dog']);
const rewardTypes = new Set(['amount', 'percent']);
const qualificationTypes = new Set(['regular_runs', 'class_runs', 'day_runs', 'trial_runs', 'league_runs', 'early_entry', 'seminar']);

function sanitizeDeal(input: Record<string, unknown>) {
  const qualification = String(input.qualification_type || 'regular_runs');
  const rewardType = String(input.reward_type || 'amount');
  const scope = String(input.applies_to || 'handler');
  if (!appliesTo.has(scope) || !rewardTypes.has(rewardType) || !qualificationTypes.has(qualification)) throw new Error('The pricing deal contains an unsupported rule.');
  const reward = Number(input.reward_value);
  const required = input.required_count === '' || input.required_count == null ? null : Number(input.required_count);
  if (!Number.isFinite(reward) || reward < 0 || (rewardType === 'percent' && reward > 100)) throw new Error('Enter a valid reward. Percentage discounts cannot exceed 100%.');
  if (qualification !== 'early_entry' && qualification !== 'seminar' && (required === null || !Number.isInteger(required) || required < 1)) throw new Error('Enter a whole-number run requirement of at least 1.');
  if (qualification === 'early_entry' && !input.deadline_at) throw new Error('Early-entry pricing needs a deadline.');
  if (qualification === 'class_runs' && (!Array.isArray(input.class_ids) || input.class_ids.length !== 1)) throw new Error('Choose the class that qualifies for this pricing deal.');
  return { name: String(input.name || '').trim().slice(0, 120), is_enabled: input.is_enabled !== false, applies_to: scope, reward_type: rewardType, reward_value: reward, qualification_type: qualification, required_count: qualification === 'early_entry' || qualification === 'seminar' ? null : required, class_ids: qualification === 'class_runs' && Array.isArray(input.class_ids) ? input.class_ids : null, day_numbers: qualification === 'day_runs' && Array.isArray(input.day_numbers) ? input.day_numbers.map(Number).filter(Number.isInteger) : null, deadline_at: qualification === 'early_entry' ? String(input.deadline_at) : null, count_feo: input.count_feo === true, allow_stacking: input.allow_stacking === true, priority: Number.isInteger(Number(input.priority)) ? Number(input.priority) : 0 };
}

async function checkEditable(trialId: string) {
  const service = getServiceRoleClient();
  const { data: trial, error } = await service.from('trials').select('start_date').eq('id', trialId).single();
  if (error || !trial) return { error: NextResponse.json({ error: 'Unable to verify trial dates.' }, { status: 500 }) };
  if (String(trial.start_date) <= new Date().toISOString().slice(0, 10)) return { error: NextResponse.json({ error: 'Pricing deals are locked once the trial has started.' }, { status: 409 }) };
  return { service };
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ trialId: string }> }) {
  const { trialId } = await params; const access = await requireAdministrator(req); if (!access.authorized) return access.response;
  const service = getServiceRoleClient();
  const [{ data: deals, error }, { data: days, error: daysError }] = await Promise.all([
    service.from('trial_pricing_deals').select('*').eq('trial_id', trialId).order('priority').order('created_at'),
    service.from('trial_days').select('id,day_number,trial_date').eq('trial_id', trialId).order('day_number'),
  ]);
  if (error?.code === '42P01') return NextResponse.json({ deals: [], classes: [], days: [], setupRequired: true });
  if (error || daysError) return NextResponse.json({ error: 'Unable to load pricing deals.' }, { status: 500 });
  const dayIds = (days || []).map((day: any) => day.id);
  const { data: classes, error: classesError } = dayIds.length
    ? await service.from('trial_classes').select('id,class_name,class_level,trial_day_id,trial_days(day_number,trial_date)').in('trial_day_id', dayIds).order('class_name')
    : { data: [], error: null };
  if (classesError) return NextResponse.json({ error: 'Unable to load trial classes.' }, { status: 500 });
  return NextResponse.json({ deals: deals || [], classes: classes || [], days: days || [], setupRequired: false });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ trialId: string }> }) {
  const { trialId } = await params; const access = await requireAdministrator(req); if (!access.authorized) return access.response;
  const edit = await checkEditable(trialId); if (edit.error) return edit.error;
  try { const deal = sanitizeDeal(await req.json()); if (!deal.name) return NextResponse.json({ error: 'A deal name is required.' }, { status: 400 }); const { data, error } = await edit.service!.from('trial_pricing_deals').insert({ ...deal, trial_id: trialId }).select('*').single(); if (error?.code === '42P01') return NextResponse.json({ error: 'Install the pricing-deals migration first.' }, { status: 409 }); if (error) throw error; return NextResponse.json({ deal: data }, { status: 201 }); } catch (error: any) { return NextResponse.json({ error: error.message || 'Unable to save pricing deal.' }, { status: 400 }); }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ trialId: string }> }) {
  const { trialId } = await params; const access = await requireAdministrator(req); if (!access.authorized) return access.response;
  const edit = await checkEditable(trialId); if (edit.error) return edit.error;
  try { const body = await req.json(); if (!body.id) return NextResponse.json({ error: 'Choose a pricing deal to update.' }, { status: 400 }); const deal = sanitizeDeal(body); if (!deal.name) return NextResponse.json({ error: 'A deal name is required.' }, { status: 400 }); const { data, error } = await edit.service!.from('trial_pricing_deals').update(deal).eq('id', body.id).eq('trial_id', trialId).select('*').single(); if (error) throw error; return NextResponse.json({ deal: data }); } catch (error: any) { return NextResponse.json({ error: error.message || 'Unable to update pricing deal.' }, { status: 400 }); }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ trialId: string }> }) {
  const { trialId } = await params; const access = await requireAdministrator(req); if (!access.authorized) return access.response;
  const edit = await checkEditable(trialId); if (edit.error) return edit.error;
  const id = new URL(req.url).searchParams.get('id'); if (!id) return NextResponse.json({ error: 'Choose a pricing deal to remove.' }, { status: 400 });
  const { error } = await edit.service!.from('trial_pricing_deals').delete().eq('id', id).eq('trial_id', trialId);
  if (error) return NextResponse.json({ error: 'Unable to remove pricing deal.' }, { status: 500 }); return NextResponse.json({ success: true });
}
