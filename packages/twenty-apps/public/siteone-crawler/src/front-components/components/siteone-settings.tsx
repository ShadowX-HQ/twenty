import 'twenty-ui/style.css';

import styled from '@emotion/styled';
import { isNonEmptyString } from '@sniptt/guards';
import { useState } from 'react';
import {
  enqueueSnackbar,
  getApplicationVariable,
} from 'twenty-sdk/front-component';
import { Section } from 'twenty-ui/components/layout';
import { IconPlug, IconSitemap } from 'twenty-ui/icon';
import { Status } from 'twenty-ui/primitives/data-display';
import { Loader } from 'twenty-ui/primitives/feedback';
import { Button, Field, Input } from 'twenty-ui/primitives/input';
import { Card } from 'twenty-ui/primitives/surfaces';
import { themeCssVariables } from 'twenty-ui/theme';

import { SITEONE_VARIABLE_NAMES } from 'src/constants/universal-identifiers';
import { FrontComponentThemeProvider } from 'src/front-components/components/front-component-theme-provider';
import { SettingsNumberField } from 'src/front-components/components/settings-number-field';
import { SettingsOptionCardContent } from 'src/front-components/components/settings-option-card-content';
import { SettingsOptionCardContentSwitch } from 'src/front-components/components/settings-option-card-content-switch';
import { SettingsPacingField } from 'src/front-components/components/settings-pacing-field';
import { StyledSettingsSectionStack } from 'src/front-components/components/styled-settings-section-stack';
import { executeSiteOneAction } from 'src/front-components/utils/execute-siteone-action.util';
import { saveApplicationVariables } from 'src/front-components/utils/save-application-variables.util';
import {
  DEFAULT_SITEONE_API_URL,
  DEFAULT_SITEONE_CONFIG,
  MIN_MAX_URLS,
  SITEONE_PACING_PRESETS,
} from 'src/utils/siteone-config';

type HealthResult = {
  success: boolean;
  apiUrl: string;
  hasApiToken: boolean;
  latencyMs: number;
  crawlerVersion?: string | null;
  running?: number;
  queued?: number;
  error?: string;
};

const StyledContainer = styled.div`
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: ${() => themeCssVariables.spacing[8]};
  width: 100%;

  button svg {
    pointer-events: none;
  }
`;

const readBoolean = (key: string, fallback: boolean) => {
  const raw = getApplicationVariable(key)?.trim().toLowerCase();

  return isNonEmptyString(raw) ? raw === 'true' : fallback;
};

const describeHealth = (health: HealthResult | null) => {
  if (health === null) {
    return 'Check that Twenty can reach the crawler service and that the token is accepted.';
  }

  if (!health.success) {
    return health.error ?? 'The connection check failed.';
  }

  const version = isNonEmptyString(health.crawlerVersion)
    ? `SiteOne Crawler ${health.crawlerVersion} · `
    : '';

  return `${version}${health.running ?? 0} running, ${health.queued ?? 0} queued`;
};

