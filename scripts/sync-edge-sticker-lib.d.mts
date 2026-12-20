// Types for the mirror script so the drift guard can import it under
// tsconfig's noImplicitAny.
export declare const SOURCE_DIR: string;
export declare const TARGET_DIR: string;
export declare const TRUTH_SOURCE_DIR: string;
export declare const TRUTH_PREFIX: string;
export declare const INTELLIGENCE_SOURCE_DIR: string;
export declare const INTELLIGENCE_PREFIX: string;
export declare const WARRANTY_FILES: string[];
export declare const WARRANTY_PREFIX: string;
export declare const PAGE_VIEW_FILES: string[];
export declare const PAGE_VIEW_DIR: string;
export declare const LISTING_TYPE_KEY: string;
export declare function collectAll(): Map<string, string>;
export declare function collect(
  dir: string,
  base?: string,
  out?: Map<string, string>,
  withHeader?: boolean,
): Map<string, string>;
export declare function readMirror(): Map<string, string>;
export declare const FUNCTION_LOCAL_INTELLIGENCE: Record<string, string>;
export declare const FUNCTIONS_DIR: string;
export declare function collectFunctionLocal(): Map<string, string>;
export declare function readFunctionLocal(): Map<string, string>;
export declare function collectAutospyLocal(): Map<string, string>;
export declare function readAutospyLocal(): Map<string, string>;
