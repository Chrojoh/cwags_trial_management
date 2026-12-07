import { NextRequest, NextResponse } from 'next/server';
import { getServiceRoleClient, requireAdministrator } from '@/lib/apiAuth';

export const dynamic = 'force-dynamic';

const cleanText = (value: unknown, maximum: number) =>
  typeof value === 'string' ? value.trim().slice(0, maximum) : '';

export async function GET(request: NextRequest, { params }: { params: Promise<{ trialId: string }> }) {
  const { trialId } = await params;
  const auth = await requireAdministrator(request);
  if (!auth.authorized) return auth.response;
  const service = getServiceRoleClient();
  const { data, error } = await service.from('trial_seminars').select('*').eq('trial_id', trialId).maybeSingle();
  if (error?.code === '42P01') return NextResponse.json({ seminar: null, setupRequired: true });
  if (error) return NextResponse.json({ error: 'Unable to load seminar settings.' }, { status: 500 });
  const { data: registrations, error: registrationsError } = data ? await service.from('trial_seminar_registrations').select('id,handler_name,handler_email,seat_type,attendee_type,dog_name,organization_name,status,seminar_fee,applied_trial_discount,created_at').eq('seminar_id', data.id).order('created_at') : { data: [], error: null };
  if (registrationsError) return NextResponse.json({ error: 'Unable to load seminar attendees.' }, { status: 500 });
  return NextResponse.json({ seminar: data, registrations: registrations || [], setupRequired: false });
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ trialId: string }> }) {
  const { trialId } = await params;
  const auth = await requireAdministrator(request);
  if (!auth.authorized) return auth.response;
  try {
    const body = await request.json();
    const money = (value: unknown) => Math.max(0, Number(value || 0));
    const runs = Math.max(1, Math.floor(Number(body.required_regular_runs || 1)));
    const values = {
      trial_id: trialId, is_enabled: body.is_enabled === true, is_open: body.is_open !== false,
      title: cleanText(body.title, 160) || 'Trial Seminar', description: cleanText(body.description, 4000) || null,
      instructor_name: cleanText(body.instructor_name, 160) || null, location: cleanText(body.location, 240) || null,
      starts_at: cleanText(body.starts_at, 48) || null, ends_at: cleanText(body.ends_at, 48) || null,
      capacity: body.capacity == null || body.capacity === '' ? null : Math.max(1, Math.floor(Number(body.capacity))),
      seminar_fee: money(body.seminar_fee), required_regular_runs: runs, trial_discount: money(body.trial_discount),
      handler_capacity: body.handler_capacity === '' || body.handler_capacity == null ? null : Math.max(1, Math.floor(Number(body.handler_capacity))),
      audit_capacity: body.audit_capacity === '' || body.audit_capacity == null ? null : Math.max(1, Math.floor(Number(body.audit_capacity))),
      handler_fee: money(body.handler_fee), audit_fee: money(body.audit_fee),
      allow_guest_handlers: body.allow_guest_handlers !== false, allow_guest_auditors: body.allow_guest_auditors !== false,
      updated_at: new Date().toISOString(),
    };
    if (![values.seminar_fee, values.trial_discount].every(Number.isFinite) || (values.capacity !== null && !Number.isFinite(values.capacity))) return NextResponse.json({ error: 'Enter valid pricing and capacity values.' }, { status: 400 });
    const { data, error } = await getServiceRoleClient().from('trial_seminars').upsert(values, { onConflict: 'trial_id' }).select('*').single();
    if (error?.code === '42P01') return NextResponse.json({ error: 'Install the seminar pricing migration before saving these settings.' }, { status: 409 });
    if (error) throw error;
    return NextResponse.json({ seminar: data });
  } catch (error) {
    console.error('Seminar settings update failed', error);
    return NextResponse.json({ error: 'Unable to save seminar settings.' }, { status: 500 });
  }
}
