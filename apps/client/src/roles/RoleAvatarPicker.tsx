import React from "react";
import {Camera} from "@phosphor-icons/react";
import {cx} from "@yinfengwindy/shiori-sdk";
import {roleAvatarClass} from "./roleEditorStyles";
import {useRoleAssetUrl} from "./useRoleAssetUrl";
/** Present the creation owner's prepared avatar; selection and cleanup stay with its draft. */
export function RoleAvatarPicker({source,disabled,onPick,onClear}:{source:string;disabled:boolean;onPick():void;onClear():void}) {
 const assetUrl=useRoleAssetUrl();return <div className="grid justify-items-center gap-2">
  <button type="button" aria-label={source?"更换头像":"上传头像"} title={source?"更换头像":"上传头像"} disabled={disabled} onClick={onPick} className={cx(roleAvatarClass,"text-ink-muted transition-colors hover:text-ink disabled:opacity-50")}>
   {source?<img src={assetUrl(source)} alt="角色头像预览" className="h-full w-full object-cover"/>:<Camera className="h-7 w-7" aria-hidden="true"/>}
  </button>
  {source?<button type="button" aria-label="移除头像" disabled={disabled} onClick={onClear} className="rounded-md px-1.5 text-caption text-ink-muted hover:text-danger-text">移除</button>:<span className="text-caption text-ink-muted">头像（选填）</span>}
 </div>;
}
