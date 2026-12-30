export type Collection = YpFraudManagementCollectionType;
export type Method = YpFraudManagementMethod;
export interface Selection {
  collectionType: Collection;
  selectedMethod: Method;
}

export interface Action extends Selection {
  type: "get-items" | "delete-items" | "delete-one-item";
  communityId: number;
  jobId: number;
  userId: number;
}

interface ParentPost {
  id: number;
  name: string;
  Group?: { id: number } | null;
}

// Plain projections only. Never overwrite a Sequelize attribute with a dictionary index.
export interface FraudItem {
  id: number;
  created_at: Date;
  name?: string;
  group_id?: number | null;
  post_id?: number | null;
  point_id?: number | null;
  user_id: number | null;
  value?: number;
  type_index?: number;
  user_agent: string;
  ip_address: string;
  data: Record<string, unknown> | null;
  User?: { id: number; email: string | null; name?: string } | null;
  Post?: ParentPost | null;
  Point?: { id: number; Post?: ParentPost | null } | null;
  Group?: { id: number } | null;
  confidenceScore?: string;
}
export interface FraudGroup {
  key: string;
  items: FraudItem[];
}
