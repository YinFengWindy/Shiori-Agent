import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {fileURLToPath} from 'node:url';
/** Bundled pages retain the selected server origin; only this static prefix is intercepted. */
export default defineConfig({
 root:fileURLToPath(new URL('./android',import.meta.url)),
 base:'/__shiori_android__/',
 plugins:[react()],
 // Both Tailwind generations are compiled explicitly before Vite. Running the
 // legacy processor over Sasuga's emitted CSS would reinterpret native layers.
 css:{postcss:{plugins:[]}},
 build:{outDir:fileURLToPath(new URL('./dist-android',import.meta.url)),emptyOutDir:true},
});
