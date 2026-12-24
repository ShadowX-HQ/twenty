export const APP_DISPLAY_NAME = 'SiteOne Crawler';
export const APP_DESCRIPTION =
  'Crawls company websites with SiteOne Crawler for technical SEO, security, accessibility, performance and broken-link audits, with outreach-ready talking points.';

export const APPLICATION_UNIVERSAL_IDENTIFIER =
  'fbae5813-d036-4b98-95bc-f8e591f245ae';

export const DEFAULT_ROLE_UNIVERSAL_IDENTIFIER =
  '7c7a39d3-df31-4a3a-beb0-4938579e024a';

export const SITEONE_VARIABLE_NAMES = {
  apiUrl: 'SITEONE_API_URL',
  apiToken: 'SITEONE_API_TOKEN',
  maxUrls: 'SITEONE_MAX_URLS',
  crawlsPerMinute: 'SITEONE_CRAWLS_PER_MINUTE',
  autoAudit: 'SITEONE_AUTO_AUDIT',
  refreshAfterDays: 'SITEONE_REFRESH_AFTER_DAYS',
  refreshesPerDay: 'SITEONE_REFRESHES_PER_DAY',
  busyStartAttempts: 'SITEONE_BUSY_START_ATTEMPTS',
  crawlTimeLimitMinutes: 'SITEONE_CRAWL_TIME_LIMIT_MINUTES',
} as const;

export const SITEONE_VARIABLE_IDS = {
  apiUrl: '879f0e47-fa7b-4bd6-8adb-cb8c48ee952a',
  apiToken: '7dbc9a99-b4c1-49db-b2e2-3fa6f30449c4',
  maxUrls: '92981d05-0b18-48a8-8292-1d9d7b968489',
  crawlsPerMinute: 'ffca49d7-7a5a-479b-b6a5-7e876a917859',
  autoAudit: '3b1fd386-2e5b-431a-83fb-9a60a805c207',
  refreshAfterDays: '74899a63-5b76-4362-b158-c255bc74ee6d',
  refreshesPerDay: '86e0cc23-d701-4d39-a9e2-537df89c00ce',
  busyStartAttempts: '9ffa271e-c391-4d85-bd0f-faab21ef0f9d',
  crawlTimeLimitMinutes: '133d305a-8338-4336-8b42-b1379509cbc3',
} as const;

export const AUDIT_OBJECT_ID = 'b29a8797-3fcb-4c5e-a134-831ac8524b3c';

export const AUDIT_FIELD_IDS = {
  name: '8a1777c6-9ac7-402d-93ed-5becab786d3f',
  url: 'eda47b2a-d9b7-4d8c-b5c1-add2d44b84de',
  status: '36ca8495-04f0-46f6-86ea-e1f01e610f81',
  crawlId: '82c0d0c9-5c2f-4936-b940-03df89b521f8',
  qualityScore: '7dd1448e-3ac0-47c4-a1fe-c09a8a37b24b',
  performanceScore: '8f6b6339-f439-4643-bdd0-5c33ad4e2caa',
  seoScore: '8d5d5285-beec-4d05-99d5-530380492ea5',
  securityScore: '9f6042f4-1ac1-4ae6-b833-78018bb93943',
  accessibilityScore: '2be44796-7ff8-4647-8095-2706cfb4edb4',
  bestPracticesScore: 'a4dd8520-67d0-4979-8773-766b9af1ab9d',
  pagesCrawled: 'd13e7ded-7f8b-4a44-ac72-92b683210fe2',
  urlsCrawled: '81b5c37a-be83-4d19-b15a-e2498e9cd359',
  brokenLinks: '4fd442d5-f233-4d7f-a64d-23eaa3428218',
  redirects: '4b7e4c61-2881-4deb-bd04-4a9d69e2496b',
  serverErrors: 'c42288dd-03e4-40e6-8683-ffebbca17b77',
  criticalIssues: '33555748-9aef-4d81-9ae6-af34d1cdef74',
  warnings: 'e4fd3ade-76b3-47cf-84b9-1c18e1705902',
  averageResponseMs: 'b9a8a715-ff98-4db0-a1de-f8f4d911bd30',
  insights: '89066708-06d3-4f61-ac4f-d4ebf112de9e',
  findings: '2fa4b5de-8ea2-4150-a284-1633eaf6ca7b',
  errorMessage: '623cab7a-45ff-4a35-b2e1-450eea567c76',
  crawlerVersion: '5e585047-1344-461b-984d-fef208d7b3aa',
  startedAt: '61fa9aff-3600-4407-a0cd-b7ff325a0ad2',
  completedAt: 'c6435769-ef8a-438d-bba2-a94e559ff664',
  company: '65680f0e-804e-4c1f-9e45-4c6c80d11f07',
} as const;

