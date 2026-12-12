// Tests build parts of the stack without `main/`; this binds the feature ports
// (the memory files) the way `main/cli.ts` and `startStack` do.
import { wireFeatures } from "../src/main/features.ts";

wireFeatures();
