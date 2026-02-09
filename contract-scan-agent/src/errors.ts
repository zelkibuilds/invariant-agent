export enum AnalysisErrorCode {
  // Input
  INVALID_INPUT = "INVALID_INPUT",
  UNSUPPORTED_CHAIN = "UNSUPPORTED_CHAIN",
  // Fetch
  CONTRACT_NO_CODE = "CONTRACT_NO_CODE",
  CONTRACT_NOT_VERIFIED = "CONTRACT_NOT_VERIFIED",
  ETHERSCAN_API_ERROR = "ETHERSCAN_API_ERROR",
  ETHERSCAN_RATE_LIMIT = "ETHERSCAN_RATE_LIMIT",
  IMPL_NOT_VERIFIED = "IMPL_NOT_VERIFIED",
  // Extract
  FORMAT_NOT_SUPPORTED = "FORMAT_NOT_SUPPORTED",
  EXTRACTION_FAILED = "EXTRACTION_FAILED",
  // Solc
  SOLC_VERSION_UNKNOWN = "SOLC_VERSION_UNKNOWN",
  SOLC_INSTALL_FAILED = "SOLC_INSTALL_FAILED",
  // Analysis
  ENTRY_SOL_NOT_FOUND = "ENTRY_SOL_NOT_FOUND",
  SLITHER_NOT_INSTALLED = "SLITHER_NOT_INSTALLED",
  SLITHER_TIMEOUT = "SLITHER_TIMEOUT",
  SLITHER_CRASHED = "SLITHER_CRASHED",
  SLITHER_PARSE_ERROR = "SLITHER_PARSE_ERROR",
  // System
  OUT_OF_RESOURCES = "OUT_OF_RESOURCES",
  INTERNAL_ERROR = "INTERNAL_ERROR",
  TASK_CANCELED = "TASK_CANCELED",
}

export class AnalysisError extends Error {
  code: AnalysisErrorCode;
  retryable: boolean;

  constructor(code: AnalysisErrorCode, message: string, retryable = false) {
    super(message);
    this.name = "AnalysisError";
    this.code = code;
    this.retryable = retryable;
  }

  toJSON() {
    return {
      error_code: this.code,
      message: this.message,
      retryable: this.retryable,
    };
  }
}
