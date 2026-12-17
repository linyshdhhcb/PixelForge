"use client";

import { useProjectWorkspace } from "../../../../../features/project-workspace/project-shell";
import { AgentWorkbench } from "../../../../../features/project-workspace/agent/agent-workbench";
import { Production } from "../../../../../features/project-workspace/production/production";

export default function Page() {
  return useProjectWorkspace().creation ? <AgentWorkbench /> : <Production />;
}
