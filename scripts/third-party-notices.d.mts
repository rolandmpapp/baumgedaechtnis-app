import type { Plugin } from 'vite';

export declare const NOTICES_FILE: string;
export type NoticeEntry = {key:string; name:string; version:string; license:string; usage:string; source?:string; licenses:{file:string; text:string; note?:string}[]; notices:{file:string; text:string}[]};
export declare function packageForModule(id:string, root:string): {name:string; dir:string} | null;
export declare function cssImports(css:string): string[];
export declare function createThirdPartyNotices(options:{root:string; moduleIds:string[]; projectNotice?:string; projectLicense?:string}): {text:string; entries:NoticeEntry[]; missing:string[]; unassigned:string[]};
export declare function thirdPartyNotices(): Plugin;
