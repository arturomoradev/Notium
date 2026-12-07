// Loaded with `node --import` before the plain-Node tests; see ts-test-hooks.mjs.
import { register } from "node:module";

register("./ts-test-hooks.mjs", import.meta.url);
