export type McpTransportKind = 'builtin' | 'stdio' | 'http';
export type McpApprovalPolicy = 'never' | 'mutating' | 'always';
export type SkillCategory = 'research' | 'coding' | 'writing' | 'data' | 'custom';

export interface McpServerConfig {
  id: string;
  name: string;
  description: string;
  builtIn: boolean;
  enabled: boolean;
  transport: McpTransportKind;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  hasSecretToken: boolean;
  requireApproval: McpApprovalPolicy;
  allowedRootDir?: string;
}

export interface SaveMcpServerInput {
  id?: string;
  name: string;
  description?: string;
  enabled: boolean;
  transport: McpTransportKind;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  secretToken?: string;
  clearSecretToken?: boolean;
  requireApproval?: McpApprovalPolicy;
  allowedRootDir?: string;
}

export interface McpToolInfo {
  serverId: string;
  serverName: string;
  name: string;
  qualifiedName: string;
  description: string;
  inputSchema: Record<string, unknown>;
  mutating: boolean;
}

export interface McpServerStatus {
  serverId: string;
  ok: boolean;
  message: string;
  toolCount: number;
  tools: McpToolInfo[];
  checkedAt: string;
}

export interface AgentSkill {
  id: string;
  name: string;
  description: string;
  builtIn: boolean;
  enabled: boolean;
  category: SkillCategory;
  instructions: string;
  recommendedServers?: string[];
  sourcePath?: string;
}

export interface SaveAgentSkillInput {
  id?: string;
  name: string;
  description?: string;
  enabled: boolean;
  category?: SkillCategory;
  instructions: string;
  recommendedServers?: string[];
  sourcePath?: string;
}
