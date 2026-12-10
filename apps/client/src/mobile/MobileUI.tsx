import React, {type ComponentProps, type ReactNode} from 'react';
import {CaretRight} from '@phosphor-icons/react';
import {Button} from './sasuga/components/ui/button';
import {Sheet} from './sasuga/components/ui/sheet';
import {Field} from './sasuga/components/ui/field';
import {Avatar} from './sasuga/components/ui/avatar';
import {Switch} from './sasuga/components/ui/switch';

/** Explicit entry-point selection: the Windows renderer never opts into mobile UI. */
export function isMobileClient(): boolean { return typeof document !== 'undefined' && document.documentElement.dataset.client === 'android'; }
/** Sasuga's original control with the mobile prototype's restrained sound/size defaults. */
export function MobileButton(props: ComponentProps<typeof Button>) { return <Button size="sm" variant="accent" sfx={false} power={.45} {...props}/>; }
/** Native dialog behavior and component styling come from Sasuga. */
export function MobileSheet(props: ComponentProps<typeof Sheet>) { return <Sheet closeLabel="关闭" {...props} className={`mobile-sheet ${props.className ?? ''}`}/>; }
/** Keep the official input's accessible label and validation contract. */
export function MobileField(props: ComponentProps<typeof Field>) { return <Field errorSfx={false} {...props}/>; }
/** The avatar shares the selected character's real resource URL. */
export function MobileAvatar(props: ComponentProps<typeof Avatar>) { return <Avatar hop={false} {...props} className={`mobile-avatar ${props.className ?? ""}`}/>; }
/** Mobile switches use the original Sasuga control without comic sound text. */
export function MobileSwitch(props: ComponentProps<typeof Switch>) { return <Switch sfxOn={false} sfxOff={false} {...props}/>; }
/** A compact destination row matching the approved mobile information hierarchy. */
export function MobileRow({label,detail,value,icon,onClick,disabled=false}:{label:string;detail?:string;value?:string;icon?:ReactNode;onClick:()=>void;disabled?:boolean}) {
 return <button type="button" className="mobile-row" onClick={onClick} disabled={disabled}>{icon&&<span className="mobile-row-icon">{icon}</span>}<span className="mobile-row-text"><span>{label}</span>{detail&&<small>{detail}</small>}</span>{value&&<span className="mobile-row-value">{value}</span>}<CaretRight size={15}/></button>;
}
const art={
 chat:new URL('./assets/shared/drawable-nodpi/mobile_chat.png',import.meta.url).href,
 send:new URL('./assets/send.png',import.meta.url).href,
 thinking:new URL('./assets/thinking.png',import.meta.url).href,
 roles:new URL('./assets/roles.png',import.meta.url).href,
 settings:new URL('./assets/settings.png',import.meta.url).href,
 confirm:new URL('./assets/confirm.png',import.meta.url).href,
};
/** Selected mascot accents; ordinary navigation continues to use functional icons. */
export function MobileChibi({name,size=36}:{name:keyof typeof art;size?:number}) { return <img className="mobile-chibi" src={art[name]} width={size} height={size} alt=""/>; }
