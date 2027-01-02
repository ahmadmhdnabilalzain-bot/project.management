import {
  deleteChatMessageRoute,
  markChatReadRoute,
  postChatMessageRoute,
  putChatChannelMemberRoute,
  removeChatChannelMemberRoute,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetUnsent } from '../../api/unsent-work';
import type { Language } from '../../i18n/resources';
import { TEST_PROJECT } from '../../test/fake-ids';
import {
  AMAL,
  BADR,
  conversation,
  directWith,
  type FakeChat,
  fakeChat,
  ME,
  member,
  message,
} from '../../test/fake-chat';
import { renderApp } from '../../test/render-app';

const ROOT = `/projects/${TEST_PROJECT.projectId}/chat`;
const SLAB = conversation();
const DIRECT = directWith(AMAL);
const ALL = ['chat_dm:view', 'chat_channel:view', 'chat_message:create'] as const;

interface OpenOptions {
  readonly at?: string;
  readonly permissions?: readonly string[];
  readonly language?: Language;
}

async function open(
  server: FakeChat = {},
  { at = SLAB.id, permissions = ALL, language = 'en' }: OpenOptions = {},
) {
  const chat = fakeChat(server);
  const app = await renderApp({
    path: at === '' ? ROOT : `${ROOT}/${at}`,
    apiClient: chat.client,
    permissions,
    language,
  });
  return { ...app, chat, user: userEvent.setup() };
}

const box = () => screen.findByRole('textbox', { name: 'Message' });
const goTo = async (user: ReturnType<typeof userEvent.setup>, name: RegExp) => {
  await user.click(
    within(screen.getByRole('navigation', { name: 'Conversations' })).getByRole('link', { name }),
  );
};
const onAPhone = () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('max-width'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
};

afterEach(() => {
  forgetUnsent();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a message that did not get there', () => {
  it('is brought into view with its way to try again', async () => {
    let fail: (reason: Error) => void = () => undefined;
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(500);
    const { user } = await open({
      send: () => new Promise((_, reject) => (fail = reject)),
    });
    await user.type(await box(), 'Pour at six{Enter}');
    const log = screen.getByRole('log');
    log.scrollTop = 0;

    fail(new Error('offline'));

    await screen.findByRole('button', { name: 'Try again' });
    expect(log.scrollTop).toBe(500);
  });

  it('is still there, and so is an unsent draft, after looking at another conversation', async () => {
    const { user } = await open({
      listed: [SLAB, DIRECT],
      send: () => Promise.reject(new Error('offline')),
    });
    await user.type(await box(), 'Pour at six{Enter}');
    await screen.findByRole('button', { name: 'Try again' });
    await user.type(await box(), 'half a thought');

    await goTo(user, /Amal Haddad/);
    expect(await box()).toHaveValue('');
    expect(screen.queryByText('Pour at six')).toBeNull();
    await goTo(user, /Level 3 slab/);

    expect(await box()).toHaveValue('half a thought');
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeVisible();
    expect(screen.getByText('Pour at six')).toBeVisible();
  });

  it('is forgotten at sign-out, with the draft', async () => {
    const { user } = await open({
      listed: [SLAB, DIRECT],
      send: () => Promise.reject(new Error('offline')),
    });
    await user.type(await box(), 'Pour at six{Enter}');
    await screen.findByRole('button', { name: 'Try again' });
    await user.type(await box(), 'half a thought');

    forgetUnsent();
    await goTo(user, /Amal Haddad/);
    await goTo(user, /Level 3 slab/);

    expect(await box()).toHaveValue('');
    expect(screen.queryByText('Pour at six')).toBeNull();
  });
});

describe('an address of a conversation that is not in the list', () => {
  it('opens it when the person may read it', async () => {
    const old = conversation({ id: '0190c7a1-0000-7000-8000-00000000c009', title: 'Old matter' });

    await open({ elsewhere: [old] }, { at: old.id });

    expect(await screen.findByRole('heading', { name: 'Old matter' })).toBeVisible();
  });

  it('says so on a phone, with a way back, when it cannot be read', async () => {
    onAPhone();

    await open({}, { at: '0190c7a1-0000-7000-8000-00000000c009' });

    expect(await screen.findByText('This conversation is not available to you.')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Back to conversations' })).toHaveAttribute(
      'href',
      ROOT,
    );
  });
});

