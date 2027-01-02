/* tslint:disable */
/* eslint-disable */

export function count_words(text: string): number;

export function parse_txt_chapters_json(raw_text: string, fallback_title: string): string;

export function search_novel_paragraphs_json(chapters_json: string, query: string, limit: number): string;

export function strip_spam_lines_json(raw_text: string): string;

export function strip_vietnamese_diacritics(input: string): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly count_words: (a: number, b: number) => number;
    readonly parse_txt_chapters_json: (a: number, b: number, c: number, d: number) => [number, number];
    readonly search_novel_paragraphs_json: (a: number, b: number, c: number, d: number, e: number) => [number, number];
    readonly strip_spam_lines_json: (a: number, b: number) => [number, number];
    readonly strip_vietnamese_diacritics: (a: number, b: number) => [number, number];
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