export const SiteOneSettings = () => {
  const [savedApiUrl, setSavedApiUrl] = useState(
    () =>
      getApplicationVariable(SITEONE_VARIABLE_NAMES.apiUrl)?.trim() ||
      DEFAULT_SITEONE_API_URL,
  );
  const [apiUrl, setApiUrl] = useState(savedApiUrl);
  const [apiToken, setApiToken] = useState('');
  const [hasSavedToken, setHasSavedToken] = useState(false);
  const [savedMaxUrls, setSavedMaxUrls] = useState(
    () =>
      getApplicationVariable(SITEONE_VARIABLE_NAMES.maxUrls)?.trim() ||
      String(DEFAULT_SITEONE_CONFIG.maxUrls),
  );
  const [maxUrls, setMaxUrls] = useState(savedMaxUrls);
  const [health, setHealth] = useState<HealthResult | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [autoAudit, setAutoAudit] = useState(() =>
    readBoolean(SITEONE_VARIABLE_NAMES.autoAudit, false),
  );

  const checkHealth = async () => {
    setIsChecking(true);

    try {
      const result = await executeSiteOneAction<HealthResult>('health');

      setHealth(result);
      setHasSavedToken(result.hasApiToken);
    } catch (error) {
      setHealth({
        success: false,
        apiUrl: savedApiUrl,
        hasApiToken: false,
        latencyMs: 0,
        error:
          error instanceof Error
            ? error.message
            : 'The connection check failed.',
      });
    } finally {
      setIsChecking(false);
    }
  };

  const save = async (updates: { key: string; value: string }[]) => {
    setIsSaving(true);

    try {
      await saveApplicationVariables(updates);

      return true;
    } catch {
      await enqueueSnackbar({
        message: 'Could not save the setting. Try again.',
        variant: 'error',
      });

      return false;
    } finally {
      setIsSaving(false);
    }
  };

  const handleApiUrlBlur = async () => {
    const nextApiUrl =
      apiUrl.trim().replace(/\/+$/, '') || DEFAULT_SITEONE_API_URL;

    setApiUrl(nextApiUrl);

    if (
      nextApiUrl !== savedApiUrl &&
      (await save([{ key: SITEONE_VARIABLE_NAMES.apiUrl, value: nextApiUrl }]))
    ) {
      setSavedApiUrl(nextApiUrl);
      setHealth(null);
    }
  };

  const handleApiTokenBlur = async () => {
    const nextApiToken = apiToken.trim();

    if (
      isNonEmptyString(nextApiToken) &&
      (await save([
        { key: SITEONE_VARIABLE_NAMES.apiToken, value: nextApiToken },
      ]))
    ) {
      setApiToken('');
      setHasSavedToken(true);
      setHealth(null);
    }
  };

  const handleMaxUrlsBlur = async () => {
    const parsed = Math.round(Number(maxUrls));
    const nextMaxUrls = Number.isFinite(parsed)
      ? String(Math.max(parsed, MIN_MAX_URLS))
      : savedMaxUrls;

    setMaxUrls(nextMaxUrls);

    if (
      nextMaxUrls !== savedMaxUrls &&
      (await save([
        { key: SITEONE_VARIABLE_NAMES.maxUrls, value: nextMaxUrls },
      ]))
    ) {
      setSavedMaxUrls(nextMaxUrls);
    }
  };

  const handleAutoAuditChange = async (checked: boolean) => {
    setAutoAudit(checked);

    if (
      !(await save([
        { key: SITEONE_VARIABLE_NAMES.autoAudit, value: String(checked) },
      ]))
    ) {
      setAutoAudit(!checked);
    }
  };

  const blurOnEnter = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.currentTarget.blur();
    }
  };

  return (
    <FrontComponentThemeProvider>
      <StyledContainer>
        <Section.Root>
          <Section.Header
            title="Connection"
            description="SiteOne Crawler runs as a small service next to Twenty. See the app README for the Docker setup."
          />
          <StyledSettingsSectionStack>
            <Card.Root fullWidth>
              <SettingsOptionCardContent
                Icon={IconPlug}
                title="Crawler service"
                description={describeHealth(health)}
              >
                {isChecking ? (
                  <Loader />
                ) : (
                  health && (
                    <Status
                      color={health.success ? 'green' : 'red'}
                      weight="medium"
                    >
                      {health.success ? 'Connected' : 'Not connected'}
                    </Status>
                  )
                )}
                <Button
                  type="button"
                  size="sm"
                  disabled={isChecking || isSaving}
                  onClick={() => void checkHealth()}
                >
                  Test connection
                </Button>
              </SettingsOptionCardContent>
            </Card.Root>

            <Field.Root>
              <Field.Label>Service URL</Field.Label>
              <Input
                type="url"
                autoComplete="off"
                placeholder={DEFAULT_SITEONE_API_URL}
                value={apiUrl}
                onValueChange={setApiUrl}
                onBlur={() => void handleApiUrlBlur()}
                onKeyDown={blurOnEnter}
              />
              <Field.Description>
                {`Base URL of the crawler service as Twenty's server sees it, for example ${DEFAULT_SITEONE_API_URL}.`}
              </Field.Description>
            </Field.Root>

            <Field.Root>
              <Field.Label>Service token</Field.Label>
              <Input
                type="password"
                autoComplete="off"
                placeholder={
                  hasSavedToken ? 'Saved. Enter a new token to replace it.' : ''
                }
                value={apiToken}
                onValueChange={setApiToken}
                onBlur={() => void handleApiTokenBlur()}
                onKeyDown={blurOnEnter}
              />
              <Field.Description>
                The SITEONE_SERVICE_TOKEN the service was started with.
              </Field.Description>
            </Field.Root>
          </StyledSettingsSectionStack>
        </Section.Root>

        <Section.Root>
          <Section.Header
            title="Crawls"
            description="Choose which companies get crawled, how often, and how fast."
          />
          <StyledSettingsSectionStack>
            <Card.Root fullWidth>
              <SettingsOptionCardContentSwitch
                Icon={IconSitemap}
                title="Crawl new companies"
                description="Crawl a company website when the company is created or its domain changes."
                checked={autoAudit}
                disabled={isSaving}
                onChange={(checked) => void handleAutoAuditChange(checked)}
              />
            </Card.Root>

            <Field.Root>
              <Field.Label>URLs per crawl</Field.Label>
              <Input
                type="number"
                autoComplete="off"
                value={maxUrls}
                onValueChange={setMaxUrls}
                onBlur={() => void handleMaxUrlsBlur()}
                onKeyDown={blurOnEnter}
              />
              <Field.Description>
                {`Pages, images, scripts and styles all count. At least ${MIN_MAX_URLS}; 300 covers most small business sites. The service caps it at its MAX_URLS_LIMIT.`}
              </Field.Description>
            </Field.Root>

            <SettingsNumberField
              label="Re-crawl after (days)"
              description="Crawl a company again once its last crawl is this old. 0 turns re-crawls off."
              variableName={SITEONE_VARIABLE_NAMES.refreshAfterDays}
              fallback={DEFAULT_SITEONE_CONFIG.refreshAfterDays}
              min={0}
              disabled={isSaving}
              onSave={save}
            />

            <SettingsPacingField
              label="Pacing"
              description="Spaces out queued crawls so the service queue does not overflow."
              unitLabel="crawls per minute"
              variableName={SITEONE_VARIABLE_NAMES.crawlsPerMinute}
              defaultRate={DEFAULT_SITEONE_CONFIG.crawlsPerMinute}
              presets={SITEONE_PACING_PRESETS}
              disabled={isSaving}
              onSave={save}
            />
          </StyledSettingsSectionStack>
        </Section.Root>
      </StyledContainer>
    </FrontComponentThemeProvider>
  );
};
