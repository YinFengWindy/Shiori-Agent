import React from 'react';
import {createRoot} from 'react-dom/client';
import {WebApp} from '../web/WebApp';
import {AndroidBootBoundary} from './AndroidBootBoundary';
import {applyTheme} from '../mobile/sasuga/lib/theme-core';
import '../mobile/shared.generated.css';
import '../web/web.css';
import '../mobile/sasuga.generated.css';
import '../mobile/fonts.css';
import '../mobile/mobile.css';
import '../mobile/mobile-chat.css';
import '../mobile/mobile-roles.css';
import '../mobile/mobile-settings.css';

document.documentElement.dataset.client='android';
document.documentElement.dataset.style='cel';
document.documentElement.dataset.theme='lilac';
applyTheme('lilac');
createRoot(document.getElementById('root')!).render(<AndroidBootBoundary><WebApp/></AndroidBootBoundary>);
