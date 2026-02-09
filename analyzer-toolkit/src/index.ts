export { fetchContract, fetchFromEtherscan, isVerified } from './steps/fetch.js';
export { extractContract, parseSourceCode } from './steps/extract.js';
export { analyzeContracts } from './steps/analyze.js';
export { parseCompilerVersion, ensureSolcVersion, solcBinaryPath } from './steps/solc.js';

export type {
  FetchResult,
  StandardJsonInput,
  EtherscanContractMeta,
  ExtractedContract,
  ExtractionResult,
} from './types.js';

export type {
  CombinedAnalysisResult,
  ContractAnalysisResult,
  ContractAnalysisSuccess,
  ContractAnalysisError,
  FindingSummary,
  CriticalFinding,
  LowFinding,
  FindingLocation,
  OverallRisk,
  AnalyzeOptions,
} from './steps/analyze.js';
