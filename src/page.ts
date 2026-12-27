import { type ComponentType, lazy } from "react";

/** A page that comes when somebody opens it. When its file is gone after a deploy, `Broken` offers to load the new version. */
export const page = <Props>(load: () => Promise<ComponentType<Props>>) => lazy(async () => ({ default: await load() }));
