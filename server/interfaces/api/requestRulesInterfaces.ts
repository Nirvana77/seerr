export interface ProfileRule {
  service: 'radarr' | 'sonarr';
  serverId: number;
  /** Allowed besides the server's default profiles */
  profileIds: number[];
}

export interface RequestRulesResponse {
  rules: ProfileRule[];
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
