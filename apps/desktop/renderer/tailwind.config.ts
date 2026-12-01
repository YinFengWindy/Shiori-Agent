import {resolve,dirname} from "node:path";
import {fileURLToPath} from "node:url";
import shared from "../../client/tailwind.config";
const here=dirname(fileURLToPath(import.meta.url));
export default {...shared,content:[resolve(here,"index.html"),resolve(here,"src/**/*.{ts,tsx}"),resolve(here,"../../client/src/**/*.{ts,tsx}"),resolve(here,"../../../plugins/*/ui/**/*.{ts,tsx}"),resolve(here,"../../../packages/sdk/src/**/*.{ts,tsx}")]};
