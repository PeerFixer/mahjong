export * from './types';
export {
  evaluateDiscardCandidates,
  evaluateMeldDecision,
  evaluateTileKeepValue,
  countVisibleTileKinds,
  countRemainingCopies,
  toOwnMelds,
  type DiscardCandidateEvaluation,
  type MeldDecisionEvaluation,
} from './evaluator';
export { BasicAIPlayer, type BasicAIPlayerOptions } from './basic-ai';
export {
  analyzeMcrHandPlan,
  evaluateMcrTileKeepValue,
  evaluateMcrDiscardCandidates,
  chooseMcrDiscard,
  shouldMcrMeld,
  chooseMcrResponse,
  windToTileKind,
  isDragonKind,
  isWindKind,
  isHonorKind,
  isValueHonorKind,
  getValueHonorFanValue,
  isSimpleKind,
  isTerminalOrHonorKind,
  type McrStrategyType,
  type NumberedSuit,
  type McrHandPlan,
  type McrDiscardEvaluation,
  type McrMeldEvaluation,
} from './mcr-evaluator';
export { McrAIPlayer, type McrAIPlayerOptions } from './mcr-ai';
