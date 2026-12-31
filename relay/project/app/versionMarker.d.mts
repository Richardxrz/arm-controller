import type {Plugin} from 'vite'
export function versionMarker():Plugin
export function checkedVersion(manifest:unknown,lock:unknown,client:string):string
