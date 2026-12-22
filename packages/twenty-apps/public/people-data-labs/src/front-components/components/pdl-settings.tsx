import 'twenty-ui/style.css';

import styled from '@emotion/styled';
import { themeCssVariables } from 'twenty-ui/theme';

import { FrontComponentThemeProvider } from 'src/front-components/components/front-component-theme-provider';
import { PdlApiKeysSection } from 'src/front-components/components/pdl-api-keys-section';
import { PdlMatchingSection } from 'src/front-components/components/pdl-matching-section';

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

export const PdlSettings = () => (
  <FrontComponentThemeProvider>
    <StyledContainer>
      <PdlApiKeysSection />
      <PdlMatchingSection />
    </StyledContainer>
  </FrontComponentThemeProvider>
);
