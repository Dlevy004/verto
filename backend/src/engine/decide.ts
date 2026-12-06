/** The kinds of change requests. */
export type RequestType = 'FEATURE' | 'BUG' | 'UI_UX' | 'CONTENT' | 'TECHNICAL';

/** The possible outcomes of a decision. */
export type Verdict = 'IN_SCOPE' | 'SCOPE_CREEP' | 'REQUIRES_ALIGNMENT' | 'REJECTED';

/** The reason behind a decision. Every rule has its own code. */
export type ReasonCode =
  | 'DUPLICATE'
  | 'WARRANTY_BUG'
  | 'EXCLUDED_BY_CONTRACT'
  | 'OUT_OF_SCOPE'
  | 'OVER_RETAINER'
  | 'FROZEN_MODULES'
  | 'IN_SCOPE_OK';

/** The value of thetaExclude that switches the exclusion signal off. */
export const EXCLUSION_OFF = 1;

/** All thresholds and parameters of the decision engine. */
export interface DecisionConfig {
  /** Below this similarity to the closest contract passage, a request is out of scope. */
  thetaScope: number;
  /**
   * From this similarity to an excluded passage on, the request counts as excluded.
   * The value 1 switches the exclusion signal off (the closest passage can still be an exclusion).
   */
  thetaExclude: number;
  /** From this similarity to an earlier request on, a request is a duplicate. */
  thetaDup: number;
  /** How many passages are listed in the decision details. */
  topK: number;
  /** How many passages are searched to find the nearest excluded one (a contract is short). */
  exclusionDepth: number;
  /** Estimated hours for every module that the request affects. */
  hoursPerModule: number;
  /** Estimated base hours per request type. */
  baseHours: Record<RequestType, number>;
}

/** The signals of the five stores for one request. The rules work only with these values. */
export interface DecisionSignals {
  type: RequestType;
  // vector stores
  scopeSim: number | null; // similarity to the closest contract passage
  scopePassageId: string | null;
  scopeKind: 'INCLUDED' | 'EXCLUDED' | null;
  excludeSim: number | null; // similarity to the closest EXCLUDED passage of the contract
  excludePassageId: string | null;
  dupSim: number | null; // similarity to the closest earlier request
  dupRequestId: string | null;
  // Neo4j
  affectedModules: number;
  blockers: number; // affected modules that are under a release freeze
  // PostgreSQL
  estHours: number;
  remainingHours: number;
  // MongoDB
  regressionOfDelivered: boolean;
}

/** The outcome of the rules. */
export interface DecisionResult {
  verdict: Verdict;
  reasonCodes: ReasonCode[];
}

/**
 * Estimates the work for a request: base hours of its type plus a fixed amount per affected
 * module. The result is rounded to half hours.
 */
export function estimateHours(
  type: RequestType,
  affectedModules: number,
  cfg: DecisionConfig,
): number {
  const raw = cfg.baseHours[type] + cfg.hoursPerModule * affectedModules;
  return Math.round(raw * 2) / 2;
}

/**
 * True when the contract excludes the request: an excluded passage is close enough,
 * or the closest passage overall is an exclusion that passes the scope threshold.
 */
function isExcluded(s: DecisionSignals, cfg: DecisionConfig): boolean {
  // At EXCLUSION_OFF the signal is disabled, even when a similarity reaches 1
  // (identical texts) or goes a little above 1 because of rounding.
  const signalEnabled = cfg.thetaExclude < EXCLUSION_OFF;
  const foundExclusion =
    signalEnabled && s.excludeSim !== null && s.excludeSim >= cfg.thetaExclude;
  const closestIsExclusion =
    s.scopeKind === 'EXCLUDED' && s.scopeSim !== null && s.scopeSim >= cfg.thetaScope;
  return foundExclusion || closestIsExclusion;
}

/** Applies the rules in order. The first rule that matches decides. */
export function decide(s: DecisionSignals, cfg: DecisionConfig): DecisionResult {
  // 1) duplicate of an earlier request
  if (s.dupSim !== null && s.dupSim >= cfg.thetaDup) {
    return { verdict: 'REJECTED', reasonCodes: ['DUPLICATE'] };
  }

  // 2) a defect in an already delivered feature is covered by the warranty, not by the retainer
  if (s.type === 'BUG' && s.regressionOfDelivered) {
    return { verdict: 'IN_SCOPE', reasonCodes: ['WARRANTY_BUG'] };
  }

  // 3) the contract excludes this kind of work explicitly
  if (isExcluded(s, cfg)) {
    return { verdict: 'SCOPE_CREEP', reasonCodes: ['EXCLUDED_BY_CONTRACT'] };
  }

  // 4) the contract does not cover the request at all
  if (s.scopeSim === null || s.scopeSim < cfg.thetaScope) {
    return { verdict: 'SCOPE_CREEP', reasonCodes: ['OUT_OF_SCOPE'] };
  }

  // 5) the estimate is more than the hours left in the retainer
  if (s.estHours > s.remainingHours) {
    return { verdict: 'SCOPE_CREEP', reasonCodes: ['OVER_RETAINER'] };
  }

  // 6) a module under a release freeze is affected: the team has to talk first
  if (s.blockers > 0) {
    return { verdict: 'REQUIRES_ALIGNMENT', reasonCodes: ['FROZEN_MODULES'] };
  }

  // 6) All checks passed
  return { verdict: 'IN_SCOPE', reasonCodes: ['IN_SCOPE_OK'] };
}