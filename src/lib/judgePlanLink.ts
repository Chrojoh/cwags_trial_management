import { createHash } from 'crypto';

export const normalizeJudgeName = (value: string) =>
  value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();

export const hashJudgePlanToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

export const isActiveJudgePlanLink = (link: {
  status: string;
  expires_at: string | null;
  revoked_at: string | null;
}) =>
  link.status === 'active' &&
  !link.revoked_at &&
  (!link.expires_at || new Date(link.expires_at).getTime() > Date.now());
