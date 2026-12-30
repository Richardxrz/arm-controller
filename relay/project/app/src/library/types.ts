import type {Group} from 'three'
export type LibraryJoint = {name:string;type:string;min:number;max:number;set:(value:number)=>void}
export type LibraryModel = {
  name:string;format:'URDF'|'STEP'|'STL';root:Group;parts:number
  joints:LibraryJoint[];warnings:string[]
}
