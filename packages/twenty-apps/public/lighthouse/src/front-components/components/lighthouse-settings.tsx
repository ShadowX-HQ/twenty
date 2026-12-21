import 'twenty-ui/style.css';

import styled from '@emotion/styled';
import { isNonEmptyString } from '@sniptt/guards';
import { useState } from 'react';
import {
  enqueueSnackbar,
  getApplicationVariable,
} from 'twenty-sdk/front-component';
import { Section } from 'twenty-ui/components/layout';
import { IconDeviceDesktop, IconGauge, IconPlug } from 'twenty-ui/icon';
import { Status } from 'twenty-ui/primitives/data-display';
import { Loader } from 'twenty-ui/primitives/feedback';
import { Button, Field, Input } from 'twenty-ui/primitives/input';
import { Card } from 'twenty-ui/primitives/surfaces';
import { themeCssVariables } from 'twenty-ui/theme';

import { LIGHTHOUSE_VARIABLE_NAMES } from 'src/constants/universal-identifiers';
import { FrontComponentThemeProvider } from 'src/front-components/components/front-component-theme-provider';
import { SettingsOptionCardContent } from 'src/front-components/components/settings-option-card-content';
import { SettingsNumberField } from 'src/front-components/components/settings-number-field';
import { SettingsOptionCardContentSwitch } from 'src/front-components/components/settings-option-card-content-switch';
import { SettingsPacingField } from 'src/front-components/components/settings-pacing-field';
import { StyledSettingsSectionStack } from 'src/front-components/components/styled-settings-section-stack';
import { executeLighthouseAction } from 'src/front-components/utils/execute-lighthouse-action.util';
import { saveApplicationVariables } from 'src/front-components/utils/save-application-variables.util';
import {
  DEFAULT_LIGHTHOUSE_CONFIG,
  LIGHTHOUSE_PACING_PRESETS,
  PAGESPEED_API_URL,
} from 'src/utils/lighthouse-config';

const RUNNER_URL_EXAMPLE = 'http://lighthouse-runner:8080/runPagespeed';

type HealthResult = {
  success: boolean;
  apiUrl: string;
  isPageSpeed: boolean;
  hasApiKey: boolean;
  latencyMs: number;
  lighthouseVersion?: string | null;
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
    return 'Run a test audit of example.com to check the connection.';
  }

  if (!health.success) {
    return health.error ?? 'The test audit failed.';
  }

  const version = isNonEmptyString(health.lighthouseVersion)
    ? `Lighthouse ${health.lighthouseVersion} · `
    : '';

  return `${version}test audit took ${(health.latencyMs / 1000).toFixed(1)} s`;
};

