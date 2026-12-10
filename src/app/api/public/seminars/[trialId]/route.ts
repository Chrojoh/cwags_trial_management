import { NextResponse } from 'next/server';
import { getServiceRoleClient } from '@/lib/apiAuth';
import { formatTrialDateTime } from '@/lib/timezone';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ trialId: string }> }) {
  try {
    const { trialId } = await params;
    const service = getServiceRoleClient();
    const { data: seminar, error } = await service
      .from('trial_seminars')
      .select('id,trial_id,is_enabled,is_open,title,description,instructor_name,location,starts_at,ends_at,handler_capacity,audit_capacity,handler_fee,audit_fee,allow_guest_handlers,allow_guest_auditors,payment_instructions,cancellation_policy,refund_policy')
      .eq('trial_id', trialId)
      .eq('is_enabled', true)
      .maybeSingle();

    if (error) throw error;
    if (!seminar) return NextResponse.json({ error: 'This seminar is not available.' }, { status: 404 });

    const [{ count: handlers, error: handlersError }, { count: auditors, error: auditorsError }, { data: trial, error: trialError }] = await Promise.all([
      service.from('trial_seminar_registrations').select('id', { count: 'exact', head: true }).eq('seminar_id', seminar.id).eq('seat_type', 'handler').eq('status', 'registered'),
      service.from('trial_seminar_registrations').select('id', { count: 'exact', head: true }).eq('seminar_id', seminar.id).eq('seat_type', 'audit').eq('status', 'registered'),
      service.from('trials').select('entry_timezone').eq('id', trialId).maybeSingle(),
    ]);
    if (handlersError || auditorsError || trialError) throw handlersError || auditorsError || trialError;

    return NextResponse.json({
      seminar: {
        ...seminar,
        timezone: trial?.entry_timezone || 'America/Edmonton',
        starts_display: seminar.starts_at ? formatTrialDateTime(seminar.starts_at, trial?.entry_timezone || 'America/Edmonton') : null,
        ends_display: seminar.ends_at ? formatTrialDateTime(seminar.ends_at, trial?.entry_timezone || 'America/Edmonton') : null,
        handler_spots_remaining: seminar.handler_capacity == null ? null : Math.max(0, Number(seminar.handler_capacity) - (handlers || 0)),
        audit_spots_remaining: seminar.audit_capacity == null ? null : Math.max(0, Number(seminar.audit_capacity) - (auditors || 0)),
      },
    });
  } catch (error) {
    console.error('Public seminar API error:', error);
    return NextResponse.json({ error: 'Unable to load this seminar.' }, { status: 500 });
  }
}
