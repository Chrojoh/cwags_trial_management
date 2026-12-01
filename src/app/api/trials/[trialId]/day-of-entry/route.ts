import { NextRequest, NextResponse } from 'next/server';
import { getServiceRoleClient, requireTrialPermission } from '@/lib/apiAuth';

export async function POST(request: NextRequest, { params }: { params: Promise<{ trialId: string }> }) {
  try {
    const { trialId } = await params;
    const auth = await requireTrialPermission(request, trialId, 'manage_entries');
    if (!auth.authorized) return auth.response;
    const body = await request.json();
    const roundIds = Array.isArray(body.roundIds)
      ? [...new Set(body.roundIds.filter((id: unknown): id is string => typeof id === 'string'))] : [];
    const { data, error } = await getServiceRoleClient().rpc('add_day_of_entry_rounds_atomic', {
      p_trial_id: trialId, p_round_ids: roundIds,
      p_cwags_number: typeof body.cwagsNumber === 'string' ? body.cwagsNumber : '',
      p_handler_name: typeof body.handlerName === 'string' ? body.handlerName : '',
      p_dog_call_name: typeof body.dogName === 'string' ? body.dogName : '',
      p_entry_type: typeof body.entryType === 'string' ? body.entryType : 'regular',
      p_jump_height: typeof body.jumpHeight === 'string' ? body.jumpHeight : null,
      p_games_subclass: typeof body.gamesSubclass === 'string' ? body.gamesSubclass : null,
      p_changed_by: auth.userId,
    });
    if (error) {
      if (/PGRST202|does not exist|Could not find the function/i.test(error.message || ''))
        return NextResponse.json({ error: 'The required day-of-entry database function is not installed.' }, { status: 503 });
      return NextResponse.json({ error: 'Day-of entry could not be saved.' }, { status: 409 });
    }
    return NextResponse.json({ success: true, result: data });
  } catch (error) {
    console.error('Day-of entry failed:', error);
    return NextResponse.json({ error: 'Day-of entry could not be saved.' }, { status: 500 });
  }
}
