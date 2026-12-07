import { NextRequest, NextResponse } from 'next/server';
import { getServiceRoleClient } from '@/lib/apiAuth';
import { hashJudgePlanToken, isActiveJudgePlanLink, normalizeJudgeName } from '@/lib/judgePlanLink';
import {
  OBEDIENCE_RULES,
  OBEDIENCE_RULESET_ID,
  defaultObediencePlan,
  validateObediencePlan,
  type ObedienceClassPlan,
  type ObedienceLevel,
} from '@/lib/obedienceRules';

export const dynamic = 'force-dynamic';

const levelFromName = (name: string): ObedienceLevel => {
  const match = name.match(/(?:obedience\s*)?(?:level\s*)?([1-5])\b/i);
  return (match ? Number(match[1]) : 1) as ObedienceLevel;
};

async function findLink(token: string) {
  if (!token || token.length < 32) return null;
  const service = getServiceRoleClient();
  const { data, error } = await service
    .from('judge_obedience_plan_links')
    .select('id,trial_id,judge_name,normalized_judge_name,status,expires_at,revoked_at,created_by')
    .eq('token_hash', hashJudgePlanToken(token))
    .maybeSingle();
  if (error) throw error;
  if (!data || !isActiveJudgePlanLink(data)) return null;
  return data;
}

async function modelForLink(link: NonNullable<Awaited<ReturnType<typeof findLink>>>) {
  const service = getServiceRoleClient();
  const { data: rounds, error: roundError } = await service
    .from('trial_rounds')
    .select('id,round_number,judge_name,trial_classes!inner(class_name,class_type,trial_days!inner(day_number,trial_date,trial_id))')
    .eq('trial_classes.trial_days.trial_id', link.trial_id)
    .eq('trial_classes.class_type', 'obedience')
    .order('round_number');
  if (roundError) throw roundError;
  const assignedRounds = (rounds || []).filter(
    (round) => normalizeJudgeName(round.judge_name || '') === link.normalized_judge_name
  );
  const roundIds = assignedRounds.map((round) => round.id);
  const { data: revisions, error: planError } = roundIds.length
    ? await service
        .from('obedience_class_plan_revisions')
        .select('trial_round_id,revision,status,plan,created_at,judge_link_id')
        .in('trial_round_id', roundIds)
        .order('revision', { ascending: false })
    : { data: [], error: null };
  if (planError) throw planError;
  const latest = new Map<string, unknown>();
  for (const revision of revisions || []) {
    if (!latest.has(revision.trial_round_id)) latest.set(revision.trial_round_id, revision);
  }
  return { rounds: assignedRounds, plans: Object.fromEntries(latest) };
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params;
    const link = await findLink(token);
    if (!link) return NextResponse.json({ error: 'This judge planning link is invalid, expired, or has been revoked.' }, { status: 404 });
    const service = getServiceRoleClient();
    await service.from('judge_obedience_plan_links').update({ last_accessed_at: new Date().toISOString() }).eq('id', link.id);
    const model = await modelForLink(link);
    return NextResponse.json({ judgeName: link.judge_name, expiresAt: link.expires_at, ...model });
  } catch (error) {
    console.error('Judge plan link read failed', error);
    return NextResponse.json({ error: 'Unable to load this judge planning link.' }, { status: 500 });
  }
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params;
    const link = await findLink(token);
    if (!link) return NextResponse.json({ error: 'This judge planning link is invalid, expired, or has been revoked.' }, { status: 404 });
    const body = await request.json() as { roundId?: string; plan?: Partial<ObedienceClassPlan>; submit?: boolean };
    if (!body.roundId) return NextResponse.json({ error: 'Choose an assigned round.' }, { status: 400 });
    const model = await modelForLink(link);
    const round = model.rounds.find((item) => item.id === body.roundId);
    if (!round) return NextResponse.json({ error: 'That round is not assigned to this judge.' }, { status: 403 });
    const current = model.plans[body.roundId] as { plan?: ObedienceClassPlan; status?: string } | undefined;
    if (current?.status === 'finalized') return NextResponse.json({ error: 'This plan has already been finalized by the secretary.' }, { status: 409 });
    const relation = round.trial_classes as unknown as { class_name: string };
    const level = levelFromName(relation.class_name);
    const base = defaultObediencePlan(level, round.id, round.judge_name || link.judge_name);
    const status = body.submit ? 'submitted' : 'draft';
    const plan: ObedienceClassPlan = {
      ...base,
      ...body.plan,
      rulesetId: OBEDIENCE_RULESET_ID,
      trialRoundId: round.id,
      level,
      judgeName: round.judge_name || link.judge_name,
      status,
      items: Array.isArray(body.plan?.items) ? body.plan.items : base.items,
      judgeOptions: body.plan?.judgeOptions || {},
      revision: 0,
    };
    const issues = validateObediencePlan(plan);
    if (body.submit && issues.length) return NextResponse.json({ error: 'Resolve the listed rule checks before submitting.', issues }, { status: 409 });
    const service = getServiceRoleClient();
    const { data: previous, error: previousError } = await service
      .from('obedience_class_plan_revisions')
      .select('id,revision')
      .eq('trial_round_id', round.id)
      .order('revision', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (previousError) throw previousError;
    plan.revision = (previous?.revision || 0) + 1;
    const { data: saved, error: saveError } = await service
      .from('obedience_class_plan_revisions')
      .insert({
        trial_id: link.trial_id,
        trial_round_id: round.id,
        ruleset_id: OBEDIENCE_RULESET_ID,
        level,
        judge_name: plan.judgeName,
        status,
        revision: plan.revision,
        plan,
        ruleset_snapshot: OBEDIENCE_RULES[level],
        validation_issues: issues,
        supersedes_id: previous?.id || null,
        created_by: null,
        judge_link_id: link.id,
      })
      .select('trial_round_id,revision,status,plan,created_at,judge_link_id')
      .single();
    if (saveError) throw saveError;
    return NextResponse.json({ saved, issues });
  } catch (error) {
    console.error('Judge plan link save failed', error);
    return NextResponse.json({ error: 'Unable to save the plan.' }, { status: 500 });
  }
}
