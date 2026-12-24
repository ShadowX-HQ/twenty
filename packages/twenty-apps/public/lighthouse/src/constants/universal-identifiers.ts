export const APP_DISPLAY_NAME = 'Lighthouse';
export const APP_DESCRIPTION =
  'Audits company websites with Google Lighthouse: performance, Core Web Vitals, accessibility, SEO and best practices, plus outreach-ready talking points.';

export const APPLICATION_UNIVERSAL_IDENTIFIER =
  'fb895891-c6a5-4aa4-93e0-1e36c415c777';

export const DEFAULT_ROLE_UNIVERSAL_IDENTIFIER =
  '094d7fc2-21ab-42fc-88c5-603e652842f5';

export const LIGHTHOUSE_VARIABLE_NAMES = {
  apiUrl: 'LIGHTHOUSE_API_URL',
  apiKey: 'LIGHTHOUSE_API_KEY',
  strategy: 'LIGHTHOUSE_STRATEGY',
  auditsPerMinute: 'LIGHTHOUSE_AUDITS_PER_MINUTE',
  autoAudit: 'LIGHTHOUSE_AUTO_AUDIT',
  refreshAfterDays: 'LIGHTHOUSE_REFRESH_AFTER_DAYS',
  refreshesPerDay: 'LIGHTHOUSE_REFRESHES_PER_DAY',
  auditAttempts: 'LIGHTHOUSE_AUDIT_ATTEMPTS',
} as const;

export const LIGHTHOUSE_VARIABLE_IDS = {
  apiUrl: 'efa24880-b6cc-4e79-bb81-519090823d07',
  apiKey: '3fa777f9-b092-47fd-a4da-58c7f85ca2f2',
  strategy: 'd77dd2c1-3912-4215-8c81-bbec0f7dadd3',
  auditsPerMinute: 'a63da25b-244a-45d4-8c33-e7ac7bc75e56',
  autoAudit: '6a7c9dd3-e079-4535-bd42-e3948847b18c',
  refreshAfterDays: 'b6397b4a-056e-48a7-8c9b-93dfea78b5c9',
  refreshesPerDay: 'c3aa847f-b799-4aef-be86-70006688b772',
  auditAttempts: 'c5026b8a-149b-4cc9-8cf8-adda246be620',
} as const;

export const AUDIT_OBJECT_ID = 'aa738743-ffe2-4b25-9ef0-0a8ad168fecd';

export const AUDIT_FIELD_IDS = {
  name: '882fea5d-d372-4314-b9b5-996f7a2ed6c5',
  url: 'f4a88a6a-f3f8-4782-8a08-d94b09023619',
  strategy: '33ead126-3933-495c-b8e6-e348940a45b0',
  performanceScore: '90f268b8-b96c-4496-84d6-c072680c7c31',
  accessibilityScore: 'fcb5a24b-bcab-46d5-9eac-019229baf2b5',
  bestPracticesScore: 'c72d02da-153c-46f5-a8dc-8044723c800e',
  seoScore: '4df09f44-5869-4b22-b428-e092281d8609',
  lcpSeconds: '317fab45-cd7e-406c-8f7e-ed399b54da14',
  cls: '416d72eb-bed7-47f5-86aa-442e6c7a620f',
  tbtMs: '1e903911-c672-4a89-bc09-6438e0e3c5a0',
  fcpSeconds: '129a39fe-7bc3-44a0-bb60-175df0bb323d',
  speedIndexSeconds: '6045be84-baeb-4f7a-b25a-137ee40409fa',
  fieldDataCategory: '8579adef-1098-4574-a9ee-07a68dcda044',
  insights: '56176494-9768-4de4-8ca4-5bb0dff1bdd3',
  findings: '645dafd2-9a30-4655-9449-05ec64326b7d',
  lighthouseVersion: '1ade6775-6311-49e6-adf9-30830359339f',
  auditedAt: 'f96763c0-9f51-409f-9b6c-f4589cd49e15',
  company: 'ea0821db-18b2-4094-9300-f912ab070220',
} as const;

export const COMPANY_FIELD_IDS = {
  performanceScore: 'a0041b29-2ed6-47e7-9475-5c4f652e9a56',
  accessibilityScore: 'af06a4fa-dfb0-46e2-aef1-a8ffb25d59f6',
  bestPracticesScore: '95314a2b-5470-444b-bf77-5341e6d10afa',
  seoScore: 'd4e283ec-4c4b-49d6-a56c-2117466e5968',
  lcpSeconds: '80366aa8-1855-4ee6-9e74-6a41471b6681',
  cls: 'a4969666-1a1a-42de-bdd1-ab054467dc0f',
  tbtMs: '92ee377c-01a3-4c0e-9f6a-f6aae189b820',
  status: '99b783da-ec5f-4375-bf51-cfdcb3024106',
  error: 'c95afa02-ac56-4af6-b6c4-0778940b1db1',
  auditedAt: 'a1bec6b7-07e1-4401-86b0-9a2b9ffc03e1',
  insights: 'bc42c791-4a8e-4389-b25c-2f2435cd0800',
  audits: 'fa5d549c-2ce8-43d2-b839-918b8e907123',
} as const;

export const LOGIC_FUNCTION_IDS = {
  apiRoute: '880e0380-f01e-4684-ba10-74b0875b9c14',
  processJob: '7ceb8e7d-735f-40c7-a476-43aee940ae72',
  auditWebsiteTool: 'b4160a2d-7f27-4c20-addd-5a180828563c',
  auditOnCompanyCreated: '08bdc659-9f9e-473f-855a-0910fb260650',
  auditOnCompanyDomainUpdated: 'ea8ae7f7-0247-4330-86cf-785a9bb7e1e5',
  dailyRefresh: '491383dd-22df-4b3c-9966-eccc4af8e576',
  queueDrain: '71192a00-9b50-40dc-9611-4ce28c3dfc8a',
} as const;

export const ROUTE_PATHS = {
  execute: '/lighthouse/execute',
} as const;

export const UI_IDS = {
  runAuditCommandMenuItem: '7de6ea87-61d9-49bb-95a2-6b53cf78b6b8',
  runAuditFrontComponent: 'a7d8aa5d-653d-4e86-bee9-5aaf2d87d655',
  companyTabFrontComponent: 'b524b496-a2bb-41fa-9184-fe5290c68b08',
  companyTab: 'a48ae85d-a388-4362-8ba6-2f0210c0307a',
  companyTabWidget: '7dcb595d-7912-473b-a9d4-c172436c2ee9',
  settingsFrontComponent: '0166f694-3674-49d4-9428-8b0af1277d70',
  settingsMenuItem: '05738487-7c78-4658-9b5d-2af4ff70682b',
  skill: 'cf7ae8d7-f55c-45d2-98b3-52d9bd3a84d3',
} as const;

export const VIEW_IDS = {
  slowWebsites: '1ba23f5b-8316-4a5b-8ad0-a6ef9d5d954b',
  auditIssues: 'ab0be21f-cbaf-4eb5-a9cf-21adceb9bd4f',
} as const;