export const LighthouseSettings = () => {
  const [savedApiUrl, setSavedApiUrl] = useState(
    () =>
      getApplicationVariable(LIGHTHOUSE_VARIABLE_NAMES.apiUrl)?.trim() ||
      PAGESPEED_API_URL,
  );
  const [apiUrl, setApiUrl] = useState(savedApiUrl);
  const [apiKey, setApiKey] = useState('');
  const [hasSavedKey, setHasSavedKey] = useState(false);
  const [health, setHealth] = useState<HealthResult | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [autoAudit, setAutoAudit] = useState(() =>
    readBoolean(LIGHTHOUSE_VARIABLE_NAMES.autoAudit, false),
  );
  const [isDesktop, setIsDesktop] = useState(
    () =>
      getApplicationVariable(LIGHTHOUSE_VARIABLE_NAMES.strategy)
        ?.trim()
        .toUpperCase() === 'DESKTOP',
  );

  const checkHealth = async () => {
    setIsChecking(true);

    try {
      const result = await executeLighthouseAction<HealthResult>('health');

      setHealth(result);
      setHasSavedKey(result.hasApiKey);
    } catch (error) {
      setHealth({
        success: false,
        apiUrl: savedApiUrl,
        isPageSpeed: savedApiUrl === PAGESPEED_API_URL,
        hasApiKey: false,
        latencyMs: 0,
        error:
          error instanceof Error ? error.message : 'The test audit failed.',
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
    const nextApiUrl = apiUrl.trim().replace(/\/+$/, '') || PAGESPEED_API_URL;

    setApiUrl(nextApiUrl);

    if (
      nextApiUrl !== savedApiUrl &&
      (await save([
        { key: LIGHTHOUSE_VARIABLE_NAMES.apiUrl, value: nextApiUrl },
      ]))
    ) {
      setSavedApiUrl(nextApiUrl);
      setHealth(null);
    }
  };

  const handleApiKeyBlur = async () => {
    const nextApiKey = apiKey.trim();

    if (
      isNonEmptyString(nextApiKey) &&
      (await save([
        { key: LIGHTHOUSE_VARIABLE_NAMES.apiKey, value: nextApiKey },
      ]))
    ) {
      setApiKey('');
      setHasSavedKey(true);
      setHealth(null);
    }
  };

  const handleToggle = async (
    key: string,
    checked: boolean,
    setValue: (value: boolean) => void,
    value: string,
  ) => {
    setValue(checked);

    if (!(await save([{ key, value }]))) {
      setValue(!checked);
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
            description="Use Google PageSpeed Insights, which runs Lighthouse for you, or point to your own Lighthouse runner."
          />
          <StyledSettingsSectionStack>
            <Card.Root fullWidth>
              <SettingsOptionCardContent
                Icon={IconPlug}
                title={
                  savedApiUrl === PAGESPEED_API_URL
                    ? 'Google PageSpeed Insights'
                    : 'Self-hosted Lighthouse runner'
                }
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
              <Field.Label>API URL</Field.Label>
              <Input
                type="url"
                autoComplete="off"
                placeholder={PAGESPEED_API_URL}
                value={apiUrl}
                onValueChange={setApiUrl}
                onBlur={() => void handleApiUrlBlur()}
                onKeyDown={blurOnEnter}
              />
              <Field.Description>
                {`Keep ${PAGESPEED_API_URL} for Google, or use your runner, for example ${RUNNER_URL_EXAMPLE}.`}
              </Field.Description>
            </Field.Root>

            <Field.Root>
              <Field.Label>API key</Field.Label>
              <Input
                type="password"
                autoComplete="off"
                placeholder={
                  hasSavedKey ? 'Saved. Enter a new key to replace it.' : ''
                }
                value={apiKey}
                onValueChange={setApiKey}
                onBlur={() => void handleApiKeyBlur()}
                onKeyDown={blurOnEnter}
              />
              <Field.Description>
                A Google Cloud API key with the PageSpeed Insights API enabled
                (free, 25,000 audits a day), or the token of your runner. Google
                rejects most requests without a key.
              </Field.Description>
            </Field.Root>
          </StyledSettingsSectionStack>
        </Section.Root>

        <Section.Root>
          <Section.Header
            title="Audits"
            description="Choose which companies get audited, how often, and how fast."
          />
          <StyledSettingsSectionStack>
            <Card.Root fullWidth>
              <SettingsOptionCardContentSwitch
                Icon={IconGauge}
                title="Audit new companies"
                description="Audit a company website when the company is created or its domain changes."
                checked={autoAudit}
                disabled={isSaving}
                divider
                onChange={(checked) =>
                  void handleToggle(
                    LIGHTHOUSE_VARIABLE_NAMES.autoAudit,
                    checked,
                    setAutoAudit,
                    String(checked),
                  )
                }
              />
              <SettingsOptionCardContentSwitch
                Icon={IconDeviceDesktop}
                title="Audit as desktop"
                description="Emulate a desktop browser instead of a mid-range phone. Google ranks pages by their mobile version."
                checked={isDesktop}
                disabled={isSaving}
                onChange={(checked) =>
                  void handleToggle(
                    LIGHTHOUSE_VARIABLE_NAMES.strategy,
                    checked,
                    setIsDesktop,
                    checked ? 'DESKTOP' : 'MOBILE',
                  )
                }
              />
            </Card.Root>

            <SettingsNumberField
              label="Re-audit after (days)"
              description="Audit a company again once its last audit is this old. 0 turns re-audits off."
              variableName={LIGHTHOUSE_VARIABLE_NAMES.refreshAfterDays}
              fallback={DEFAULT_LIGHTHOUSE_CONFIG.refreshAfterDays}
              min={0}
              disabled={isSaving}
              onSave={save}
            />

            <SettingsPacingField
              label="Pacing"
              description="Spaces out queued audits so the runner or API key keeps up."
              unitLabel="audits per minute"
              variableName={LIGHTHOUSE_VARIABLE_NAMES.auditsPerMinute}
              defaultRate={DEFAULT_LIGHTHOUSE_CONFIG.auditsPerMinute}
              presets={LIGHTHOUSE_PACING_PRESETS}
              disabled={isSaving}
              onSave={save}
            />
          </StyledSettingsSectionStack>
        </Section.Root>
      </StyledContainer>
    </FrontComponentThemeProvider>
  );
};