describe('what may be done', () => {
  it('offers no box in a conversation that is read only', async () => {
    await open({ listed: [conversation({ readOnly: true })] });

    expect(await screen.findByText(/You can no longer write here/)).toBeVisible();
    expect(screen.queryByRole('textbox', { name: 'Message' })).toBeNull();
  });

  it('offers no box without the permission to write', async () => {
    await open({}, { permissions: ['chat_dm:view', 'chat_channel:view'] });

    expect(await screen.findByText(/You can no longer write here/)).toBeVisible();
    expect(screen.queryByRole('textbox', { name: 'Message' })).toBeNull();
  });

  it('offers to change only your own message', async () => {
    const { user } = await open({
      messages: {
        [SLAB.id]: [message(1), message(2, { senderUserId: ME, senderName: 'Dev User' })],
      },
    });

    const actions = await screen.findAllByRole('button', { name: /^Message actions/ });
    expect(actions).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: /^Message actions/ }));
    expect(screen.getByRole('button', { name: 'Edit' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeVisible();
  });

  it('takes the box to the message being edited and back again', async () => {
    const { user } = await open({
      messages: { [SLAB.id]: [message(1, { senderUserId: ME, body: 'Six' })] },
    });
    await user.click(await screen.findByRole('button', { name: /^Message actions/ }));

    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const editing = screen.getByRole('textbox', { name: 'Editing your message' });
    expect(editing).toHaveFocus();
    await user.keyboard('{Escape}');

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Message actions/ })).toHaveFocus();
    });
  });

  it('asks before removing a message', async () => {
    const { user, chat } = await open({
      messages: { [SLAB.id]: [message(1, { senderUserId: ME })] },
    });
    await user.click(await screen.findByRole('button', { name: /^Message actions/ }));
    await user.click(screen.getByRole('button', { name: 'Remove' }));

    expect(chat.callsOf(deleteChatMessageRoute)).toHaveLength(0);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }));

    await waitFor(() => {
      expect(chat.callsOf(deleteChatMessageRoute)).toHaveLength(1);
    });
  });

  it('shows New channel and New message only with the permission for each', async () => {
    await open({}, { at: '' });
    await screen.findByRole('navigation', { name: 'Conversations' });

    expect(screen.queryByRole('button', { name: 'New channel' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New message' })).toBeNull();
  });

  it('shows them with it', async () => {
    await open({}, { at: '', permissions: [...ALL, 'chat_channel:create', 'chat_dm:create'] });

    expect(await screen.findByRole('button', { name: 'New channel' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'New message' })).toBeVisible();
  });

  it('sends with Enter, but not on a phone', async () => {
    onAPhone();
    const { user, chat } = await open();

    await user.type(await box(), 'First line{Enter}second');

    expect(await box()).toHaveValue('First line\nsecond');
    expect(chat.callsOf(postChatMessageRoute)).toHaveLength(0);
  });

  it('marks what was shown as read', async () => {
    const { chat } = await open({
      listed: [conversation({ lastSeq: 2, unread: 2 })],
      messages: { [SLAB.id]: [message(1), message(2)] },
    });

    await waitFor(() => {
      expect(chat.callsOf(markChatReadRoute)[0]?.[1]?.body).toEqual({ lastReadSeq: 2 });
    });
  });
});

describe('the members of a channel', () => {
  const people = [
    member({ ...AMAL, userId: ME, name: 'Dev User' }, { role: 'admin' }),
    member(AMAL, { mayRemove: true }),
  ];
  const members = async (server: FakeChat) => {
    const opened = await open(server);
    await opened.user.click(await screen.findByRole('button', { name: 'Members' }));
    return { ...opened, dialog: within(await screen.findByRole('dialog', { name: 'Members' })) };
  };

  it('offers no controls of an administrator to anybody else', async () => {
    const { dialog } = await members({
      members: [member({ ...AMAL, userId: ME, name: 'Dev User' }), member(AMAL)],
    });

    await dialog.findByText('Amal Haddad');
    expect(dialog.queryByRole('button', { name: /^Actions for/ })).toBeNull();
    expect(dialog.queryByRole('combobox', { name: 'Add a person' })).toBeNull();
  });

  it('adds nobody until somebody is chosen', async () => {
    const { dialog, user, chat } = await members({ members: people, addable: [BADR] });

    await user.click(await dialog.findByRole('button', { name: 'Add' }));
    expect(chat.callsOf(putChatChannelMemberRoute)).toHaveLength(0);
    await user.selectOptions(dialog.getByRole('combobox', { name: 'Add a person' }), BADR.userId);
    await user.click(dialog.getByRole('button', { name: 'Add' }));

    await waitFor(() => {
      expect(chat.callsOf(putChatChannelMemberRoute)).toHaveLength(1);
    });
  });

  it('asks before removing somebody', async () => {
    const { dialog, user, chat } = await members({ members: people });

    await user.click(await dialog.findByRole('button', { name: 'Actions for Amal Haddad' }));
    await user.click(dialog.getByRole('button', { name: 'Remove from channel' }));
    expect(chat.callsOf(removeChatChannelMemberRoute)).toHaveLength(0);
    await user.click(dialog.getByRole('button', { name: 'Remove' }));

    await waitFor(() => {
      expect(chat.callsOf(removeChatChannelMemberRoute)).toHaveLength(1);
    });
  });

  it('asks before leaving', async () => {
    const { dialog, user, chat } = await members({ members: people });

    await user.click(await dialog.findByRole('button', { name: 'Leave channel' }));
    expect(chat.callsOf(removeChatChannelMemberRoute)).toHaveLength(0);
    await user.click(dialog.getByRole('button', { name: 'Leave' }));

    await waitFor(() => {
      expect(chat.callsOf(removeChatChannelMemberRoute)).toHaveLength(1);
    });
  });

  it('says why only your own company is offered', async () => {
    const { dialog } = await members({ members: people, addable: [BADR], ownCompanyOnly: true });

    expect(await dialog.findByText(/only your own company/)).toBeVisible();
  });
});

describe('a long English channel name on the Arabic page', () => {
  it('is cut at its own end', async () => {
    await open({}, { language: 'ar' });

    const heading = await screen.findByRole('heading', { name: 'Level 3 slab' });
    expect(within(heading).getByText('Level 3 slab')).toHaveAttribute('dir', 'auto');
  });
});
