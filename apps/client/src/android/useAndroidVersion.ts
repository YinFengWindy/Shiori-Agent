import {useEffect,useState} from 'react';
import {androidRequest,hasAndroidHost} from './nativeBridge';
/** Version comes from the running APK, never the connected Windows installation. */
export function useAndroidVersion():string|null {
 const [version,setVersion]=useState<string|null>(null);
 useEffect(()=>{if(!hasAndroidHost())return;let active=true;void androidRequest('info',{}).then(info=>{if(active&&info.protocol===1&&info.platform==='android'&&typeof info.version==='string')setVersion(info.version);}).catch(()=>{if(active)setVersion(null);});return()=>{active=false;};},[]);
 return version;
}
