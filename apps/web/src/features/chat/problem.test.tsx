import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/errors';
import { withNamespace } from '../../i18n/lazy-namespace';
import ar from '../../locales/ar/chat.json';
import en from '../../locales/en/chat.json';
import { renderUi } from '../../test/render-ui';
import { Problem } from './problem';

const refused = new ApiError({
  message: 'refused',
  code: 'MONEY_IN_TEXT',
  operation: 'postChatMessage',
  status: 422,
});

// The words of chat are loaded with its screens.
const InChat = withNamespace('chat', { en, ar }, () => <Problem error={refused} />);

describe('why a message with an amount was not sent', () => {
  it.each([
    ['en', en],
    ['ar', ar],
  ] as const)('names the records a price belongs in, in %s', async (language, words) => {
    await renderUi(<InChat />, { language });

    expect(await screen.findByRole('alert')).toHaveTextContent(words.amountRefused);
  });
});
