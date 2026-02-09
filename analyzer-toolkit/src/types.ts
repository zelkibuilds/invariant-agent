export interface StandardJsonInput {
  language: string;
  sources: Record<string, { content: string }>;
  settings?: {
    remappings?: string[];
    optimizer?: { enabled: boolean; runs: number };
    evmVersion?: string;
    libraries?: Record<string, Record<string, string>>;
    outputSelection?: Record<string, Record<string, string[]>>;
  };
}

export interface EtherscanContractMeta {
  contractName: string;
  isProxy: boolean;
  implementationAddress: string | null;
}

export interface ExtractedContract {
  role: "primary" | "implementation";
  contractName: string;
  address: string;
  inputJsonPath: string;
  outputDir: string;
}

export interface ExtractionResult {
  primary: ExtractedContract;
  implementation?: ExtractedContract;
  isProxy: boolean;
}

/** Shape of fetch result JSON */
export interface FetchResult {
  primary: {
    address: string;
    raw: Record<string, unknown>;
    compilerVersion: string | null;
  };
  implementation: {
    address: string;
    raw: Record<string, unknown>;
    compilerVersion: string | null;
  } | null;
}
