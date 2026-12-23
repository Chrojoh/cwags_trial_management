import { NextRequest, NextResponse } from 'next/server';
import { getServiceRoleClient, requireAdministrator } from '@/lib/apiAuth';

export const dynamic = 'force-dynamic';

const cleanText = (value: unknown, maximum: number) =>
  typeof value === 'string' ? value.trim().slice(0, maximum) : '';

const venueLocalDateTimeToIso = (value: string, timezone: string) => {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const desired = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]));
  let instant = desired;
  try {
    for (let pass = 0; pass < 2; pass += 1) {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
      }).formatToParts(new Date(instant));
      const current = Object.fromEntries(parts.map((part) => [part.type, part.value]));
      const displayed = Date.UTC(Number(current.year), Number(current.month) - 1, Number(current.day), Number(current.hour), Number(current.minute));
      instant += desired - displayed;
    }
    return new Date(instant).toISOString();
  } catch {
    return new Date(`${value}:00Z`).toISOString();
  }
};

const venueDateTimeInput = (value: string | null, timezone: string) => {
  if (!value) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(value));
    const local = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${local.year}-${local.month}-${local.day}T${local.hour}:${local.minute}`;
  } catch {
    return String(value).slice(0, 16);
  }
};

export async function GET(request: NextRequest, { params }: { params: Promise<{ trialId: string }> }) {
  const { trialId } = await params;
  const auth = await requireAdministrator(request);
  if (!auth.authorized) return auth.response;
  const service = getServiceRoleClient();
  const [{ data, error }, { data: trial, error: trialError }] = await Promise.all([
    service.from('trial_seminars').select('*').eq('trial_id', trialId).maybeSingle(),
    service.from('trials').select('entry_timezone').eq('id', trialId).maybeSingle(),
  ]);
  if (error?.code === '42P01') return NextResponse.json({ seminar: null, setupRequired: true });
  if (error || trialError) return NextResponse.json({ error: 'Unable to load seminar settings.' }, { status: 500 });
  const { data: registrations, error: registrationsError } = data ? await service.from('trial_seminar_registrations').select('id,handler_name,handler_email,handler_phone,seat_type,attendee_type,dog_name,organization_name,status,seminar_fee,applied_trial_discount,payment_status,payment_note,admin_note,created_at').eq('seminar_id', data.id).order('created_at') : { data: [], error: null };
  if (registrationsError) return NextResponse.json({ error: 'Unable to load seminar attendees.' }, { status: 500 });
  const timezone = trial?.entry_timezone || 'America/Edmonton';
  return NextResponse.json({
    seminar: data ? {
      ...data,
      starts_local: venueDateTimeInput(data.starts_at, timezone),
      ends_local: venueDateTimeInput(data.ends_at, timezone),
    } : null,
    registrations: registrations || [], timezone, setupRequired: false,
  });
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ trialId: string }> }) {
  const { trialId } = await params;
  const auth = await requireAdministrator(request);
  if (!auth.authorized) return auth.response;
  try {
    const body = await request.json();
    const { data: trial, error: trialError } = await getServiceRoleClient().from('trials').select('entry_timezone').eq('id', trialId).maybeSingle();
    if (trialError || !trial) return NextResponse.json({ error: 'Trial not found.' }, { status: 404 });
    const timezone = trial.entry_timezone || 'America/Edmonton';
    const money = (value: unknown) => Math.max(0, Number(value || 0));
    const runs = Math.max(1, Math.floor(Number(body.required_regular_runs || 1)));
    const values = {
      trial_id: trialId, is_enabled: body.is_enabled === true, is_open: body.is_open !== false,
      title: cleanText(body.title, 160) || 'Trial Seminar', description: cleanText(body.description, 4000) || null,
      instructor_name: cleanText(body.instructor_name, 160) || null, location: cleanText(body.location, 240) || null,
      starts_at: venueLocalDateTimeToIso(cleanText(body.starts_at, 32), timezone),
      ends_at: venueLocalDateTimeToIso(cleanText(body.ends_at, 32), timezone),
      payment_instructions: cleanText(body.payment_instructions, 2000) || null,
      cancellation_policy: cleanText(body.cancellation_policy, 2000) || null,
      refund_policy: cleanText(body.refund_policy, 2000) || null,
      capacity: body.capacity == null || body.capacity === '' ? null : Math.max(1, Math.floor(Number(body.capacity))),
      seminar_fee: money(body.seminar_fee), required_regular_runs: runs, trial_discount: money(body.trial_discount),
      class_bundle_enabled: body.class_bundle_enabled === true,
      class_bundle_qualification_mode: 'all_eligible_rounds',
      class_bundle_required_runs: Math.max(1, Math.floor(Number(body.class_bundle_required_runs || 9))),
      class_bundle_remaining_percent: Math.max(0, Math.min(100, Number(body.class_bundle_remaining_percent ?? 50))),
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

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ trialId: string }> }) {
  const { trialId } = await params;
  const auth = await requireAdministrator(request);
  if (!auth.authorized) return auth.response;
  try {
    const body = await request.json();
    const registrationId = cleanText(body.registration_id, 64);
    const action = cleanText(body.action, 32);
    if (!registrationId || !['cancel', 'restore', 'change_seat', 'update'].includes(action)) return NextResponse.json({ error: 'A registration and valid action are required.' }, { status: 400 });
    const service = getServiceRoleClient();
    const { data: existing, error: existingError } = await service.from('trial_seminar_registrations').select('id,trial_id').eq('id', registrationId).eq('trial_id', trialId).maybeSingle();
    if (existingError || !existing) return NextResponse.json({ error: 'Seminar attendee was not found for this trial.' }, { status: 404 });
    const paymentStatus = cleanText(body.payment_status, 20) || null;
    if (paymentStatus && !['unpaid', 'paid', 'refunded', 'waived'].includes(paymentStatus)) return NextResponse.json({ error: 'Invalid payment status.' }, { status: 400 });
    const { data, error } = await service.rpc('manage_trial_seminar_registration', {
      p_registration_id: registrationId, p_action: action,
      p_seat_type: cleanText(body.seat_type, 16) || null,
      p_payment_status: paymentStatus,
      p_payment_note: cleanText(body.payment_note, 800) || null,
      p_admin_note: cleanText(body.admin_note, 1200) || null,
    });
    if (error?.code === '42883') return NextResponse.json({ error: 'Install the seminar operations migration before managing attendees.' }, { status: 409 });
    if (error) throw error;
    return NextResponse.json({ registration: data });
  } catch (error) {
    console.error('Seminar attendee update failed', error);
    return NextResponse.json({ error: 'Unable to update this seminar attendee.' }, { status: 500 });
  }
}
