import { randomBytes } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getServiceRoleClient, requireTrialPermission } from '@/lib/apiAuth';
import { hashJudgePlanToken, normalizeJudgeName } from '@/lib/judgePlanLink';

export const dynamic = 'force-dynamic';

const MAX_LINK_DAYS = 90;

async function assignedJudges(trialId: string) {
  const service = getServiceRoleClient();
  const { data, error } = await service
    .from('trial_rounds')
    .select('judge_name,trial_classes!inner(class_type,trial_days!inner(trial_id))')
    .eq('trial_classes.trial_days.trial_id', trialId)
    .eq('trial_classes.class_type', 'obedience');
  if (error) throw error;
  const names = new Map<string, string>();
  for (const row of data || []) {
    const name = String(row.judge_name || '').trim();
    if (name) names.set(normalizeJudgeName(name), name);
  }
  return names;
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ trialId: string }> }) {
  const { trialId } = await params;
  const auth = await requireTrialPermission(request, trialId, 'edit_trial');
  if (!auth.authorized) return auth.response;
  try {
    const service = getServiceRoleClient();
    const [judgeNames, { data: links, error }] = await Promise.all([
      assignedJudges(trialId),
      service
        .from('judge_obedience_plan_links')
        .select('id,judge_name,status,expires_at,created_at,revoked_at,last_accessed_at')
        .eq('trial_id', trialId)
        .order('created_at', { ascending: false }),
    ]);
    if (error?.code === '42P01') {
      return NextResponse.json({ links: [], judges: [...judgeNames.values()], setupRequired: true });
    }
    if (error) throw error;
    return NextResponse.json({ links: links || [], judges: [...judgeNames.values()], setupRequired: false });
  } catch (error) {
    console.error('Judge plan link list failed', { trialId, error });
    return NextResponse.json({ error: 'Unable to load judge plan links.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ trialId: string }> }) {
  const { trialId } = await params;
  const auth = await requireTrialPermission(request, trialId, 'edit_trial');
  if (!auth.authorized) return auth.response;
  try {
    const body = await request.json() as { judgeName?: string; expiresInDays?: number };
    const normalized = normalizeJudgeName(body.judgeName || '');
    const judges = await assignedJudges(trialId);
    const judgeName = judges.get(normalized);
    if (!judgeName) return NextResponse.json({ error: 'Choose a judge assigned to an Obedience round in this trial.' }, { status: 400 });
    const requestedDays = Number(body.expiresInDays || 30);
    const expiresInDays = Number.isFinite(requestedDays) ? Math.min(Math.max(Math.floor(requestedDays), 1), MAX_LINK_DAYS) : 30;
    const token = randomBytes(32).toString('base64url');
    const service = getServiceRoleClient();
    // Regeneration immediately makes any previous judge link unusable.
    await service
      .from('judge_obedience_plan_links')
      .update({ status: 'revoked', revoked_at: new Date().toISOString() })
      .eq('trial_id', trialId)
      .eq('normalized_judge_name', normalized)
      .eq('status', 'active');
    const { data, error } = await service
      .from('judge_obedience_plan_links')
      .insert({
        trial_id: trialId,
        judge_name: judgeName,
        normalized_judge_name: normalized,
        token_hash: hashJudgePlanToken(token),
        expires_at: new Date(Date.now() + expiresInDays * 86400000).toISOString(),
        created_by: auth.userId,
      })
      .select('id,judge_name,status,expires_at,created_at')
      .single();
    if (error) throw error;
    return NextResponse.json({ link: data, token }, { status: 201 });
  } catch (error) {
    console.error('Judge plan link creation failed', { trialId, error });
    return NextResponse.json({ error: 'Unable to create judge plan link. The database migration may be required.' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ trialId: string }> }) {
  const { trialId } = await params;
  const auth = await requireTrialPermission(request, trialId, 'edit_trial');
  if (!auth.authorized) return auth.response;
  try {
    const body = await request.json() as { linkId?: string; action?: 'revoke' };
    if (!body.linkId || body.action !== 'revoke') return NextResponse.json({ error: 'A link and valid action are required.' }, { status: 400 });
    const { error } = await getServiceRoleClient()
      .from('judge_obedience_plan_links')
      .update({ status: 'revoked', revoked_at: new Date().toISOString() })
      .eq('id', body.linkId)
      .eq('trial_id', trialId)
      .eq('status', 'active');
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Judge plan link revocation failed', { trialId, error });
    return NextResponse.json({ error: 'Unable to revoke judge plan link.' }, { status: 500 });
  }
}