export const COMPANY_FIELD_IDS = {
  qualityScore: '5a34f056-1459-4644-a7d0-b4b610c4f870',
  performanceScore: '3e83cb44-da66-4b19-80c9-97c0bdad3179',
  seoScore: '701ce268-c409-4665-8297-0adf6718bceb',
  securityScore: 'b525e8d5-ba2f-4c82-8a15-c09e62ecd0a4',
  accessibilityScore: 'ab485c2b-8fdb-4981-958f-524b36fed745',
  bestPracticesScore: 'fbe4d5e9-58ee-4ede-ade8-0b9f6805bd09',
  brokenLinks: 'dc543a87-fb79-41e2-83ac-0deb0f2ca188',
  pagesCrawled: '106b66a8-32a1-48a1-a6e7-b423641b20fe',
  insights: '12eb86ca-e759-42ec-ad85-1201e85a0182',
  status: 'ec9a165c-0c4e-4cc1-a912-02bcc6b3e4fd',
  error: '4d924def-5c1d-48b8-8c87-0d16179ec509',
  crawledAt: 'ba2d60c9-a595-4480-a0a9-a64b20aad5ef',
  audits: 'd0f786b5-d545-4f2e-bfd0-cd4fb6afe099',
} as const;

export const LOGIC_FUNCTION_IDS = {
  apiRoute: 'b10b7a81-6da8-4c0d-ab99-ef57c19e526a',
  processJob: '06456517-abae-4579-957a-9e70a85d5870',
  auditWebsiteTool: '9e50d509-09d9-43b4-b61d-92ffc7a671f2',
  auditOnCompanyCreated: '45e363bb-7fe8-458a-a75f-cc7136f11c5a',
  auditOnCompanyDomainUpdated: '8a4a6d99-b574-4978-8a29-c9c7b21944e4',
  dailyRefresh: '19adb2b7-72f6-462d-8ee0-1e9644a7e7cb',
  queueDrain: 'df6a3230-a63a-41ac-be8c-7ea1d3a5698c',
} as const;

export const ROUTE_PATHS = {
  execute: '/siteone/execute',
} as const;

export const UI_IDS = {
  runAuditCommandMenuItem: 'b0366e8e-e2a7-424f-a4dd-da682a9ff964',
  runAuditFrontComponent: 'e0369e12-e5bb-4d4b-9604-a5119c314fa0',
  companyTabFrontComponent: 'cb0fbbc9-b6cc-40aa-a754-7dceae6aa193',
  companyTab: '0891f905-b192-499e-b99b-6c7d1298a698',
  companyTabWidget: '28170b23-a499-451f-8ea7-6c423c39ff52',
  settingsFrontComponent: '08706d8c-3c8b-40c0-a66b-c0d2e7159721',
  settingsMenuItem: '6462a7e3-b2a5-4aa1-805c-0df8ca8da56a',
  skill: 'eca7d18d-1940-41fe-beb1-31c6cbefee9b',
} as const;

export const VIEW_IDS = {
  seoIssues: '1dc47c52-d906-49fe-8513-c849a6f4c298',
  brokenLinks: '142cf93f-f407-4625-ae36-fd575b71ac13',
  auditIssues: 'c204353f-d9cd-436f-bdc5-caed0aa46e2f',
} as const;
