import { registerHost } from "../host";
import { fakeHost } from "./fakeHost";
import { installMockIpc } from "./mockIpc";

/**
 * Browser-suite setup (see vitest.config.ts): the mock transport and the
 * fake host are registered before any suite mounts a hook, mirroring how
 * a real host registers its transport + capabilities before mounting.
 */
installMockIpc();
registerHost(fakeHost);
