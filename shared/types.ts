export const GiB = 1024 ** 3;
export const MiB = 1024 ** 2;
export type Role = 'user' | 'admin';
export type StorageKind = 'local' | 's3' | 'r2' | 'webdav' | 'telegram';
export const telegramUploadLimit = 20 * MiB;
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
  botToken?: string;
  chatId?: string;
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
  captcha?: PublicCaptcha;
  email?: { passwordReset: boolean; verification: boolean };
}

export const captchaActions = ['login', 'register', 'feedback'] as const;
export type CaptchaAction = typeof captchaActions[number];
export interface PublicCaptcha {
  provider: 'cap' | 'geetest';
  siteKey: string;
  endpoint: string;
  actions: CaptchaAction[];
}

export type CaptchaProof = string | {
  lot_number: string;
  captcha_output: string;
  pass_token: string;
  gen_time: string;
};

export const rateRules = {
  loginIp: { label: '登录 · 每个 IP', minutes: 15, limit: 20 },
  loginEmail: { label: '登录 · 每个邮箱', minutes: 15, limit: 10 },
  registerIp: { label: '注册 · 每个 IP', minutes: 60, limit: 10 },
  mailIp: { label: '找回密码与重发验证邮件 · 每个 IP', minutes: 60, limit: 10 },
  mailEmail: { label: '找回密码与重发验证邮件 · 每个邮箱', minutes: 15, limit: 3 },
  feedbackIp: { label: '提交反馈与追问 · 每个 IP', minutes: 60, limit: 20 },
  feedbackUser: { label: '提交反馈与追问 · 每个账号', minutes: 60, limit: 10 },
  uploadUser: { label: '上传图片 · 每个账号', minutes: 1, limit: 120 },
  avatarUser: { label: '上传头像 · 每个账号', minutes: 60, limit: 30 },
  readIp: { label: '读取图片与头像 · 每个 IP', minutes: 1, limit: 600 },
};
export type RateRule = keyof typeof rateRules;
export const rateRuleNames = Object.keys(rateRules) as RateRule[];
export interface ProtectionSettings {
  limits: Record<RateRule, number>;
  captcha: PublicCaptcha & { enabled: boolean; hasSecret: boolean };
}

export const feedbackStatuses = ['open', 'answered', 'closed'] as const;
export type FeedbackStatus = typeof feedbackStatuses[number];
export interface FeedbackSummary {
  id: string;
  title: string;
  status: FeedbackStatus;
  createdAt: string;
  updatedAt: string;
  author?: { name: string; email: string } | null;
}
export interface FeedbackThread extends FeedbackSummary {
  messages: { id: number; staff: boolean; content: string; createdAt: string }[];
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
  pendingFeedback: number;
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
