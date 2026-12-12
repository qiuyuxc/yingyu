export const GiB = 1024 ** 3;
export const MiB = 1024 ** 2;
export type Role = 'user' | 'admin';
export type StorageKind = 'local' | 's3' | 'r2' | 'webdav';
export const s3StoragePresets = ['aws', 'minio', 'cos', 'backblaze', 'wasabi', 'spaces'] as const;
export type S3StoragePreset = typeof s3StoragePresets[number];
export type ImageVisibility = 'public' | 'private';

export interface MobileSession {
  accessToken: string;
  tokenType: 'Bearer';
  expiresAt: string;
}

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  status: 'active' | 'suspended';
  quotaBytes: number;
  usedBytes: number;
  reservedBytes: number;
  imageCount: number;
  tier: string;
  createdAt: string;
  avatarUrl: string | null;
  avatarLibraryEnabled: boolean;
  avatarLibraryExpiresAt: string | null;
  avatarHistoryCount: number;
}

export interface AvatarEntry { id:string; name:string; size:number; url:string; createdAt:string }
export interface AvatarLibrary { current:AvatarEntry|null; history:AvatarEntry[]; enabled:boolean; expiresAt:string|null; pendingDeletes:number; user:User }

export interface PendingEmailChange {
  requestId: string;
  email: string;
  expiresAt: string;
  resendAt: string;
  remainingAttempts: number;
  delivered: boolean;
}
export interface EmailChangeStatus { enabled: boolean; pending: PendingEmailChange | null }

export interface HostedImage {
  id: string;
  name: string;
  size: number;
  mime: string;
  width: number | null;
  height: number | null;
  albumId: string | null;
  visibility: ImageVisibility;
  starred: boolean;
  storageId: string;
  storageName: string;
  createdAt: string;
  url: string;
  ownerName?: string;
  ownerId?: string;
}

export interface Album { id: string; name: string; count: number; createdAt: string; coverUrl?: string | null }

export interface StorageConfig {
  preset?: S3StoragePreset;
  publicBaseUrl?: string;
  endpoint?: string;
  region?: string;
  bucket?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  username?: string;
  password?: string;
  path?: string;
  forcePathStyle?: boolean;
}

export interface StorageProvider {
  id: string;
  name: string;
  kind: StorageKind;
  active: boolean;
  config: StorageConfig;
  hasSecrets: boolean;
  imageCount: number;
  usedBytes: number;
  createdAt: string;
}

export interface QuotaRequest {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  currentQuota: number;
  requestedBytes: number;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  adminNote: string;
  createdAt: string;
  reviewedAt: string | null;
}

export interface SiteSettings {
  siteName: string;
  tagline: string;
  registrationOpen: boolean;
  defaultQuotaBytes: number;
  maxUploadBytes: number;
  announcement: string;
}

export interface Announcement {
  id: string;
  title: string;
  content: string;
  status: 'draft' | 'published';
  popup: boolean;
  revision: number;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
}

export interface SiteInfo {
  settings: SiteSettings;
  initialized: boolean;
  storageReady: boolean;
  email?: { passwordReset: boolean; verification: boolean };
}

export interface MailSettings {
  enabled: boolean;
  host: string;
  port: number;
  encryption: 'tls' | 'starttls' | 'none';
  username: string;
  password: string;
  fromEmail: string;
  fromName: string;
  passwordReset: boolean;
  verification: boolean;
  quotaNotifications: boolean;
  reviewInbox: string;
}
export type PublicMailSettings = Omit<MailSettings, 'password'> & { hasPassword: boolean };
export interface MailLog { id: string; recipient: string; kind: string; status: 'sent' | 'failed'; error: string; createdAt: string }

export interface AuditEntry { id: number; actor: string; action: string; target: string; detail: string; createdAt: string }

export interface AdminOverview {
  users: number;
  images: number;
  usedBytes: number;
  quotaBytes: number;
  pendingRequests: number;
  uploadsToday: number;
  dailyUploads: { date: string; count: number; bytes: number }[];
  recentAudit: AuditEntry[];
}

export interface ApiToken { id: string; name: string; prefix: string; createdAt: string; lastUsedAt: string | null }

export interface S3AccessEntry {
  bucket: string;
  name: string;
  accessKeyId: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface S3Connection {
  endpoint: string;
  region: string;
  forcePathStyle: true;
}
