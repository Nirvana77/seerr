export interface ProfileRule {
  service: 'radarr' | 'sonarr';
  serverId: number;
  /** Allowed besides the server's default profiles, null for all */
  profileIds: number[] | null;
}

export interface RequestRulesResponse {
  rules: ProfileRule[];
  /** Used for servers without a rule in rules; only in a user's response */
  defaults?: ProfileRule[];
  servers: {
    service: 'radarr' | 'sonarr';
    id: number;
    name: string;
    /** Always allowed */
    defaultProfileIds: number[];
    /** null when the server could not be reached */
    profiles: { id: number; name: string }[] | null;
  }[];
}
