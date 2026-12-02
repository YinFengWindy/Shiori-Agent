import React from "react";
import { ClientConfirmDialog, type ClientConfirmDialogProps } from "../feedback/ClientConfirmDialog";
import { useClientOverlay } from "../navigation/ClientNavigation";
/** Register this actual role confirmation once, with busy dismissal protection. */
export function RoleConfirmDialog(props:ClientConfirmDialogProps) {
 useClientOverlay(props.open,{dismiss:props.onClose,canDismiss:()=>!props.busy});
 return <ClientConfirmDialog {...props}/>;
}
