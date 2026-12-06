export type AgentReply = {
  id: string;
  planId: string;
  jobId: string | null;
  slotId: string | null;
  backend: "pi" | "acp";
  status: "streaming" | "complete" | "interrupted";
  text: string;
  createdAt: string;
};

export type AgentReplySnapshot = { running: boolean; replies: AgentReply[] };
