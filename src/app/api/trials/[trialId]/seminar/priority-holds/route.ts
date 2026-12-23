import { NextRequest, NextResponse } from 'next/server';
import { getServiceRoleClient, requireAdministrator } from '@/lib/apiAuth';

export const dynamic = 'force-dynamic';

type HoldInput = { roundId?: unknown; reservedSlots?: unknown };

async function validRounds(trialId: string) {
  const { data, error } = await getServiceRoleClient()
    .from('trial_rounds')
    .select('id,round_number,trial_classes!inner(class_name,trial_days!inner(day_number,trial_date,trial_id))')
    .eq('trial_classes.trial_days.trial_id', trialId)
    .order('id');
  if (error) throw error;
  return data || [];
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ trialId: string }> }) {
  const { trialId } = await params;
  const auth = await requireAdministrator(request);
  if (!auth.authorized) return auth.response;
  try {
    const service = getServiceRoleClient();
    const [rounds, holdsResult] = await Promise.all([
      validRounds(trialId),
      service.from('trial_seminar_priority_holds').select('trial_round_id,reserved_slots,released_at').eq('trial_id', trialId),
    ]);
    if (holdsResult.error?.code === '42P01') return NextResponse.json({ setupRequired: true, rounds: [], holds: [] });
    if (holdsResult.error) throw holdsResult.error;
    return NextResponse.json({ setupRequired: false, rounds, holds: holdsResult.data || [] });
  } catch (error) {
    console.error('Loading seminar priority holds failed', error);
    return NextResponse.json({ error: 'Unable to load seminar priority holds.' }, { status: 500 });
  }
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ trialId: string }> }) {
  const { trialId } = await params;
  const auth = await requireAdministrator(request);
  if (!auth.authorized) return auth.response;
  try {
    const body = await request.json();
    const requested = Array.isArray(body.holds) ? body.holds.slice(0, 250) as HoldInput[] : [];
    const rounds = await validRounds(trialId);
    const roundIds = new Set(rounds.map((round: any) => round.id));
    const desired = new Map<string, number>();
    for (const input of requested) {
      const roundId = typeof input.roundId === 'string' ? input.roundId : '';
      const slots = Math.max(0, Math.floor(Number(input.reservedSlots || 0)));
      if (!roundIds.has(roundId)) return NextResponse.json({ error: 'A selected round does not belong to this trial.' }, { status: 400 });
      if (slots > 0) desired.set(roundId, slots);
    }

    const service = getServiceRoleClient();
    const { data: existing, error: existingError } = await service
      .from('trial_seminar_priority_holds')
      .select('trial_round_id,released_at')
      .eq('trial_id', trialId);
    if (existingError?.code === '42P01') return NextResponse.json({ error: 'Install the seminar priority-holds migration first.' }, { status: 409 });
    if (existingError) throw existingError;

    // A released hold intentionally remains released. Creating a new hold is a
    // deliberate later action, not an accidental save of an old form state.
    const removable = (existing || []).filter((hold) => !hold.released_at && !desired.has(hold.trial_round_id));
    if (removable.length) {
      const { error } = await service.from('trial_seminar_priority_holds').delete().eq('trial_id', trialId).in('trial_round_id', removable.map((hold) => hold.trial_round_id));
      if (error) throw error;
    }
    const rows = [...desired].map(([trial_round_id, reserved_slots]) => ({ trial_id: trialId, trial_round_id, reserved_slots, updated_at: new Date().toISOString() }));
    if (rows.length) {
      const { error } = await service.from('trial_seminar_priority_holds').upsert(rows, { onConflict: 'trial_round_id' });
      if (error) throw error;
    }
    return NextResponse.json({ saved: true });
  } catch (error) {
    console.error('Saving seminar priority holds failed', error);
    return NextResponse.json({ error: 'Unable to save seminar priority holds.' }, { status: 500 });
  }
}
